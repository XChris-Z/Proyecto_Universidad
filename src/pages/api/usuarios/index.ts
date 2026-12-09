// src/pages/api/usuarios/index.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { SESSION_COOKIE_KEY } from '@lib/constants';
import { logSystemActivity } from '@lib/audit';
import { extractClientIp, resolveSessionActor } from '@lib/request-actor';
import { deleteInstitutionalUserServer, resolveUserRbacServer } from '@lib/rbac-server';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const DELETE: APIRoute = async ({ request, url, clientAddress, cookies }) => {
  const sessionId = cookies.get(SESSION_COOKIE_KEY)?.value;
  if (!sessionId) {
    return jsonResponse({ success: false, error: 'Sesión no autenticada.' }, 401);
  }

  const currentRbac = await resolveUserRbacServer(sessionId);
  if (!currentRbac.authenticated) {
    return jsonResponse({ success: false, error: 'Sesión inválida o cuenta inactiva.' }, 401);
  }

  let body: any = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const targetUserId = String(body.userId || body.id || url.searchParams.get('id') || '').trim();
  const targetEmail = String(body.userEmail || body.email || '').trim().toLowerCase();
  const targetName = String(body.userName || body.name || '').trim();

  const actor = await resolveSessionActor(cookies);
  const clientIp = extractClientIp(request, clientAddress);

  const result = await deleteInstitutionalUserServer({
    targetUserId,
    targetEmail,
    targetName,
    currentRbac,
    cookies,
    request,
    clientAddress,
    actor,
    clientIp,
    logSystemActivityFn: logSystemActivity,
  });

  return jsonResponse(result.body, result.status);
};
