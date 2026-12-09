// src/pages/api/programas/index.ts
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

function parseLegacyProgramaDoc(p: any): { url: string; nombre: string } | null {
  if (p?.archivo_url) {
    return { url: String(p.archivo_url), nombre: String(p.archivo_nombre || 'Documento_Soporte.pdf') };
  }
  if (p?.radicado_saces && typeof p.radicado_saces === 'string' && p.radicado_saces.startsWith('DOC:')) {
    try {
      const parsed = JSON.parse(p.radicado_saces.slice(4));
      if (parsed?.url) {
        return { url: String(parsed.url), nombre: String(parsed.nombre || 'Documento_Soporte.pdf') };
      }
    } catch {
      const parts = p.radicado_saces.slice(4).split('|');
      if (parts[0]) return { url: parts[0], nombre: parts[1] || 'Documento_Soporte.pdf' };
    }
  }
  return null;
}

async function requireAuth(cookies: any, action: 'ver' | 'crear' | 'editar' | 'eliminar') {
  const sessionUserId = cookies.get(SESSION_COOKIE_KEY)?.value;
  if (!sessionUserId) {
    return { ok: false as const, res: new Response(JSON.stringify({ error: 'Sesión no autenticada.' }), { status: 401, headers: { 'Content-Type': 'application/json' } }) };
  }
  const rbac = await resolveUserRbacServer(sessionUserId);
  if (!rbac.authenticated) {
    return { ok: false as const, res: new Response(JSON.stringify({ error: 'Sesión inválida o expirada.' }), { status: 401, headers: { 'Content-Type': 'application/json' } }) };
  }
  if (!rbac.isAdmin && !tienePermiso(rbac, 'programas_academicos', action)) {
    return { ok: false as const, res: new Response(JSON.stringify({ error: 'No tiene permisos suficientes en Programas Académicos.' }), { status: 403, headers: { 'Content-Type': 'application/json' } }) };
  }
  return { ok: true as const, rbac };
}

export const GET: APIRoute = async ({ cookies }) => {
  try {
    const auth = await requireAuth(cookies, 'ver');
    if (!auth.ok) return auth.res;

    const db = (supabaseAdmin || supabase) as any;
    const [{ data: programas, error: progErr }, { data: docs, error: docsErr }] = await Promise.all([
      db.from('programas_academicos').select('*').order('created_at', { ascending: false }),
      db.from('programas_documentos').select('*').order('created_at', { ascending: false }),
    ]);

    if (progErr) {
      return new Response(JSON.stringify({ error: progErr.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const docsByProg = new Map<string, any[]>();
    if (!docsErr && Array.isArray(docs)) {
      for (const doc of docs) {
        const pid = String(doc?.programa_id || '');
        if (!pid) continue;
        const arr = docsByProg.get(pid) || [];
        arr.push(doc);
        docsByProg.set(pid, arr);
      }
    }

    const enriched = (Array.isArray(programas) ? programas : []).map((p: any) => {
      const pid = String(p.id);
      const list = [...(docsByProg.get(pid) || [])];
      if (list.length === 0) {
        const legacy = parseLegacyProgramaDoc(p);
        if (legacy?.url) {
          list.push({
            id: `legacy-${pid}`,
            programa_id: pid,
            titulo: legacy.nombre.replace(/\.[^/.]+$/, ''),
            tipo_documento: 'Resolución MEN',
            archivo_url: legacy.url,
            archivo_nombre: legacy.nombre,
            tamano_bytes: null,
            created_at: p.created_at || null,
            is_legacy: true,
          });
        }
      }
      return {
        ...p,
        documentos: list,
      };
    });

    return new Response(JSON.stringify({ success: true, programas: enriched }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
      },
    });
  } catch (err: any) {
    console.error('[PROGRAMAS GET] Error:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Error cargando programas.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

export const POST: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const auth = await requireAuth(cookies, 'crear');
    if (!auth.ok) return auth.res;

    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);
    const db = (supabaseAdmin || supabase) as any;

    const formData = await request.formData();
    const categoria = String(formData.get('categoria') || 'historial').trim();
    const nivel = String(formData.get('nivel') || 'Pregrado Universitario').trim();
    const nombre = String(formData.get('nombre') || '').trim();
    const snies = String(formData.get('codigo_snies') || '').trim();
    const facultad = String(formData.get('facultad') || '').trim();
    const resolucion = String(formData.get('resolucion_men') || '').trim();
    const fecha = String(formData.get('fecha_resolucion') || '').trim();
    const tipoDocumento = String(formData.get('tipo_documento') || 'Resolución MEN').trim() || 'Resolución MEN';

    if (!nombre) {
      return new Response(JSON.stringify({ error: 'El nombre del programa académico es obligatorio.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const rawEntries = [
      ...formData.getAll('archivos'),
      ...formData.getAll('archivo'),
    ].filter((f): f is File => f instanceof File && f.size > 0);

    for (const file of rawEntries) {
      const ext = getExt(file.name);
      if (!ALLOWED_EXTS.has(ext)) {
        return new Response(
          JSON.stringify({ error: `Formato no permitido en "${file.name}". Use PDF, DOC, DOCX, XLS, XLSX, PNG o JPG.` }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (file.size > MAX_FILE_BYTES) {
        return new Response(
          JSON.stringify({ error: `El archivo "${file.name}" supera el límite permitido de 25 MB.` }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    const newId = `prog-${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();

    const uploadedDocs: any[] = [];
    for (let i = 0; i < rawEntries.length; i++) {
      const file = rawEntries[i]!;
      const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `${newId}/${Date.now()}_${i}_${cleanName}`;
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
          JSON.stringify({ error: `Error subiendo "${file.name}" a Storage: ${uploadErr.message}` }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const { data: pubData } = db.storage.from('programas').getPublicUrl(storagePath);
      uploadedDocs.push({
        programa_id: newId,
        titulo: file.name.replace(/\.[^/.]+$/, '') || file.name,
        tipo_documento: tipoDocumento,
        archivo_url: pubData?.publicUrl || '',
        archivo_nombre: file.name,
        tamano_bytes: file.size,
        subido_por: actor.name,
        created_at: nowIso,
      });
    }

    const primaryDoc = uploadedDocs[0] || null;
    const progPayload = {
      id: newId,
      categoria,
      nivel,
      nombre,
      codigo_snies: snies || null,
      facultad: facultad || null,
      resolucion_men: resolucion || null,
      fecha_resolucion: fecha || null,
      vigencia_anos: 7,
      estado: 'Activo',
      archivo_url: primaryDoc?.archivo_url || null,
      archivo_nombre: primaryDoc?.archivo_nombre || null,
      radicado_saces: primaryDoc
        ? `DOC:${JSON.stringify({ url: primaryDoc.archivo_url, nombre: primaryDoc.archivo_nombre })}`
        : null,
      created_at: nowIso,
    };

    const { data: insertedProg, error: insertProgErr } = await db
      .from('programas_academicos')
      .insert([progPayload])
      .select('*')
      .single();

    if (insertProgErr) {
      return new Response(JSON.stringify({ error: insertProgErr.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    let insertedDocs: any[] = [];
    if (uploadedDocs.length > 0) {
      const { data: docsData, error: docsErr } = await db
        .from('programas_documentos')
        .insert(uploadedDocs)
        .select('*');
      if (!docsErr && Array.isArray(docsData)) {
        insertedDocs = docsData;
      }
    }

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: 'Registro de Programa Académico / MEN',
      actionType: 'GESTION',
      entity: 'Gestión Académica',
      entityId: newId,
      after: {
        id: newId,
        nombre,
        categoria,
        documentos_adjuntos: insertedDocs.length,
      },
      details: `Se registró el programa académico "${nombre}" (${nivel}) en ${categoria}${insertedDocs.length ? ` con ${insertedDocs.length} documento(s) de soporte.` : '.'}`,
      severity: 'INFO',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return new Response(
      JSON.stringify({
        success: true,
        programa: { ...insertedProg, documentos: insertedDocs },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('[PROGRAMAS POST] Error:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Error creando programa.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

export const PUT: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const auth = await requireAuth(cookies, 'editar');
    if (!auth.ok) return auth.res;

    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);
    const db = (supabaseAdmin || supabase) as any;

    const formData = await request.formData();
    const id = String(formData.get('id') || '').trim();
    const categoria = String(formData.get('categoria') || 'historial').trim();
    const nivel = String(formData.get('nivel') || 'Pregrado Universitario').trim();
    const nombre = String(formData.get('nombre') || '').trim();
    const snies = String(formData.get('codigo_snies') || '').trim();
    const facultad = String(formData.get('facultad') || '').trim();
    const resolucion = String(formData.get('resolucion_men') || '').trim();
    const fecha = String(formData.get('fecha_resolucion') || '').trim();
    const tipoDocumento = String(formData.get('tipo_documento') || 'Resolución MEN').trim() || 'Resolución MEN';

    if (!id || !nombre) {
      return new Response(JSON.stringify({ error: 'ID y nombre del programa académico son obligatorios.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { data: prevProg } = await db
      .from('programas_academicos')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (!prevProg) {
      return new Response(JSON.stringify({ error: 'Programa académico no encontrado.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const rawEntries = [
      ...formData.getAll('archivos'),
      ...formData.getAll('archivo'),
    ].filter((f): f is File => f instanceof File && f.size > 0);

    for (const file of rawEntries) {
      const ext = getExt(file.name);
      if (!ALLOWED_EXTS.has(ext)) {
        return new Response(
          JSON.stringify({ error: `Formato no permitido en "${file.name}". Use PDF, DOC, DOCX, XLS, XLSX, PNG o JPG.` }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (file.size > MAX_FILE_BYTES) {
        return new Response(
          JSON.stringify({ error: `El archivo "${file.name}" supera el límite permitido de 25 MB.` }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    const nowIso = new Date().toISOString();
    const uploadedDocs: any[] = [];
    for (let i = 0; i < rawEntries.length; i++) {
      const file = rawEntries[i]!;
      const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `${id}/${Date.now()}_${i}_${cleanName}`;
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
          JSON.stringify({ error: `Error subiendo "${file.name}" a Storage: ${uploadErr.message}` }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const { data: pubData } = db.storage.from('programas').getPublicUrl(storagePath);
      uploadedDocs.push({
        programa_id: id,
        titulo: file.name.replace(/\.[^/.]+$/, '') || file.name,
        tipo_documento: tipoDocumento,
        archivo_url: pubData?.publicUrl || '',
        archivo_nombre: file.name,
        tamano_bytes: file.size,
        subido_por: actor.name,
        created_at: nowIso,
      });
    }

    if (uploadedDocs.length > 0) {
      await db.from('programas_documentos').insert(uploadedDocs);
    }

    const { data: allDocs } = await db
      .from('programas_documentos')
      .select('*')
      .eq('programa_id', id)
      .order('created_at', { ascending: false });

    const primaryDoc = Array.isArray(allDocs) && allDocs[0] ? allDocs[0] : null;
    const updatePayload: Record<string, any> = {
      categoria,
      nivel,
      nombre,
      codigo_snies: snies || null,
      facultad: facultad || null,
      resolucion_men: resolucion || null,
      fecha_resolucion: fecha || null,
    };

    if (primaryDoc) {
      updatePayload.archivo_url = primaryDoc.archivo_url;
      updatePayload.archivo_nombre = primaryDoc.archivo_nombre;
      updatePayload.radicado_saces = `DOC:${JSON.stringify({ url: primaryDoc.archivo_url, nombre: primaryDoc.archivo_nombre })}`;
    }

    const { data: updatedProg, error: updErr } = await db
      .from('programas_academicos')
      .update(updatePayload)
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
      action: `Actualización de Programa Académico — ${nombre}`,
      actionType: 'MODIFICACION',
      entity: 'Gestión Académica',
      entityId: id,
      before: { nombre: prevProg.nombre, categoria: prevProg.categoria, codigo_snies: prevProg.codigo_snies },
      after: { nombre, categoria, codigo_snies: snies || null, nuevos_soportes: uploadedDocs.length },
      details: `Se actualizó el programa académico "${nombre}" (${nivel}).`,
      severity: 'INFO',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return new Response(
      JSON.stringify({
        success: true,
        programa: { ...updatedProg, documentos: Array.isArray(allDocs) ? allDocs : [] },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('[PROGRAMAS PUT] Error:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Error actualizando programa.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

export const PATCH = PUT;

export const DELETE: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const auth = await requireAuth(cookies, 'eliminar');
    if (!auth.ok) return auth.res;

    const body = await request.json().catch(() => ({}));
    const id = String(body?.id || '').trim();
    if (!id) {
      return new Response(JSON.stringify({ error: 'ID del programa obligatorio.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);
    const db = (supabaseAdmin || supabase) as any;

    const [{ data: prog }, { data: docs }] = await Promise.all([
      db.from('programas_academicos').select('*').eq('id', id).maybeSingle(),
      db.from('programas_documentos').select('archivo_url').eq('programa_id', id),
    ]);

    const urlsToClean = new Set<string>();
    if (prog?.archivo_url) urlsToClean.add(String(prog.archivo_url));
    const legacy = parseLegacyProgramaDoc(prog);
    if (legacy?.url) urlsToClean.add(legacy.url);
    if (Array.isArray(docs)) {
      docs.forEach((d: any) => {
        if (d?.archivo_url) urlsToClean.add(String(d.archivo_url));
      });
    }

    for (const url of urlsToClean) {
      const target = parseStorageTarget(url);
      if (target) {
        await db.storage.from(target.bucket).remove([target.path]).catch(() => {});
      }
    }

    const { error: delErr } = await db.from('programas_academicos').delete().eq('id', id);
    if (delErr) {
      return new Response(JSON.stringify({ error: delErr.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: `Eliminación de Programa Académico — ${prog?.nombre || id}`,
      actionType: 'ELIMINACION',
      entity: 'Gestión Académica',
      entityId: id,
      details: `Se eliminó el programa académico "${prog?.nombre || id}" y sus documentos asociados.`,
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
    console.error('[PROGRAMAS DELETE] Error:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Error eliminando programa.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
