// src/pages/api/dependencias/index.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { supabase, supabaseAdmin } from '@lib/supabase';
import { requireApiPermission } from '@lib/rbac-server';

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const GET: APIRoute = async ({ cookies }) => {
  try {
    const guard = await requireApiPermission(
      cookies,
      [
        { module: 'dependencias', action: 'ver' },
        { module: 'subir_peticion', action: 'ver' },
        { module: 'peticiones', action: 'ver' },
        { module: 'archivos', action: 'ver' },
      ],
      'No cuenta con permisos para consultar el catálogo de dependencias.'
    );
    if (!guard.ok) return guard.response;

    const db = (supabaseAdmin || supabase) as any;
    const { data, error } = await db
      .from('dependencias')
      .select('id, macro_unidad, subgrupo, nombre, correo, correo_bloqueado, activo, orden')
      .eq('activo', true)
      .order('orden', { ascending: true })
      .order('id', { ascending: true });

    if (error) {
      return jsonResponse({ error: error.message }, 500);
    }

    const dependencias = (Array.isArray(data) ? data : []).map((row: any) => ({
      id: row.id,
      macro_unidad: row.macro_unidad,
      subgrupo: row.subgrupo ?? null,
      nombre: row.nombre,
      correo: row.correo ?? null,
      correo_bloqueado: Boolean(row.correo_bloqueado),
      tiene_correo: Boolean(row.correo && String(row.correo).trim()),
    }));

    return jsonResponse({ success: true, dependencias });
  } catch (err: any) {
    console.error('[DEPENDENCIAS GET] Error:', err);
    return jsonResponse({ error: err?.message || 'Error consultando dependencias.' }, 500);
  }
};
