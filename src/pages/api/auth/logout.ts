// src/pages/api/auth/logout.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { SESSION_COOKIE_KEY } from '@lib/constants';

const COOKIES_TO_CLEAR = [
  SESSION_COOKIE_KEY,
  'sb-access-token',
  'sb-refresh-token',
  'sgd_session_user',
  'sgd_session_email',
  'unitropico_active_user_email',
];

function clearAllAuthCookies(cookies: any) {
  for (const name of COOKIES_TO_CLEAR) {
    try {
      cookies.delete(name, { path: '/' });
    } catch {}
  }
}

export const POST: APIRoute = async ({ cookies }) => {
  clearAllAuthCookies(cookies);
  return new Response(JSON.stringify({ success: true }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
};

export const GET: APIRoute = async ({ cookies, redirect }) => {
  clearAllAuthCookies(cookies);
  return redirect('/login');
};
