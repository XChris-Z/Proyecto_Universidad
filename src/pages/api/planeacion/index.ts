// src/pages/api/planeacion/index.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { Buffer } from 'node:buffer';
import { supabase, supabaseAdmin } from '@lib/supabase';
import { SESSION_COOKIE_KEY } from '@lib/constants';
import { resolveUserRbacServer } from '@lib/rbac-server';
import { tienePermiso } from '@lib/permisos';
import { logSystemActivity } from '@lib/audit';
import { extractClientIp, resolveSessionActor } from '@lib/request-actor';

const ALLOWED_EXTS = new Set(['pdf', 'xlsx', 'xls', 'docx', 'doc', 'pptx']);
const MAX_FILE_BYTES = 25 * 1024 * 1024;

function getExt(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx + 1).toLowerCase() : '';
}

function parseStorageTarget(archivoUrl?: string | null): { bucket: string; path: string } | null {
  if (!archivoUrl) return null;
  const match = String(archivoUrl).match(/\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/);
  if (!match || !match[1] || !match[2]) return null;
  return {
    bucket: decodeURIComponent(match[1]),
    path: decodeURIComponent(match[2].split('?')[0] || ''),
  };
}

async function requireAuth(cookies: any, action: 'ver' | 'crear' | 'editar' | 'eliminar') {
  const sessionUserId = cookies.get(SESSION_COOKIE_KEY)?.value;
  if (!sessionUserId) {
    return {
      ok: false as const,
      res: new Response(JSON.stringify({ error: 'Sesión no autenticada.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    };
  }
  const rbac = await resolveUserRbacServer(sessionUserId);
  if (!rbac.authenticated) {
    return {
      ok: false as const,
      res: new Response(JSON.stringify({ error: 'Sesión inválida o expirada.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    };
  }
  if (!rbac.isAdmin && !tienePermiso(rbac, 'planeacion_csu', action)) {
    return {
      ok: false as const,
      res: new Response(JSON.stringify({ error: 'No tiene permisos suficientes en Planeación CSU.' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    };
  }
  return { ok: true as const, rbac };
}

export const GET: APIRoute = async ({ cookies }) => {
  try {
    const auth = await requireAuth(cookies, 'ver');
    if (!auth.ok) return auth.res;

    const db = (supabaseAdmin || supabase) as any;
    const { data, error } = await db
      .from('planeacion_informes')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ success: true, informes: Array.isArray(data) ? data : [] }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
      },
    });
  } catch (err: any) {
    console.error('[PLANEACION GET] Error:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Error consultando informes CSU.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

export const POST: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const contentType = request.headers.get('content-type') || '';

    let id = '';
    let tipo = 'financiero';
    let periodo = '';
    let radicadoCsu = '';
    let ingresos = '';
    let gastos = '';
    let ejecucionPct = 0;
    let observaciones = '';
    let estado = 'Aprobado CSU';
    let removeArchivo = false;
    let fileEntry: File | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      id = String(formData.get('id') || '').trim();
      tipo = String(formData.get('tipo') || 'financiero').trim() || 'financiero';
      periodo = String(formData.get('periodo') || '').trim();
      radicadoCsu = String(formData.get('radicado_csu') || '').trim();
      ingresos = String(formData.get('ingresos') || '').trim();
      gastos = String(formData.get('gastos') || '').trim();
      ejecucionPct = Math.max(0, Math.min(100, Number(formData.get('ejecucion_pct')) || 0));
      observaciones = String(formData.get('observaciones') || '').trim();
      estado = String(formData.get('estado') || 'Aprobado CSU').trim() || 'Aprobado CSU';
      removeArchivo = String(formData.get('remove_archivo') || '') === 'true';

      const rawFile = formData.get('archivo');
      if (rawFile instanceof File && rawFile.size > 0) {
        fileEntry = rawFile;
      }
    } else {
      const body = await request.json().catch(() => ({}));
      id = String(body?.id || '').trim();
      tipo = String(body?.tipo || 'financiero').trim() || 'financiero';
      periodo = String(body?.periodo || '').trim();
      radicadoCsu = String(body?.radicado_csu || '').trim();
      ingresos = String(body?.ingresos || '').trim();
      gastos = String(body?.gastos || '').trim();
      ejecucionPct = Math.max(0, Math.min(100, Number(body?.ejecucion_pct) || 0));
      observaciones = String(body?.observaciones || '').trim();
      estado = String(body?.estado || 'Aprobado CSU').trim() || 'Aprobado CSU';
      removeArchivo = Boolean(body?.remove_archivo);
    }

    const auth = await requireAuth(cookies, id ? 'editar' : 'crear');
    if (!auth.ok) return auth.res;

    if (!periodo) {
      return new Response(JSON.stringify({ error: 'El período / vigencia del informe es obligatorio.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (fileEntry) {
      const ext = getExt(fileEntry.name);
      if (!ALLOWED_EXTS.has(ext)) {
        return new Response(
          JSON.stringify({ error: `Formato no permitido ("${fileEntry.name}"). Use PDF, XLSX, XLS, DOCX, DOC o PPTX.` }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (fileEntry.size > MAX_FILE_BYTES) {
        return new Response(
          JSON.stringify({ error: `El archivo "${fileEntry.name}" supera el tamaño máximo permitido de 25 MB.` }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);
    const db = (supabaseAdmin || supabase) as any;

    const targetId = id || `plan-${Date.now().toString(36)}`;
    let beforeState: any = null;
    if (id) {
      const { data: prev } = await db
        .from('planeacion_informes')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (!prev) {
        return new Response(JSON.stringify({ error: 'Informe CSU no encontrado para edición.' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      beforeState = prev;
    }

    let uploadedUrl: string | null | undefined;
    let uploadedName: string | null | undefined;
    let uploadedSize: number | null | undefined;

    if (fileEntry) {
      const cleanName = fileEntry.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `${targetId}/${Date.now()}_${cleanName}`;
      const rawBuffer = await fileEntry.arrayBuffer();
      const storageBytes = Buffer.from(rawBuffer.slice(0));

      const { error: uploadErr } = await db.storage
        .from('planeacion')
        .upload(storagePath, storageBytes, {
          contentType: fileEntry.type || 'application/octet-stream',
          upsert: true,
        });

      if (uploadErr) {
        return new Response(
          JSON.stringify({ error: `Error subiendo archivo soporte a Storage: ${uploadErr.message}` }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Si reemplaza un archivo previo, limpiar el anterior en Storage
      if (beforeState?.archivo_url) {
        const oldTarget = parseStorageTarget(beforeState.archivo_url);
        if (oldTarget) {
          await db.storage.from(oldTarget.bucket).remove([oldTarget.path]).catch(() => {});
        }
      }

      const { data: pubData } = db.storage.from('planeacion').getPublicUrl(storagePath);
      uploadedUrl = pubData?.publicUrl || null;
      uploadedName = fileEntry.name;
      uploadedSize = fileEntry.size;
    } else if (removeArchivo && beforeState?.archivo_url) {
      const oldTarget = parseStorageTarget(beforeState.archivo_url);
      if (oldTarget) {
        await db.storage.from(oldTarget.bucket).remove([oldTarget.path]).catch(() => {});
      }
      uploadedUrl = null;
      uploadedName = null;
      uploadedSize = null;
    }

    const payload: Record<string, any> = {
      tipo,
      periodo,
      radicado_csu: radicadoCsu || null,
      ejecucion_pct: ejecucionPct,
      ingresos: ingresos || null,
      gastos: gastos || null,
      observaciones: observaciones || null,
      estado,
    };

    if (uploadedUrl !== undefined) {
      payload.archivo_url = uploadedUrl;
      payload.archivo_nombre = uploadedName ?? null;
      payload.archivo_tamano = uploadedSize ?? null;
    }

    let savedInforme: any = null;
    if (id) {
      const { data, error } = await db
        .from('planeacion_informes')
        .update(payload)
        .eq('id', id)
        .select('*')
        .single();
      if (error) {
        return new Response(JSON.stringify({ error: error.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      savedInforme = data;
    } else {
      payload.id = targetId;
      payload.created_at = new Date().toISOString();
      const { data, error } = await db
        .from('planeacion_informes')
        .insert([payload])
        .select('*')
        .single();
      if (error) {
        return new Response(JSON.stringify({ error: error.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      savedInforme = data;
    }

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: id
        ? 'Actualización de Informe de Planeación CSU'
        : 'Radicación de Informe de Planeación CSU',
      actionType: id ? 'MODIFICACION' : fileEntry ? 'SUBIDA_ARCHIVO' : 'GESTION',
      entity: 'Planeación Estratégica',
      entityId: targetId,
      before: beforeState
        ? {
            periodo: beforeState.periodo,
            radicado_csu: beforeState.radicado_csu,
            archivo_nombre: beforeState.archivo_nombre || null,
          }
        : null,
      after: {
        id: targetId,
        tipo,
        periodo,
        archivo_nombre: savedInforme?.archivo_nombre || null,
      },
      details: id
        ? `Se actualizó el informe de ${tipo} (${periodo}) ante el CSU${savedInforme?.archivo_nombre ? ` · Soporte: ${savedInforme.archivo_nombre}` : ''}.`
        : `Se radicó el informe de ${tipo} (${periodo}) ante el Consejo Superior Universitario${savedInforme?.archivo_nombre ? ` con soporte "${savedInforme.archivo_nombre}"` : ''}.`,
      severity: 'INFO',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return new Response(JSON.stringify({ success: true, informe: savedInforme }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    console.error('[PLANEACION POST] Error:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Error guardando informe CSU.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

export const PATCH: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const auth = await requireAuth(cookies, 'editar');
    if (!auth.ok) return auth.res;

    const db = (supabaseAdmin || supabase) as any;
    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);
    const contentType = request.headers.get('content-type') || '';

    let id = '';
    let removeArchivo = false;
    let fileEntry: File | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      id = String(formData.get('id') || '').trim();
      const rm = String(formData.get('remove_archivo') || formData.get('remove_pdf') || '').toLowerCase();
      removeArchivo = rm === 'true' || rm === '1';
      const rawFile = formData.get('archivo');
      if (rawFile instanceof File && rawFile.size > 0) {
        fileEntry = rawFile;
      }
    } else {
      const body = await request.json().catch(() => ({}));
      id = String(body?.id || '').trim();
      removeArchivo = body?.remove_archivo === true || body?.remove_pdf === true;
    }

    if (!id) {
      return new Response(JSON.stringify({ error: 'El identificador del informe es obligatorio.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { data: prev } = await db
      .from('planeacion_informes')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (!prev) {
      return new Response(JSON.stringify({ error: 'Informe CSU no encontrado.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (!removeArchivo && !fileEntry) {
      return new Response(JSON.stringify({ error: 'Debe adjuntar un archivo o indicar eliminación del soporte.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const updateFields: Record<string, any> = {};

    if (fileEntry) {
      const ext = getExt(fileEntry.name);
      if (!ALLOWED_EXTS.has(ext)) {
        return new Response(
          JSON.stringify({ error: 'Formato no permitido. Use PDF, XLSX, XLS, DOCX, DOC o PPTX.' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (fileEntry.size > MAX_FILE_BYTES) {
        return new Response(JSON.stringify({ error: 'El archivo excede el máximo de 25 MB.' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const cleanName = fileEntry.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `${id}/${Date.now()}_${cleanName}`;
      const rawBuffer = await fileEntry.arrayBuffer();
      const storageBytes = Buffer.from(rawBuffer.slice(0));

      const { error: uploadErr } = await db.storage
        .from('planeacion')
        .upload(storagePath, storageBytes, {
          contentType: fileEntry.type || 'application/octet-stream',
          upsert: true,
        });

      if (uploadErr) {
        return new Response(
          JSON.stringify({ error: `Error subiendo soporte a Storage: ${uploadErr.message}` }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (prev.archivo_url) {
        const oldTarget = parseStorageTarget(prev.archivo_url);
        if (oldTarget) {
          await db.storage.from(oldTarget.bucket).remove([oldTarget.path]).catch(() => {});
        }
      }

      const { data: pubData } = db.storage.from('planeacion').getPublicUrl(storagePath);
      updateFields.archivo_url = pubData?.publicUrl || null;
      updateFields.archivo_nombre = fileEntry.name;
      updateFields.archivo_tamano = fileEntry.size;
    } else if (removeArchivo) {
      if (prev.archivo_url) {
        const oldTarget = parseStorageTarget(prev.archivo_url);
        if (oldTarget) {
          await db.storage.from(oldTarget.bucket).remove([oldTarget.path]).catch(() => {});
        }
      }
      updateFields.archivo_url = null;
      updateFields.archivo_nombre = null;
      updateFields.archivo_tamano = null;
    }

    const { data: updated, error: updErr } = await db
      .from('planeacion_informes')
      .update(updateFields)
      .eq('id', id)
      .select('*')
      .single();

    if (updErr) {
      return new Response(JSON.stringify({ error: updErr.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: removeArchivo && !fileEntry
        ? `Eliminación de Soporte PDF · Planeación CSU — ${prev.radicado_csu || prev.periodo || id}`
        : `Adjunto de Soporte · Planeación CSU — ${prev.radicado_csu || prev.periodo || id}`,
      actionType: removeArchivo && !fileEntry ? 'ELIMINACION' : 'SUBIDA_ARCHIVO',
      entity: 'Planeación Estratégica',
      entityId: id,
      before: { archivo_nombre: prev.archivo_nombre || null },
      after: { archivo_nombre: updated?.archivo_nombre || null },
      details: removeArchivo && !fileEntry
        ? `Se eliminó el documento soporte "${prev.archivo_nombre || 'adjunto'}" del informe "${prev.radicado_csu || prev.periodo || id}".`
        : `Se adjuntó "${fileEntry?.name}" al informe "${prev.radicado_csu || prev.periodo || id}".`,
      severity: removeArchivo && !fileEntry ? 'WARN' : 'INFO',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return new Response(JSON.stringify({ success: true, informe: updated }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    console.error('[PLANEACION PATCH] Error:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Error actualizando soporte CSU.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

export const DELETE: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const auth = await requireAuth(cookies, 'eliminar');
    if (!auth.ok) return auth.res;

    const body = await request.json().catch(() => ({}));
    const id = String(body?.id || '').trim();
    if (!id) {
      return new Response(JSON.stringify({ error: 'El identificador del informe es obligatorio.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);
    const db = (supabaseAdmin || supabase) as any;

    const { data: row } = await db
      .from('planeacion_informes')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (row?.archivo_url) {
      const target = parseStorageTarget(row.archivo_url);
      if (target) {
        await db.storage.from(target.bucket).remove([target.path]).catch(() => {});
      }
    }

    const { error } = await db.from('planeacion_informes').delete().eq('id', id);
    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: `Eliminación de Informe CSU — ${row?.radicado_csu || row?.periodo || id}`,
      actionType: 'ELIMINACION',
      entity: 'Planeación Estratégica',
      entityId: id,
      details: `Se eliminó el informe de planeación "${row?.radicado_csu || row?.periodo || id}".`,
      severity: 'CRITICAL',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return new Response(JSON.stringify({ success: true, deletedId: id }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    console.error('[PLANEACION DELETE] Error:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Error eliminando informe.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
