// src/pages/api/juzgamiento/index.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { Buffer } from 'node:buffer';
import { supabase, supabaseAdmin } from '@lib/supabase';
import { SESSION_COOKIE_KEY } from '@lib/constants';
import { resolveUserRbacServer } from '@lib/rbac-server';
import { tienePermiso } from '@lib/permisos';
import { logSystemActivity } from '@lib/audit';
import { extractClientIp, resolveSessionActor } from '@lib/request-actor';

const ALLOWED_EXTS = new Set(['pdf', 'docx', 'doc', 'png', 'jpg', 'jpeg']);
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const BUCKET_NAME = 'juzgamiento';

function getExt(filename: string): string {
  const clean = String(filename || '').split('?')[0] || '';
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx + 1).toLowerCase() : '';
}

function parseStorageTarget(archivoUrl?: string | null): { bucket: string; path: string } | null {
  if (!archivoUrl) return null;
  const match = String(archivoUrl).match(/\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/);
  if (!match || !match[1] || !match[2]) return null;
  return {
    bucket: decodeURIComponent(match[1]),
    path: decodeURIComponent((match[2].split('?')[0] || '')),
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

async function requireAuth(cookies: any, action: 'ver' | 'crear' | 'editar' | 'eliminar') {
  const sessionUserId = cookies.get(SESSION_COOKIE_KEY)?.value;
  if (!sessionUserId) {
    return { ok: false as const, res: jsonResponse({ error: 'Sesión no autenticada.' }, 401) };
  }
  const rbac = await resolveUserRbacServer(sessionUserId);
  if (!rbac.authenticated) {
    return { ok: false as const, res: jsonResponse({ error: 'Sesión inválida o expirada.' }, 401) };
  }
  if (!rbac.isAdmin && !tienePermiso(rbac, 'fase_juzgamiento', action)) {
    return {
      ok: false as const,
      res: jsonResponse({ error: 'No tiene permisos suficientes en Fase de Juzgamiento.' }, 403),
    };
  }
  return { ok: true as const, rbac };
}

function validateUploadedFile(fileEntry: File): string | null {
  const ext = getExt(fileEntry.name);
  if (!ALLOWED_EXTS.has(ext)) {
    return `Formato no permitido ("${fileEntry.name}"). Use PDF, DOCX, DOC, PNG o JPG.`;
  }
  if (fileEntry.size > MAX_FILE_BYTES) {
    return `El archivo "${fileEntry.name}" supera el límite de 25 MB.`;
  }
  return null;
}

async function uploadJuzgamientoFile(
  db: any,
  processId: string,
  fileEntry: File,
  previousUrl?: string | null
): Promise<{ archivo_url: string; archivo_nombre: string; archivo_tamano: number }> {
  const cleanName = fileEntry.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `${processId}/${Date.now()}_${cleanName}`;
  const rawBuffer = await fileEntry.arrayBuffer();
  const storageBytes = Buffer.from(rawBuffer.slice(0));

  const { error: uploadErr } = await db.storage
    .from(BUCKET_NAME)
    .upload(storagePath, storageBytes, {
      contentType: fileEntry.type || 'application/octet-stream',
      upsert: true,
    });

  if (uploadErr) {
    throw new Error(`Error subiendo documento a Storage: ${uploadErr.message}`);
  }

  if (previousUrl) {
    const oldTarget = parseStorageTarget(previousUrl);
    if (oldTarget) {
      await db.storage.from(oldTarget.bucket).remove([oldTarget.path]).catch(() => {});
    }
  }

  const { data: pubData } = db.storage.from(BUCKET_NAME).getPublicUrl(storagePath);
  return {
    archivo_url: pubData?.publicUrl || '',
    archivo_nombre: fileEntry.name,
    archivo_tamano: fileEntry.size,
  };
}

export const GET: APIRoute = async ({ cookies }) => {
  try {
    const auth = await requireAuth(cookies, 'ver');
    if (!auth.ok) return auth.res;

    const db = (supabaseAdmin || supabase) as any;
    const { data, error } = await db
      .from('juzgamiento_procesos')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      return jsonResponse({ error: error.message }, 500);
    }

    return jsonResponse({ success: true, procesos: Array.isArray(data) ? data : [] });
  } catch (err: any) {
    console.error('[JUZGAMIENTO GET] Error:', err);
    return jsonResponse({ error: err?.message || 'Error consultando expedientes disciplinarios.' }, 500);
  }
};

export const POST: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const contentType = request.headers.get('content-type') || '';

    let id = '';
    let radicado = '';
    let implicado = '';
    let cargo = '';
    let tipoActo = '';
    let etapaProcesal = 'Indagación Previa';
    let fechaNotificacion = '';
    let conducta = '';
    let segundaInstancia = 'Consejo Superior / Rectoría';
    let removeArchivo = false;
    let fileEntry: File | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      id = String(formData.get('id') || '').trim();
      radicado = String(formData.get('radicado') || '').trim();
      implicado = String(formData.get('implicado') || '').trim();
      cargo = String(formData.get('cargo') || '').trim();
      tipoActo = String(formData.get('tipo_acto') || '').trim();
      etapaProcesal = String(formData.get('etapa_procesal') || 'Indagación Previa').trim() || 'Indagación Previa';
      fechaNotificacion = String(formData.get('fecha_notificacion') || '').trim();
      conducta = String(formData.get('conducta') || '').trim();
      segundaInstancia =
        String(formData.get('segunda_instancia') || 'Consejo Superior / Rectoría').trim() ||
        'Consejo Superior / Rectoría';
      removeArchivo =
        String(formData.get('remove_archivo') || '') === 'true' ||
        String(formData.get('remove_pdf') || '') === 'true';

      const rawFile = formData.get('archivo');
      if (rawFile instanceof File && rawFile.size > 0) {
        fileEntry = rawFile;
      }
    } else {
      const body = await request.json().catch(() => ({}));
      id = String(body?.id || '').trim();
      radicado = String(body?.radicado || '').trim();
      implicado = String(body?.implicado || '').trim();
      cargo = String(body?.cargo || '').trim();
      tipoActo = String(body?.tipo_acto || '').trim();
      etapaProcesal = String(body?.etapa_procesal || 'Indagación Previa').trim() || 'Indagación Previa';
      fechaNotificacion = String(body?.fecha_notificacion || '').trim();
      conducta = String(body?.conducta || '').trim();
      segundaInstancia =
        String(body?.segunda_instancia || 'Consejo Superior / Rectoría').trim() ||
        'Consejo Superior / Rectoría';
      removeArchivo = Boolean(body?.remove_archivo || body?.remove_pdf);
    }

    const auth = await requireAuth(cookies, id ? 'editar' : 'crear');
    if (!auth.ok) return auth.res;

    if (!radicado || !implicado || !tipoActo) {
      return jsonResponse(
        { error: 'Radicado, implicado y tipo de acto son obligatorios.' },
        400
      );
    }

    if (fileEntry) {
      const validationErr = validateUploadedFile(fileEntry);
      if (validationErr) return jsonResponse({ error: validationErr }, 400);
    }

    const db = (supabaseAdmin || supabase) as any;
    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);
    const targetId = id || `juzg-${Date.now().toString(36)}`;

    let beforeState: any = null;
    if (id) {
      const { data: prev } = await db
        .from('juzgamiento_procesos')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (!prev) {
        return jsonResponse({ error: 'Expediente disciplinario no encontrado.' }, 404);
      }
      beforeState = prev;
    }

    let fileMeta: { archivo_url: string | null; archivo_nombre: string | null; archivo_tamano: number | null } | null = null;
    if (fileEntry) {
      fileMeta = await uploadJuzgamientoFile(db, targetId, fileEntry, beforeState?.archivo_url);
    } else if (removeArchivo) {
      if (beforeState?.archivo_url) {
        const oldTarget = parseStorageTarget(beforeState.archivo_url);
        if (oldTarget) {
          await db.storage.from(oldTarget.bucket).remove([oldTarget.path]).catch(() => {});
        }
      }
      fileMeta = { archivo_url: null, archivo_nombre: null, archivo_tamano: null };
    }

    const payload: Record<string, any> = {
      radicado,
      implicado,
      cargo: cargo || null,
      tipo_acto: tipoActo,
      conducta: conducta || null,
      etapa_procesal: etapaProcesal,
      fecha_notificacion: fechaNotificacion || null,
      segunda_instancia: segundaInstancia,
    };

    if (fileMeta !== null) {
      payload.archivo_url = fileMeta.archivo_url;
      payload.archivo_nombre = fileMeta.archivo_nombre;
      payload.archivo_tamano = fileMeta.archivo_tamano;
    } else if (!id) {
      payload.archivo_url = null;
      payload.archivo_nombre = null;
      payload.archivo_tamano = null;
    }

    let savedProceso: any = null;
    if (id) {
      const { data, error } = await db
        .from('juzgamiento_procesos')
        .update(payload)
        .eq('id', id)
        .select('*')
        .single();
      if (error) return jsonResponse({ error: error.message }, 500);
      savedProceso = data;
    } else {
      payload.id = targetId;
      payload.dias_restantes = 15;
      payload.estado = 'En Términos';
      payload.created_at = new Date().toISOString();
      const { data, error } = await db
        .from('juzgamiento_procesos')
        .insert([payload])
        .select('*')
        .single();
      if (error) return jsonResponse({ error: error.message }, 500);
      savedProceso = data;
    }

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: id ? 'Actualización de Expediente Disciplinario' : 'Radicación de Auto Disciplinario',
      actionType: id ? 'MODIFICACION' : fileMeta ? 'SUBIDA_ARCHIVO' : 'GESTION',
      entity: 'Control Disciplinario',
      entityId: radicado,
      before: beforeState
        ? { radicado: beforeState.radicado, etapa_procesal: beforeState.etapa_procesal, archivo_nombre: beforeState.archivo_nombre || null }
        : null,
      after: {
        id: targetId,
        radicado,
        implicado,
        tipo_acto: tipoActo,
        archivo_nombre: savedProceso?.archivo_nombre || null,
      },
      details: id
        ? `Se actualizó el expediente "${radicado}" (${implicado}).`
        : `Se radicó el expediente procesal "${radicado}" (${tipoActo}) respecto a ${implicado}${fileMeta?.archivo_nombre ? ` con soporte "${fileMeta.archivo_nombre}"` : ''}.`,
      severity: id ? 'INFO' : 'WARN',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return jsonResponse({ success: true, proceso: savedProceso });
  } catch (err: any) {
    console.error('[JUZGAMIENTO POST] Error:', err);
    return jsonResponse({ error: err?.message || 'Error al incorporar expediente.' }, 500);
  }
};

async function handleAttachmentUpdate(request: Request, cookies: any, clientAddress?: string) {
  const auth = await requireAuth(cookies, 'editar');
  if (!auth.ok) return auth.res;

  const contentType = request.headers.get('content-type') || '';
  let id = '';
  let removeArchivo = false;
  let fileEntry: File | null = null;

  if (contentType.includes('multipart/form-data')) {
    const formData = await request.formData();
    id = String(formData.get('id') || '').trim();
    removeArchivo =
      String(formData.get('remove_archivo') || '') === 'true' ||
      String(formData.get('remove_pdf') || '') === 'true';
    const rawFile = formData.get('archivo');
    if (rawFile instanceof File && rawFile.size > 0) {
      fileEntry = rawFile;
    }
  } else {
    const body = await request.json().catch(() => ({}));
    id = String(body?.id || '').trim();
    removeArchivo = Boolean(body?.remove_archivo || body?.remove_pdf);
  }

  if (!id) {
    return jsonResponse({ error: 'Falta el ID del expediente.' }, 400);
  }
  if (!fileEntry && !removeArchivo) {
    return jsonResponse({ error: 'Adjunta un documento válido para actualizar el expediente.' }, 400);
  }
  if (fileEntry) {
    const validationErr = validateUploadedFile(fileEntry);
    if (validationErr) return jsonResponse({ error: validationErr }, 400);
  }

  const db = (supabaseAdmin || supabase) as any;
  const { data: prev, error: prevErr } = await db
    .from('juzgamiento_procesos')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (prevErr || !prev) {
    return jsonResponse({ error: 'Expediente disciplinario no encontrado.' }, 404);
  }

  const actor = await resolveSessionActor(cookies, null);
  const clientIp = extractClientIp(request, clientAddress);

  let updatePayload: Record<string, any> = {};

  if (fileEntry) {
    const fileMeta = await uploadJuzgamientoFile(db, id, fileEntry, prev.archivo_url);
    updatePayload = {
      archivo_url: fileMeta.archivo_url,
      archivo_nombre: fileMeta.archivo_nombre,
      archivo_tamano: fileMeta.archivo_tamano,
    };
  } else if (removeArchivo) {
    if (prev.archivo_url) {
      const oldTarget = parseStorageTarget(prev.archivo_url);
      if (oldTarget) {
        await db.storage.from(oldTarget.bucket).remove([oldTarget.path]).catch(() => {});
      }
    }
    updatePayload = {
      archivo_url: null,
      archivo_nombre: null,
      archivo_tamano: null,
    };
  }

  const { data: updated, error: updErr } = await db
    .from('juzgamiento_procesos')
    .update(updatePayload)
    .eq('id', id)
    .select('*')
    .single();

  if (updErr) {
    return jsonResponse({ error: updErr.message }, 500);
  }

  await logSystemActivity({
    actor,
    ip: clientIp,
    action: prev.archivo_url ? 'Actualización de Soporte — Expediente Disciplinario' : 'Carga de Soporte — Expediente Disciplinario',
    actionType: fileEntry ? 'SUBIDA_ARCHIVO' : 'MODIFICACION',
    entity: 'Control Disciplinario',
    entityId: prev.radicado || id,
    before: { archivo_nombre: prev.archivo_nombre || null },
    after: { archivo_nombre: updated?.archivo_nombre || null },
    details: fileEntry
      ? `Se adjuntó/reemplazó el documento "${updated?.archivo_nombre}" en el expediente ${prev.radicado}.`
      : `Se retiró el documento soporte del expediente ${prev.radicado}.`,
    severity: 'INFO',
    request,
    clientAddress,
    cookies,
  }).catch(() => {});

  return jsonResponse({ success: true, proceso: updated });
}

export const PATCH: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    return await handleAttachmentUpdate(request, cookies, clientAddress);
  } catch (err: any) {
    console.error('[JUZGAMIENTO PATCH] Error:', err);
    return jsonResponse({ error: err?.message || 'Error actualizando documento del expediente.' }, 500);
  }
};

export const PUT: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    return await handleAttachmentUpdate(request, cookies, clientAddress);
  } catch (err: any) {
    console.error('[JUZGAMIENTO PUT] Error:', err);
    return jsonResponse({ error: err?.message || 'Error actualizando documento del expediente.' }, 500);
  }
};

export const DELETE: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const auth = await requireAuth(cookies, 'eliminar');
    if (!auth.ok) return auth.res;

    const body = await request.json().catch(() => ({}));
    const id = String(body?.id || '').trim();
    if (!id) {
      return jsonResponse({ error: 'ID del expediente requerido.' }, 400);
    }

    const db = (supabaseAdmin || supabase) as any;
    const { data: prev } = await db
      .from('juzgamiento_procesos')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (!prev) {
      return jsonResponse({ error: 'Expediente disciplinario no encontrado.' }, 404);
    }

    if (prev.archivo_url) {
      const target = parseStorageTarget(prev.archivo_url);
      if (target) {
        await db.storage.from(target.bucket).remove([target.path]).catch(() => {});
      }
    }

    const { error: delErr } = await db.from('juzgamiento_procesos').delete().eq('id', id);
    if (delErr) {
      return jsonResponse({ error: delErr.message }, 500);
    }

    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: `Eliminación de Expediente Disciplinario — ${prev.radicado || id}`,
      actionType: 'ELIMINACION',
      entity: 'Control Disciplinario',
      entityId: prev.radicado || id,
      before: prev,
      details: `Se eliminó el expediente disciplinario "${prev.radicado}" (${prev.implicado}).`,
      severity: 'CRITICAL',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return jsonResponse({ success: true, deletedId: id });
  } catch (err: any) {
    console.error('[JUZGAMIENTO DELETE] Error:', err);
    return jsonResponse({ error: err?.message || 'Error eliminando expediente.' }, 500);
  }
};
