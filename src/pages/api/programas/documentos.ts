// src/pages/api/programas/documentos.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { Buffer } from 'node:buffer';
import { supabase, supabaseAdmin } from '@lib/supabase';
import { SESSION_COOKIE_KEY } from '@lib/constants';
import { resolveUserRbacServer } from '@lib/rbac-server';
import { tienePermiso } from '@lib/permisos';
import { logSystemActivity } from '@lib/audit';
import { extractClientIp, resolveSessionActor } from '@lib/request-actor';

const ALLOWED_EXTS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'png', 'jpg', 'jpeg']);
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

export const POST: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const sessionUserId = cookies.get(SESSION_COOKIE_KEY)?.value;
    if (!sessionUserId) {
      return new Response(JSON.stringify({ error: 'Sesión no autenticada.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const rbac = await resolveUserRbacServer(sessionUserId);
    if (!rbac.authenticated) {
      return new Response(JSON.stringify({ error: 'Sesión inválida o expirada.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (
      !rbac.isAdmin &&
      !tienePermiso(rbac, 'programas_academicos', 'editar') &&
      !tienePermiso(rbac, 'programas_academicos', 'crear')
    ) {
      return new Response(JSON.stringify({ error: 'No tiene permisos para cargar documentos en Programas Académicos.' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const formData = await request.formData();
    const programaId = String(formData.get('programa_id') || '').trim();
    const tipoDocumento = String(formData.get('tipo_documento') || 'Anexo / Soporte').trim() || 'Anexo / Soporte';
    const tituloCustom = String(formData.get('titulo') || '').trim();

    if (!programaId) {
      return new Response(JSON.stringify({ error: 'El identificador del programa es obligatorio.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const files = [
      ...formData.getAll('archivos'),
      ...formData.getAll('archivo'),
      ...formData.getAll('file'),
    ].filter((f): f is File => f instanceof File && f.size > 0);

    if (files.length === 0) {
      return new Response(JSON.stringify({ error: 'Debe adjuntar al menos un archivo válido.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    for (const file of files) {
      const ext = getExt(file.name);
      if (!ALLOWED_EXTS.has(ext)) {
        return new Response(
          JSON.stringify({ error: `Formato no permitido en "${file.name}". Use PDF, DOC, DOCX, XLS, XLSX, PNG o JPG.` }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (file.size > MAX_FILE_BYTES) {
        return new Response(
          JSON.stringify({ error: `El archivo "${file.name}" supera el tamaño máximo de 25 MB.` }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);
    const db = (supabaseAdmin || supabase) as any;

    const { data: prog } = await db
      .from('programas_academicos')
      .select('id, nombre, archivo_url, archivo_nombre')
      .eq('id', programaId)
      .maybeSingle();

    if (!prog) {
      return new Response(JSON.stringify({ error: 'Programa académico no encontrado.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const rowsToInsert: any[] = [];
    const baseTs = Date.now();

    for (let i = 0; i < files.length; i++) {
      const file = files[i]!;
      const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `${programaId}/${baseTs}_${i}_${cleanName}`;

      // Clonar buffer antes de enviarlo a Storage para prevenir detached ArrayBuffer
      const rawBuffer = await file.arrayBuffer();
      const storageBytes = Buffer.from(rawBuffer.slice(0));

      const { error: uploadErr } = await db.storage
        .from('programas')
        .upload(storagePath, storageBytes, {
          contentType: file.type || 'application/octet-stream',
          upsert: true,
        });

      if (uploadErr) {
        return new Response(
          JSON.stringify({ error: `Error subiendo "${file.name}": ${uploadErr.message}` }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const { data: pubData } = db.storage.from('programas').getPublicUrl(storagePath);
      const baseTitle = file.name.replace(/\.[^/.]+$/, '') || file.name;
      const finalTitle = files.length === 1 && tituloCustom ? tituloCustom : baseTitle;

      rowsToInsert.push({
        programa_id: programaId,
        titulo: finalTitle,
        tipo_documento: tipoDocumento,
        archivo_url: pubData?.publicUrl || '',
        archivo_nombre: file.name,
        tamano_bytes: file.size,
        subido_por: actor.name,
        created_at: new Date(baseTs + i).toISOString(),
      });
    }

    const { data: insertedDocs, error: insertErr } = await db
      .from('programas_documentos')
      .insert(rowsToInsert)
      .select('*');

    if (insertErr) {
      return new Response(JSON.stringify({ error: insertErr.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Si el programa no tenía documento principal previo, enlazar el primero sin sobrescribir existentes
    if (!prog.archivo_url && insertedDocs?.[0]) {
      const first = insertedDocs[0];
      await db
        .from('programas_academicos')
        .update({
          archivo_url: first.archivo_url,
          archivo_nombre: first.archivo_nombre,
        })
        .eq('id', programaId);
    }

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: `Carga múltiple de soportes — ${prog.nombre}`,
      actionType: 'SUBIDA_ARCHIVO',
      entity: 'Gestión Académica',
      entityId: programaId,
      after: {
        programa: prog.nombre,
        archivos_subidos: rowsToInsert.map((r) => r.archivo_nombre),
        tipo_documento: tipoDocumento,
      },
      details: `Se cargaron ${rowsToInsert.length} documento(s) (${tipoDocumento}) para el programa "${prog.nombre}": ${rowsToInsert.map((r) => r.archivo_nombre).join(', ')}.`,
      severity: 'INFO',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return new Response(
      JSON.stringify({
        success: true,
        documentos: insertedDocs || [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('[PROGRAMAS DOCS POST] Error:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Error subiendo documentos.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

export const DELETE: APIRoute = async ({ request, url, cookies, clientAddress }) => {
  try {
    const sessionUserId = cookies.get(SESSION_COOKIE_KEY)?.value;
    if (!sessionUserId) {
      return new Response(JSON.stringify({ error: 'Sesión no autenticada.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const rbac = await resolveUserRbacServer(sessionUserId);
    if (!rbac.authenticated) {
      return new Response(JSON.stringify({ error: 'Sesión inválida o expirada.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (
      !rbac.isAdmin &&
      !tienePermiso(rbac, 'programas_academicos', 'eliminar') &&
      !tienePermiso(rbac, 'programas_academicos', 'editar')
    ) {
      return new Response(JSON.stringify({ error: 'No tiene permisos para eliminar documentos de programas.' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const body = await request.json().catch(() => ({}));
    const docId = String(body?.id || url.searchParams.get('id') || '').trim();
    const bodyProgId = String(body?.programa_id || url.searchParams.get('programa_id') || '').trim();
    if (!docId) {
      return new Response(JSON.stringify({ error: 'El identificador del documento es obligatorio.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);
    const db = (supabaseAdmin || supabase) as any;

    if (docId.startsWith('legacy-')) {
      const legacyProgId = bodyProgId || docId.replace(/^legacy-/, '');
      const { data: legacyProg } = await db
        .from('programas_academicos')
        .select('*')
        .eq('id', legacyProgId)
        .maybeSingle();

      if (!legacyProg) {
        return new Response(JSON.stringify({ error: 'Programa académico no encontrado.' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (legacyProg.archivo_url) {
        const target = parseStorageTarget(legacyProg.archivo_url);
        if (target) {
          await db.storage.from(target.bucket).remove([target.path]).catch(() => {});
        }
      }

      await db
        .from('programas_academicos')
        .update({ archivo_url: null, archivo_nombre: null, radicado_saces: null })
        .eq('id', legacyProgId);

      await logSystemActivity({
        actor,
        ip: clientIp,
        action: `Eliminación de Soporte PDF — ${legacyProg.nombre || legacyProgId}`,
        actionType: 'ELIMINACION',
        entity: 'Gestión Académica',
        entityId: legacyProgId,
        before: { archivo_nombre: legacyProg.archivo_nombre || 'legacy' },
        details: `Se eliminó el documento soporte legado de ${legacyProg.nombre || legacyProgId}.`,
        severity: 'CRITICAL',
        request,
        clientAddress,
        cookies,
      }).catch(() => {});

      return new Response(JSON.stringify({ success: true, deletedId: docId }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { data: docRow, error: fetchErr } = await db
      .from('programas_documentos')
      .select('*')
      .eq('id', docId)
      .maybeSingle();

    if (fetchErr || !docRow) {
      return new Response(JSON.stringify({ error: 'Documento no encontrado.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const target = parseStorageTarget(docRow.archivo_url);
    if (target) {
      await db.storage.from(target.bucket).remove([target.path]).catch(() => {});
    }

    const { error: delErr } = await db
      .from('programas_documentos')
      .delete()
      .eq('id', docId);

    if (delErr) {
      return new Response(JSON.stringify({ error: delErr.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Sincronizar columnas heredadas en programas_academicos si correspondía al archivo eliminado
    const { data: progRow } = await db
      .from('programas_academicos')
      .select('id, nombre, archivo_url')
      .eq('id', docRow.programa_id)
      .maybeSingle();

    if (progRow) {
      const { data: nextDocs } = await db
        .from('programas_documentos')
        .select('archivo_url, archivo_nombre')
        .eq('programa_id', docRow.programa_id)
        .order('created_at', { ascending: false })
        .limit(1);

      const nextDoc = Array.isArray(nextDocs) && nextDocs[0] ? nextDocs[0] : null;
      if (progRow.archivo_url === docRow.archivo_url || !nextDoc) {
        await db
          .from('programas_academicos')
          .update({
            archivo_url: nextDoc?.archivo_url || null,
            archivo_nombre: nextDoc?.archivo_nombre || null,
            radicado_saces: nextDoc
              ? `DOC:${JSON.stringify({ url: nextDoc.archivo_url, nombre: nextDoc.archivo_nombre })}`
              : null,
          })
          .eq('id', docRow.programa_id);
      }
    }

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: `Eliminación de Soporte — ${progRow?.nombre || docRow.programa_id}`,
      actionType: 'ELIMINACION',
      entity: 'Gestión Académica',
      entityId: docRow.programa_id,
      before: {
        documento_id: docId,
        archivo_nombre: docRow.archivo_nombre,
        tipo_documento: docRow.tipo_documento,
      },
      details: `Se eliminó el documento "${docRow.archivo_nombre}" del expediente de ${progRow?.nombre || docRow.programa_id}.`,
      severity: 'CRITICAL',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return new Response(JSON.stringify({ success: true, deletedId: docId }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    console.error('[PROGRAMAS DOCS DELETE] Error:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Error eliminando documento.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
