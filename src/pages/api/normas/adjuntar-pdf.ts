// src/pages/api/normas/adjuntar-pdf.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { Buffer } from 'node:buffer';
import { supabase, supabaseAdmin } from '@lib/supabase';
import { requireApiPermission } from '@lib/rbac-server';
import { logSystemActivity } from '@lib/audit';
import { extractClientIp, resolveSessionActor } from '@lib/request-actor';

const ALLOWED_EXTS = new Set(['pdf', 'docx', 'doc', 'png', 'jpg', 'jpeg']);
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
    path: decodeURIComponent((match[2].split('?')[0] || '')),
  };
}

export const POST: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const guard = await requireApiPermission(
      cookies,
      [
        { module: 'cuerpos_colegiados', action: 'editar' },
        { module: 'cuerpos_colegiados', action: 'crear' },
      ],
      'No cuenta con permisos para adjuntar soportes documentales en Cuerpos Colegiados.'
    );
    if (!guard.ok) return guard.response;

    const formData = await request.formData();
    const id = String(formData.get('id') || '').trim();
    const rawFile = formData.get('archivo');

    if (!id) {
      return new Response(
        JSON.stringify({ success: false, error: 'Identificador de acto obligatorio.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (!(rawFile instanceof File) || rawFile.size === 0) {
      return new Response(
        JSON.stringify({ success: false, error: 'Debe seleccionar un archivo PDF o DOCX válido.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const ext = getExt(rawFile.name);
    if (!ALLOWED_EXTS.has(ext)) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Formato no permitido ("${rawFile.name}"). Use PDF, DOC, DOCX, PNG o JPG.`,
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (rawFile.size > MAX_FILE_BYTES) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `El archivo "${rawFile.name}" supera el límite de 25 MB.`,
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const db = (supabaseAdmin || supabase) as any;

    const { data: existing, error: fetchErr } = await db
      .from('colegiados_normas')
      .select('id, tipo, numero, organo, anio, year, archivo_url, archivo_nombre')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return new Response(
        JSON.stringify({ success: false, error: 'No se encontró el acto normativo especificado.' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const anioFolder = existing.anio || existing.year || new Date().getFullYear();
    const cleanName = rawFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `colegiados/${anioFolder}/${Date.now()}_${cleanName}`;
    const rawBuf = await rawFile.arrayBuffer();

    const { error: uploadErr } = await db.storage
      .from('peticiones')
      .upload(storagePath, Buffer.from(rawBuf.slice(0)), {
        contentType: rawFile.type || 'application/pdf',
        upsert: true,
      });

    if (uploadErr) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Error subiendo documento soporte: ${uploadErr.message}`,
        }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const { data: publicData } = db.storage.from('peticiones').getPublicUrl(storagePath);
    const archivoUrl = publicData?.publicUrl || '';

    const { data: updated, error: updateErr } = await db
      .from('colegiados_normas')
      .update({
        archivo_url: archivoUrl,
        archivo_nombre: rawFile.name,
      })
      .eq('id', id)
      .select('*')
      .single();

    if (updateErr) {
      return new Response(
        JSON.stringify({ success: false, error: updateErr.message }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: 'Carga Posterior de Soporte PDF · Cuerpos Colegiados',
      actionType: 'SUBIDA_ARCHIVO',
      entity: 'Cuerpos Colegiados',
      entityId: `${existing.tipo || ''} ${existing.numero || id}`.trim(),
      before: {
        archivo_url: existing.archivo_url || null,
        archivo_nombre: existing.archivo_nombre || null,
      },
      after: {
        id,
        archivo_url: archivoUrl,
        archivo_nombre: rawFile.name,
      },
      details: `Se adjuntó el soporte "${rawFile.name}" al acto ${existing.tipo || ''} ${existing.numero || ''} (${existing.organo || 'Cuerpos Colegiados'}).`,
      severity: 'INFO',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return new Response(
      JSON.stringify({
        success: true,
        norma: updated,
        archivo_url: archivoUrl,
        archivo_nombre: rawFile.name,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('[NORMAS ADJUNTAR-PDF ERROR]', err);
    return new Response(
      JSON.stringify({
        success: false,
        error: err?.message || 'Error interno adjuntando documento soporte.',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};

export const DELETE: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const guard = await requireApiPermission(
      cookies,
      { module: 'cuerpos_colegiados', action: 'editar' },
      'No cuenta con permisos para eliminar soportes documentales en Cuerpos Colegiados.'
    );
    if (!guard.ok) return guard.response;

    const body = await request.json().catch(() => ({}));
    const id = String(body?.id || '').trim();
    if (!id) {
      return new Response(
        JSON.stringify({ success: false, error: 'Identificador de acto obligatorio.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const db = (supabaseAdmin || supabase) as any;
    const { data: existing, error: fetchErr } = await db
      .from('colegiados_normas')
      .select('id, tipo, numero, organo, archivo_url, archivo_nombre')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return new Response(
        JSON.stringify({ success: false, error: 'No se encontró el acto normativo especificado.' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (existing.archivo_url) {
      const target = parseStorageTarget(existing.archivo_url);
      if (target) {
        await db.storage.from(target.bucket).remove([target.path]).catch(() => {});
      }
    }

    const { data: updated, error: updateErr } = await db
      .from('colegiados_normas')
      .update({
        archivo_url: null,
        archivo_nombre: null,
      })
      .eq('id', id)
      .select('*')
      .single();

    if (updateErr) {
      return new Response(
        JSON.stringify({ success: false, error: updateErr.message }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: 'Eliminación de Soporte PDF · Cuerpos Colegiados',
      actionType: 'ELIMINACION',
      entity: 'Cuerpos Colegiados',
      entityId: `${existing.tipo || ''} ${existing.numero || id}`.trim(),
      before: {
        archivo_url: existing.archivo_url || null,
        archivo_nombre: existing.archivo_nombre || null,
      },
      after: {
        id,
        archivo_url: null,
        archivo_nombre: null,
      },
      details: `Se eliminó el documento soporte "${existing.archivo_nombre || 'PDF'}" del acto ${existing.tipo || ''} ${existing.numero || ''} (${existing.organo || 'Cuerpos Colegiados'}).`,
      severity: 'WARN',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return new Response(
      JSON.stringify({
        success: true,
        norma: updated,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('[NORMAS ELIMINAR-PDF ERROR]', err);
    return new Response(
      JSON.stringify({
        success: false,
        error: err?.message || 'Error interno eliminando documento soporte.',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};
