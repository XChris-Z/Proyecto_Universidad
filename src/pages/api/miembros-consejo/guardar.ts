// src/pages/api/miembros-consejo/guardar.ts
import type { APIRoute } from 'astro';
import { supabase, supabaseAdmin } from '@lib/supabase';
import { logSystemActivity } from '@lib/audit';
import { resolveSessionActor } from '@lib/request-actor';
import { requireApiPermission } from '@lib/rbac-server';

const ALLOWED_PARTICIPACION = ['Permanente', 'Principal', 'Suplente'] as const;

function normalizeCalidadParticipacion(raw: unknown): 'Permanente' | 'Principal' | 'Suplente' | null {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 'Principal';
  const clean = String(raw).trim().toLowerCase();
  if (clean === 'permanente') return 'Permanente';
  if (clean === 'principal') return 'Principal';
  if (clean === 'suplente') return 'Suplente';
  return null;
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
    const body = await request.json();
    const guard = await requireApiPermission(
      cookies,
      { module: 'miembros_consejo', action: body?.id ? 'editar' : 'crear' },
      'No cuenta con permisos para guardar registros en Miembros de Consejo.'
    );
    if (!guard.ok) return guard.response;

    const db = (supabaseAdmin || supabase) as any;
    const nowIso = new Date().toISOString();

    // Operaciones rápidas de adjunto / eliminación de actas PDF sobre un miembro existente
    if (
      body?.id &&
      (body?.remove_acta_inicio === true || body?.remove_acta_cambio === true || body?.quick_attach === true)
    ) {
      const targetId = String(body.id).trim();
      const { data: prevMember, error: prevErr } = await db
        .from('miembros_consejo')
        .select('*')
        .eq('id', targetId)
        .maybeSingle();

      if (prevErr || !prevMember) {
        return new Response(JSON.stringify({ error: 'Miembro de consejo no encontrado.' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const patchFields: Record<string, any> = { updated_at: nowIso };
      let auditAction = 'Actualización de Soporte PDF · Miembros de Consejo';
      let auditType: 'ELIMINACION' | 'SUBIDA_ARCHIVO' = 'SUBIDA_ARCHIVO';
      let auditDetails = '';

      if (body.remove_acta_inicio === true) {
        const target = parseStorageTarget(prevMember.acta_inicio_url);
        if (target) {
          await db.storage.from(target.bucket).remove([target.path]).catch(() => {});
        }
        patchFields.acta_inicio_url = null;
        patchFields.acta_inicio_nombre = null;
        auditAction = `Eliminación de Acta PDF — ${prevMember.nombre_completo}`;
        auditType = 'ELIMINACION';
        auditDetails = `Se eliminó el acta de designación/inicio (${prevMember.acta_inicio_nombre || 'PDF'}) de ${prevMember.nombre_completo}.`;
      } else if (body.remove_acta_cambio === true) {
        const target = parseStorageTarget(prevMember.acta_cambio_url);
        if (target) {
          await db.storage.from(target.bucket).remove([target.path]).catch(() => {});
        }
        patchFields.acta_cambio_url = null;
        patchFields.acta_cambio_nombre = null;
        auditAction = `Eliminación de Acta de Cierre PDF — ${prevMember.nombre_completo}`;
        auditType = 'ELIMINACION';
        auditDetails = `Se eliminó el acta de cambio/cierre (${prevMember.acta_cambio_nombre || 'PDF'}) de ${prevMember.nombre_completo}.`;
      } else if (body.quick_attach === true) {
        if (!body.acta_inicio_url) {
          return new Response(JSON.stringify({ error: 'Falta la URL del acta adjunta.' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        patchFields.acta_inicio_url = String(body.acta_inicio_url);
        patchFields.acta_inicio_nombre = body.acta_inicio_nombre ? String(body.acta_inicio_nombre) : 'Acta_Designacion.pdf';
        auditAction = `Adjunto de Acta PDF — ${prevMember.nombre_completo}`;
        auditType = 'SUBIDA_ARCHIVO';
        auditDetails = `Se adjuntó el acta "${patchFields.acta_inicio_nombre}" a ${prevMember.nombre_completo}.`;
      }

      const { data: updatedMember, error: updErr } = await db
        .from('miembros_consejo')
        .update(patchFields)
        .eq('id', targetId)
        .select('*')
        .single();

      if (updErr) {
        return new Response(JSON.stringify({ error: updErr.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const actor = await resolveSessionActor(cookies, null);
      await logSystemActivity({
        actor,
        action: auditAction,
        actionType: auditType,
        entity: 'Cuerpos Colegiados',
        entityId: targetId,
        details: auditDetails,
        severity: auditType === 'ELIMINACION' ? 'WARN' : 'INFO',
        request,
        clientAddress,
        cookies,
      }).catch(() => {});

      return new Response(JSON.stringify({ success: true, data: updatedMember }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const {
      id,
      cuerpo_colegiado,
      nombre_completo,
      cargo_calidad,
      calidad_participacion,
      correo,
      fecha_inicio,
      fecha_fin,
      estado,
      foto_url,
      acta_inicio_url,
      acta_inicio_nombre,
      acta_cambio_url,
      acta_cambio_nombre,
      razon_cambio,
    } = body;

    if (!nombre_completo || !cuerpo_colegiado || !cargo_calidad || !fecha_inicio || !fecha_fin) {
      return new Response(JSON.stringify({ error: 'Faltan campos obligatorios para el registro del miembro.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (fecha_fin < fecha_inicio) {
      return new Response(JSON.stringify({ error: 'La fecha de fin no puede ser anterior a la fecha de inicio.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const normalizedParticipacion = normalizeCalidadParticipacion(calidad_participacion);
    if (!normalizedParticipacion) {
      return new Response(
        JSON.stringify({
          error: 'Calidad de participación inválida. Debe ser Permanente, Principal o Suplente.',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const { data: pubGuard } = { data: null };
    void pubGuard;
    // Normalizar estado
    let finalEstado = (estado || 'activo').toLowerCase();
    if (!['activo', 'archivado', 'inactivo'].includes(finalEstado)) {
      finalEstado = 'activo';
    }

    const payload: Record<string, any> = {
      cuerpo_colegiado: cuerpo_colegiado.trim(),
      nombre_completo: nombre_completo.trim(),
      cargo_calidad: cargo_calidad.trim(),
      calidad_participacion: normalizedParticipacion,
      correo: correo ? correo.trim() : null,
      fecha_inicio,
      fecha_fin,
      estado: finalEstado,
      updated_at: nowIso,
    };

    if (foto_url !== undefined) payload.foto_url = foto_url;
    if (acta_inicio_url !== undefined) payload.acta_inicio_url = acta_inicio_url;
    if (acta_inicio_nombre !== undefined) payload.acta_inicio_nombre = acta_inicio_nombre;
    if (acta_cambio_url !== undefined) payload.acta_cambio_url = acta_cambio_url;
    if (acta_cambio_nombre !== undefined) payload.acta_cambio_nombre = acta_cambio_nombre;
    if (razon_cambio !== undefined) payload.razon_cambio = razon_cambio ? razon_cambio.trim() : null;

    let resultData: any = null;
    let actionType: 'GESTION' | 'MODIFICACION' = 'GESTION';

    if (id) {
      actionType = 'MODIFICACION';
      const { data, error } = await db
        .from('miembros_consejo')
        .update(payload)
        .eq('id', id)
        .select()
        .single();

      if (error) {
        return new Response(JSON.stringify({ error: error.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      resultData = data;
    } else {
      payload.created_at = nowIso;
      const { data, error } = await db
        .from('miembros_consejo')
        .insert([payload])
        .select()
        .single();

      if (error) {
        return new Response(JSON.stringify({ error: error.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      resultData = data;
    }

    const actor = await resolveSessionActor(cookies, null);
    await logSystemActivity({
      actor,
      action: actionType === 'GESTION' ? 'Registro de Miembro de Consejo' : 'Actualización de Miembro de Consejo',
      actionType,
      entity: 'Cuerpos Colegiados',
      entityId: resultData?.id || id || 'miembro',
      details: `${actionType === 'GESTION' ? 'Se registró' : 'Se actualizó'} el miembro: ${payload.nombre_completo} (${payload.cuerpo_colegiado} - ${payload.cargo_calidad} [${payload.calidad_participacion}]). Periodo: ${payload.fecha_inicio} a ${payload.fecha_fin}. Estado: ${payload.estado}.`,
      severity: 'INFO',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return new Response(JSON.stringify({ success: true, data: resultData }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err?.message || 'Error guardando miembro de consejo.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

export const PATCH: APIRoute = POST;
