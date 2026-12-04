// src/pages/api/cuerpos-colegiados/eliminar-lote.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { handleDeleteColegiados } from './index';

export const POST: APIRoute = async (ctx) => handleDeleteColegiados(ctx);
