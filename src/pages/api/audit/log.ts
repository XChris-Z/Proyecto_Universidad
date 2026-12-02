// src/pages/api/audit/log.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { logSystemActivity } from '@lib/audit';
import { requireApiPermission } from '@lib/rbac-server';

export const POST: APIRoute = async ({ request, clientAddress, cookies }) => {
  try {
    const guard = await requireApiPermission(cookies, []);
    if (!guard.ok) return guard.response;

    const body = await request.json().catch(() => ({}));
    if (!body?.action || !body?.entity) {
      return new Response(
        JSON.stringify({ success: false, error: 'Datos de auditoría incompletos.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const entry = await logSystemActivity({
      actor: {
        id: guard.rbac.userId,
        name: guard.rbac.fullName,
        role: guard.rbac.roleName,
      },
      action: String(body.action),
      actionType: body.actionType || 'GESTION',
      entity: String(body.entity),
      entityId: String(body.entityId || 'SGD'),
      details: String(body.details || ''),
      before: body.before,
      after: body.after,
      severity: body.severity || 'INFO',
      request,
      clientAddress,
      cookies,
    });

    return new Response(
      JSON.stringify({ success: true, entry }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, error: err?.message || 'Error registrando auditoría.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};

