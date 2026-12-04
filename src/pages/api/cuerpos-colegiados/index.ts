// src/pages/api/cuerpos-colegiados/index.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { supabase, supabaseAdmin } from '@lib/supabase';
import { requireApiPermission } from '@lib/rbac-server';
import { logSystemActivity } from '@lib/audit';
import { extractClientIp, resolveSessionActor } from '@lib/request-actor';

function parseStorageTarget(archivoUrl?: string | null): { bucket: string; path: string } | null {
  if (!archivoUrl) return null;
  const match = String(archivoUrl).match(/\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/);
  if (!match || !match[1] || !match[2]) return null;
  return {
    bucket: decodeURIComponent(match[1]),
    path: decodeURIComponent(match[2].split('?')[0] || ''),
  };
}

export async function handleDeleteColegiados({
  request,
  cookies,
  clientAddress,
}: {
  request: Request;
  cookies: any;
  clientAddress?: string;
}): Promise<Response> {
  try {
    const guard = await requireApiPermission(
      cookies,
      { module: 'cuerpos_colegiados', action: 'eliminar' },
      'No cuenta con permisos para eliminar actos de Cuerpos Colegiados.'
    );
    if (!guard.ok) return guard.response;

    const body = await request.json().catch(() => ({}));
    const rawIds: unknown[] = [];
    if (typeof body?.id === 'string' && body.id.trim()) {
      rawIds.push(body.id.trim());
    }
    if (Array.isArray(body?.ids)) {
      rawIds.push(...body.ids);
    }

    const ids = Array.from(
      new Set(rawIds.map((v) => String(v ?? '').trim()).filter(Boolean))
    );

    if (ids.length === 0) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Debe especificar al menos un identificador de acto para eliminar.',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (ids.length > 2000) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'El lote supera el máximo de 2.000 actos por operación.',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const db = (supabaseAdmin || supabase) as any;

    // 1. Consultar registros existentes antes de eliminar (archivos en Storage + auditoría)
    const existingRows: any[] = [];
    const fetchChunkSize = 150;
    for (let i = 0; i < ids.length; i += fetchChunkSize) {
      const chunk = ids.slice(i, i + fetchChunkSize);
      const { data, error } = await db
        .from('colegiados_normas')
        .select('id, tipo, tipo_acto, numero, numero_acto, organo, cuerpo_colegiado, archivo_url, archivo_nombre')
        .in('id', chunk);

      if (error) {
        return new Response(
          JSON.stringify({ success: false, error: error.message }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (Array.isArray(data)) {
        existingRows.push(...data);
      }
    }

    if (existingRows.length === 0) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'No se encontraron los actos seleccionados para eliminar.',
        }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 2. Limpiar archivos en Supabase Storage sin bloquear el DELETE en BD si alguno ya no existe
    const filesByBucket = new Map<string, string[]>();
    for (const row of existingRows) {
      const parsed = parseStorageTarget(row?.archivo_url);
      if (parsed?.bucket && parsed?.path) {
        const list = filesByBucket.get(parsed.bucket) || [];
        list.push(parsed.path);
        filesByBucket.set(parsed.bucket, list);
      }
    }

    for (const [bucket, paths] of filesByBucket.entries()) {
      for (let i = 0; i < paths.length; i += 100) {
        const chunk = paths.slice(i, i + 100);
        await db.storage.from(bucket).remove(chunk).catch(() => {});
      }
    }

    // 3. Eliminar registros en Supabase en lotes seguros
    const existingIds = existingRows.map((r) => String(r.id));
    for (let i = 0; i < existingIds.length; i += fetchChunkSize) {
      const chunk = existingIds.slice(i, i + fetchChunkSize);
      const { error: delErr } = await db
        .from('colegiados_normas')
        .delete()
        .in('id', chunk);

      if (delErr) {
        return new Response(
          JSON.stringify({
            success: false,
            error: `Error eliminando registros en BD: ${delErr.message}`,
          }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    // 4. Registrar evento en Auditoría con el usuario autenticado real
    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);
    const consecutivos = existingRows.map((r) => {
      const num = String(r?.numero_acto || r?.numero || '').trim();
      const tipo = String(r?.tipo_acto || r?.tipo || '').trim();
      if (num) return num;
      return tipo ? `${tipo} (${r.id})` : String(r.id);
    });
    const sampleList = consecutivos.slice(0, 12);
    const sampleText =
      consecutivos.length > sampleList.length
        ? `${sampleList.join(', ')} y ${consecutivos.length - sampleList.length} más`
        : sampleList.join(', ');

    await logSystemActivity({
      actor,
      ip: clientIp,
      action:
        existingRows.length === 1
          ? 'Eliminación de Acto / Norma Colegiada'
          : 'Eliminación Masiva de Actos · Cuerpos Colegiados',
      actionType: 'ELIMINACION',
      entity: 'Cuerpos Colegiados',
      entityId: existingRows.length === 1 ? (consecutivos[0] || existingIds[0]!) : `Lote-${existingRows.length}`,
      before: {
        deletedCount: existingRows.length,
        consecutivos: sampleList,
        storageFilesAttempted: Array.from(filesByBucket.values()).reduce((sum, a) => sum + a.length, 0),
      },
      details:
        existingRows.length === 1
          ? `Se eliminó el acto "${consecutivos[0] || existingIds[0]}" (${existingRows[0]?.organo || existingRows[0]?.cuerpo_colegiado || 'Cuerpos Colegiados'}).`
          : `Eliminación en lote de ${existingRows.length} actos en Cuerpos Colegiados. Consecutivos: ${sampleText}.`,
      severity: 'CRITICAL',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return new Response(
      JSON.stringify({
        success: true,
        deletedCount: existingRows.length,
        deletedIds: existingIds,
        sample: sampleList,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('[CUERPOS COLEGIADOS DELETE ERROR]', err);
    return new Response(
      JSON.stringify({
        success: false,
        error: err?.message || 'Error interno eliminando actos de Cuerpos Colegiados.',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

export const DELETE: APIRoute = async (ctx) => handleDeleteColegiados(ctx);
