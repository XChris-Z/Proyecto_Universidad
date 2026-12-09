// src/pages/api/convenios/index.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { Buffer } from 'node:buffer';
import { supabase, supabaseAdmin } from '@lib/supabase';
import { requireApiPermission } from '@lib/rbac-server';
import { logSystemActivity } from '@lib/audit';
import { extractClientIp, resolveSessionActor } from '@lib/request-actor';

const ALLOWED_EXTS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'png', 'jpg', 'jpeg']);
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const BUCKET_NAME = 'peticiones';

function getExt(filename: string): string {
  const clean = String(filename || '').split('?')[0] || '';
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx + 1).toLowerCase() : '';
}

function parseStorageTarget(archivoUrl?: string | null): { bucket: string; path: string } | null {
  if (!archivoUrl || !/^https?:\/\//i.test(String(archivoUrl))) return null;
  const match = String(archivoUrl).match(/\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/);
  if (!match || !match[1] || !match[2]) return null;
  return {
    bucket: decodeURIComponent(match[1]),
    path: decodeURIComponent(match[2].split('?')[0] || ''),
  };
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      Pragma: 'no-cache',
    },
  });
}

function validateFile(fileEntry: File): string | null {
  const ext = getExt(fileEntry.name);
  if (!ALLOWED_EXTS.has(ext)) {
    return `Formato no permitido ("${fileEntry.name}"). Use PDF, DOC, DOCX, XLS, XLSX, PNG o JPG.`;
  }
  if (fileEntry.size > MAX_FILE_BYTES) {
    return `El archivo "${fileEntry.name}" supera el límite de 25 MB.`;
  }
  return null;
}

async function uploadMinutaFile(
  db: any,
  convId: string,
  fileEntry: File,
  previousUrl?: string | null
): Promise<string> {
  const cleanName = fileEntry.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `convenios/${convId}/${Date.now()}_${cleanName}`;
  const rawBuffer = await fileEntry.arrayBuffer();
  const storageBytes = Buffer.from(rawBuffer.slice(0));

  const { error: uploadErr } = await db.storage
    .from(BUCKET_NAME)
    .upload(storagePath, storageBytes, {
      contentType: fileEntry.type || 'application/pdf',
      upsert: true,
    });

  if (uploadErr) {
    throw new Error(`Error subiendo minuta a Storage: ${uploadErr.message}`);
  }

  if (previousUrl) {
    const oldTarget = parseStorageTarget(previousUrl);
    if (oldTarget) {
      await db.storage.from(oldTarget.bucket).remove([oldTarget.path]).catch(() => {});
    }
  }

  const { data: pubData } = db.storage.from(BUCKET_NAME).getPublicUrl(storagePath);
  return pubData?.publicUrl || '';
}

function getTipoLabel(tipo: string): string {
  if (tipo === 'gubernamental') return 'Ente Gubernamental';
  if (tipo === 'internacional') return 'Cooperación Internacional';
  return 'Cooperación Nacional';
}

export const POST: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const contentType = request.headers.get('content-type') || '';

    let id = '';
    let tipo = 'nacional';
    let numero = '';
    let entidad = '';
    let objeto = '';
    let inicio = '';
    let fin = '';
    let cuantia = 'Sin cuantía';
    let supervisor = 'Secretaría General';
    let estado = 'Activo / En Ejecución';
    let removeMinuta = false;
    let fileEntry: File | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      id = String(formData.get('id') || '').trim();
      tipo = String(formData.get('tipo') || 'nacional').trim().toLowerCase() || 'nacional';
      numero = String(formData.get('numero') || '').trim();
      entidad = String(formData.get('entidad') || '').trim();
      objeto = String(formData.get('objeto') || '').trim();
      inicio = String(formData.get('inicio') || '').trim();
      fin = String(formData.get('fin') || '').trim();
      cuantia = String(formData.get('cuantia') || '').trim() || 'Sin cuantía';
      supervisor = String(formData.get('supervisor') || '').trim() || 'Secretaría General';
      estado = String(formData.get('estado') || 'Activo / En Ejecución').trim() || 'Activo / En Ejecución';
      removeMinuta =
        String(formData.get('remove_minuta') || '') === 'true' ||
        String(formData.get('remove_archivo') || '') === 'true';

      const rawFile = formData.get('archivo') || formData.get('minuta');
      if (rawFile instanceof File && rawFile.size > 0) {
        fileEntry = rawFile;
      }
    } else {
      const body = await request.json().catch(() => ({}));
      id = String(body?.id || '').trim();
      tipo = String(body?.tipo || 'nacional').trim().toLowerCase() || 'nacional';
      numero = String(body?.numero || '').trim();
      entidad = String(body?.entidad || '').trim();
      objeto = String(body?.objeto || '').trim();
      inicio = String(body?.inicio || '').trim();
      fin = String(body?.fin || '').trim();
      cuantia = String(body?.cuantia || '').trim() || 'Sin cuantía';
      supervisor = String(body?.supervisor || '').trim() || 'Secretaría General';
      estado = String(body?.estado || 'Activo / En Ejecución').trim() || 'Activo / En Ejecución';
      removeMinuta = Boolean(body?.remove_minuta || body?.remove_archivo);
    }

    const guard = await requireApiPermission(
      cookies,
      { module: 'relacionamiento_institucional', action: id ? 'editar' : 'crear' },
      'No cuenta con permisos para guardar convenios institucionales.'
    );
    if (!guard.ok) return guard.response;

    if (!['gubernamental', 'internacional', 'nacional'].includes(tipo)) {
      tipo = 'nacional';
    }

    if (!numero || !entidad || !objeto || !inicio || !fin) {
      return jsonResponse(
        { error: 'Faltan campos obligatorios (número, entidad, objeto, inicio y terminación).' },
        400
      );
    }

    if (fin < inicio) {
      return jsonResponse(
        { error: 'La fecha de terminación debe ser igual o posterior a la fecha de inicio.' },
        400
      );
    }

    if (fileEntry) {
      const validationErr = validateFile(fileEntry);
      if (validationErr) return jsonResponse({ error: validationErr }, 400);
    }

    const db = (supabaseAdmin || supabase) as any;
    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);
    const targetId = id || `conv-${Date.now().toString(36)}`;

    let beforeState: any = null;
    if (id) {
      const { data: prev } = await db
        .from('convenios')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (!prev) {
        return jsonResponse({ error: 'Convenio no encontrado para edición.' }, 404);
      }
      beforeState = prev;
    }

    let nextMinutaUrl: string | null | undefined;
    if (fileEntry) {
      nextMinutaUrl = await uploadMinutaFile(db, targetId, fileEntry, beforeState?.archivo_minuta);
    } else if (removeMinuta) {
      if (beforeState?.archivo_minuta) {
        const oldTarget = parseStorageTarget(beforeState.archivo_minuta);
        if (oldTarget) {
          await db.storage.from(oldTarget.bucket).remove([oldTarget.path]).catch(() => {});
        }
      }
      nextMinutaUrl = null;
    }

    const payload: Record<string, any> = {
      tipo,
      tipo_label: getTipoLabel(tipo),
      numero,
      entidad,
      objeto,
      inicio,
      fin,
      cuantia,
      supervisor,
      estado,
    };

    if (nextMinutaUrl !== undefined) {
      payload.archivo_minuta = nextMinutaUrl;
    } else if (!id) {
      payload.archivo_minuta = null;
    }

    let saved: any = null;
    if (id) {
      const { data, error } = await db
        .from('convenios')
        .update(payload)
        .eq('id', id)
        .select('*')
        .single();
      if (error) return jsonResponse({ error: error.message }, 500);
      saved = data;
    } else {
      payload.id = targetId;
      payload.created_at = new Date().toISOString();
      const { data, error } = await db
        .from('convenios')
        .insert([payload])
        .select('*')
        .single();
      if (error) return jsonResponse({ error: error.message }, 500);
      saved = data;
    }

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: id
        ? 'Actualización de Convenio Institucional'
        : 'Registro de Convenio Institucional',
      actionType: id ? 'MODIFICACION' : fileEntry ? 'SUBIDA_ARCHIVO' : 'GESTION',
      entity: 'Convenios y Cooperación',
      entityId: numero,
      before: beforeState
        ? {
            numero: beforeState.numero,
            entidad: beforeState.entidad,
            archivo_minuta: beforeState.archivo_minuta || null,
          }
        : null,
      after: {
        id: targetId,
        numero,
        entidad,
        archivo_minuta: saved?.archivo_minuta || null,
      },
      details: id
        ? `Se actualizó el convenio ${numero} con ${entidad}${fileEntry ? ` · Minuta "${fileEntry.name}"` : ''}.`
        : `Se registró el convenio ${numero} con ${entidad} (${getTipoLabel(tipo)})${fileEntry ? ` con minuta "${fileEntry.name}"` : ''}.`,
      severity: 'INFO',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return jsonResponse({ success: true, convenio: saved });
  } catch (err: any) {
    console.error('[CONVENIOS POST] Error:', err);
    return jsonResponse({ error: err?.message || 'Error guardando convenio institucional.' }, 500);
  }
};

async function handleMinutaPatch(request: Request, cookies: any, clientAddress?: string) {
  const guard = await requireApiPermission(
    cookies,
    [
      { module: 'relacionamiento_institucional', action: 'editar' },
      { module: 'relacionamiento_institucional', action: 'crear' },
    ],
    'No cuenta con permisos para gestionar minutas en Convenios.'
  );
  if (!guard.ok) return guard.response;

  const contentType = request.headers.get('content-type') || '';
  let id = '';
  let removeMinuta = false;
  let fileEntry: File | null = null;

  if (contentType.includes('multipart/form-data')) {
    const formData = await request.formData();
    id = String(formData.get('id') || '').trim();
    removeMinuta =
      String(formData.get('remove_minuta') || '') === 'true' ||
      String(formData.get('remove_archivo') || '') === 'true';
    const rawFile = formData.get('archivo') || formData.get('minuta');
    if (rawFile instanceof File && rawFile.size > 0) {
      fileEntry = rawFile;
    }
  } else {
    const body = await request.json().catch(() => ({}));
    id = String(body?.id || '').trim();
    removeMinuta = Boolean(body?.remove_minuta || body?.remove_archivo);
  }

  if (!id) {
    return jsonResponse({ error: 'Identificador del convenio obligatorio.' }, 400);
  }
  if (!fileEntry && !removeMinuta) {
    return jsonResponse({ error: 'Adjunte un documento de minuta válido.' }, 400);
  }
  if (fileEntry) {
    const validationErr = validateFile(fileEntry);
    if (validationErr) return jsonResponse({ error: validationErr }, 400);
  }

  const db = (supabaseAdmin || supabase) as any;
  const { data: prev, error: prevErr } = await db
    .from('convenios')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (prevErr || !prev) {
    return jsonResponse({ error: 'Convenio no encontrado.' }, 404);
  }

  let nextUrl: string | null = null;
  if (fileEntry) {
    nextUrl = await uploadMinutaFile(db, id, fileEntry, prev.archivo_minuta);
  } else if (removeMinuta) {
    if (prev.archivo_minuta) {
      const oldTarget = parseStorageTarget(prev.archivo_minuta);
      if (oldTarget) {
        await db.storage.from(oldTarget.bucket).remove([oldTarget.path]).catch(() => {});
      }
    }
    nextUrl = null;
  }

  const { data: updated, error: updErr } = await db
    .from('convenios')
    .update({ archivo_minuta: nextUrl })
    .eq('id', id)
    .select('*')
    .single();

  if (updErr) {
    return jsonResponse({ error: updErr.message }, 500);
  }

  const actor = await resolveSessionActor(cookies, null);
  const clientIp = extractClientIp(request, clientAddress);

  await logSystemActivity({
    actor,
    ip: clientIp,
    action: fileEntry
      ? 'Carga de Minuta · Convenios y Cooperación'
      : 'Eliminación de Minuta · Convenios y Cooperación',
    actionType: fileEntry ? 'SUBIDA_ARCHIVO' : 'ELIMINACION',
    entity: 'Convenios y Cooperación',
    entityId: prev.numero || id,
    before: { archivo_minuta: prev.archivo_minuta || null },
    after: { archivo_minuta: nextUrl },
    details: fileEntry
      ? `Se adjuntó la minuta "${fileEntry.name}" al convenio ${prev.numero} (${prev.entidad}).`
      : `Se eliminó la minuta del convenio ${prev.numero} (${prev.entidad}).`,
    severity: fileEntry ? 'INFO' : 'WARN',
    request,
    clientAddress,
    cookies,
  }).catch(() => {});

  return jsonResponse({
    success: true,
    convenio: updated,
    archivo_minuta: nextUrl,
    archivo_nombre: fileEntry?.name || null,
  });
}

export const PATCH: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    return await handleMinutaPatch(request, cookies, clientAddress);
  } catch (err: any) {
    console.error('[CONVENIOS PATCH] Error:', err);
    return jsonResponse({ error: err?.message || 'Error actualizando minuta del convenio.' }, 500);
  }
};

export const PUT: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    return await handleMinutaPatch(request, cookies, clientAddress);
  } catch (err: any) {
    console.error('[CONVENIOS PUT] Error:', err);
    return jsonResponse({ error: err?.message || 'Error actualizando minuta del convenio.' }, 500);
  }
};

export const DELETE: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const guard = await requireApiPermission(
      cookies,
      { module: 'relacionamiento_institucional', action: 'eliminar' },
      'No cuenta con permisos para eliminar convenios institucionales.'
    );
    if (!guard.ok) return guard.response;

    const body = await request.json().catch(() => ({}));
    const id = String(body?.id || '').trim();
    if (!id) {
      return jsonResponse({ error: 'El identificador del convenio es obligatorio.' }, 400);
    }

    const db = (supabaseAdmin || supabase) as any;
    const { data: prev } = await db
      .from('convenios')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (!prev) {
      return jsonResponse({ error: 'Convenio no encontrado.' }, 404);
    }

    if (prev.archivo_minuta) {
      const target = parseStorageTarget(prev.archivo_minuta);
      if (target) {
        await db.storage.from(target.bucket).remove([target.path]).catch(() => {});
      }
    }

    const { error } = await db.from('convenios').delete().eq('id', id);
    if (error) {
      return jsonResponse({ error: error.message }, 500);
    }

    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: `Eliminación de Convenio — ${prev.numero || id}`,
      actionType: 'ELIMINACION',
      entity: 'Convenios y Cooperación',
      entityId: prev.numero || id,
      before: prev,
      details: `Se eliminó el convenio "${prev.numero}" (${prev.entidad}).`,
      severity: 'CRITICAL',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return jsonResponse({ success: true, deletedId: id });
  } catch (err: any) {
    console.error('[CONVENIOS DELETE] Error:', err);
    return jsonResponse({ error: err?.message || 'Error eliminando convenio.' }, 500);
  }
};
