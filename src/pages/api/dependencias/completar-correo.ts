// src/pages/api/dependencias/completar-correo.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { supabase, supabaseAdmin } from '@lib/supabase';
import { requireApiPermission } from '@lib/rbac-server';
import { logSystemActivity } from '@lib/audit';
import { extractClientIp, resolveSessionActor } from '@lib/request-actor';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const POST: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const guard = await requireApiPermission(
      cookies,
      [
        { module: 'dependencias', action: 'completar_correo' },
        { module: 'dependencias', action: 'editar' },
        { module: 'subir_peticion', action: 'crear' },
        { module: 'subir_peticion', action: 'ver' },
      ],
      'No cuenta con permisos para asignar correos en el catálogo de dependencias.'
    );
    if (!guard.ok) return guard.response;

    const body = await request.json().catch(() => ({}));
    const depId = Number(body?.id);
    const correoNormalizado = String(body?.correo || '').trim().toLowerCase();

    if (!Number.isInteger(depId) || depId <= 0) {
      return jsonResponse({ error: 'El identificador de la dependencia es inválido.' }, 400);
    }

    if (!correoNormalizado || !EMAIL_REGEX.test(correoNormalizado)) {
      return jsonResponse({ error: 'Ingresa un correo electrónico institucional válido.' }, 400);
    }

    if (!supabaseAdmin) {
      return jsonResponse({ error: 'Cliente administrativo de Supabase no configurado.' }, 500);
    }

    const db = (supabaseAdmin || supabase) as any;

    const { data: existing, error: fetchErr } = await db
      .from('dependencias')
      .select('id, macro_unidad, subgrupo, nombre, correo, correo_bloqueado, activo, orden')
      .eq('id', depId)
      .maybeSingle();

    if (fetchErr) {
      return jsonResponse({ error: fetchErr.message }, 500);
    }

    if (!existing) {
      return jsonResponse({ error: 'Dependencia no encontrada.' }, 404);
    }

    if (
      existing.correo_bloqueado === true ||
      Boolean(existing.correo && String(existing.correo).trim())
    ) {
      return jsonResponse(
        { error: 'El correo de esta dependencia ya fue registrado y está bloqueado permanentemente.' },
        409
      );
    }

    const { data: updated, error: updErr } = await db
      .from('dependencias')
      .update({
        correo: correoNormalizado,
        correo_bloqueado: true,
      })
      .eq('id', depId)
      .is('correo', null)
      .eq('correo_bloqueado', false)
      .select('id, macro_unidad, subgrupo, nombre, correo, correo_bloqueado, activo, orden')
      .maybeSingle();

    if (updErr) {
      return jsonResponse({ error: updErr.message }, 500);
    }

    if (!updated) {
      return jsonResponse(
        { error: 'El correo de esta dependencia ya fue registrado y está bloqueado permanentemente.' },
        409
      );
    }

    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: 'Asignación Única de Correo a Dependencia',
      actionType: 'MODIFICACION',
      entity: 'Dependencias Institucionales',
      entityId: String(updated.id),
      before: {
        nombre: existing.nombre,
        correo: null,
        correo_bloqueado: false,
      },
      after: {
        nombre: updated.nombre,
        correo: updated.correo,
        correo_bloqueado: true,
      },
      details: `Se asignó de forma permanente el correo "${updated.correo}" a la dependencia "${updated.nombre}" (${updated.macro_unidad}${updated.subgrupo ? ` / ${updated.subgrupo}` : ''}).`,
      severity: 'INFO',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return jsonResponse({
      success: true,
      dependencia: {
        id: updated.id,
        macro_unidad: updated.macro_unidad,
        subgrupo: updated.subgrupo ?? null,
        nombre: updated.nombre,
        correo: updated.correo,
        correo_bloqueado: Boolean(updated.correo_bloqueado),
        tiene_correo: Boolean(updated.correo && String(updated.correo).trim()),
      },
    });
  } catch (err: any) {
    console.error('[DEPENDENCIAS COMPLETAR-CORREO POST] Error:', err);
    return jsonResponse({ error: err?.message || 'Error asignando correo a la dependencia.' }, 500);
  }
};
