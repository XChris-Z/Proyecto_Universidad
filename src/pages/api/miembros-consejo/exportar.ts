// src/pages/api/miembros-consejo/exportar.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { supabase, supabaseAdmin } from '@lib/supabase';
import { SESSION_COOKIE_KEY } from '@lib/constants';
import { resolveUserRbacServer } from '@lib/rbac-server';
import { tienePermiso } from '@lib/permisos';
import {
  buildXlsxWorkbookBuffer,
  type XlsxCell,
  type XlsxSheetSpec,
  type XlsxStyleId,
} from '@lib/xlsx-builder';

function getTodayBogotaYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function normalizeYmd(raw?: string | null): string {
  if (!raw) return '';
  const m = String(raw).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m?.[1] || '';
}

function diffDaysYmd(targetYmd: string, baseYmd: string): number {
  const targetMs = Date.parse(`${targetYmd}T00:00:00Z`);
  const baseMs = Date.parse(`${baseYmd}T00:00:00Z`);
  if (!Number.isFinite(targetMs) || !Number.isFinite(baseMs)) return 999;
  return Math.round((targetMs - baseMs) / 86_400_000);
}

function formatGeneratedAtBogota(): string {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());
}

function computeColWidths(rows: XlsxCell[][], minWidths: number[], maxWidth = 52): number[] {
  const colCount = minWidths.length;
  return Array.from({ length: colCount }, (_, colIdx) => {
    let w = minWidths[colIdx] || 14;
    // Omitir fila 0 (banner título) para no sobredimensionar la columna A
    for (let rIdx = 1; rIdx < rows.length; rIdx++) {
      const val = String(rows[rIdx]?.[colIdx]?.value ?? '');
      w = Math.max(w, Math.min(maxWidth, val.length + 4));
    }
    return w;
  });
}

interface MiembroExportRow {
  cuerpo: string;
  nombre: string;
  cargo: string;
  calidadParticipacion: string;
  correo: string;
  fechaInicio: string;
  fechaFin: string;
  diasRestantes: number | null;
  isActivo: boolean;
  estadoLabel: string;
  motivo: string;
}

function normalizeParticipacionExport(raw?: string | null): string {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'permanente') return 'Permanente';
  if (clean === 'suplente') return 'Suplente';
  return 'Principal';
}

export const GET: APIRoute = async ({ cookies }) => {
  try {
    const sessionUserId = cookies.get(SESSION_COOKIE_KEY)?.value;
    if (!sessionUserId) {
      return new Response(JSON.stringify({ error: 'Sesión no autenticada.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const rbac = await resolveUserRbacServer(sessionUserId);
    if (!rbac.authenticated) {
      return new Response(JSON.stringify({ error: 'Sesión inválida o expirada.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (!rbac.isAdmin && !tienePermiso(rbac, 'miembros_consejo', 'ver')) {
      return new Response(JSON.stringify({ error: 'No tiene permisos para exportar Miembros de Consejo.' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const db = (supabaseAdmin || supabase) as any;
    const { data: dbMiembros, error } = await db
      .from('miembros_consejo')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const todayYmd = getTodayBogotaYmd();
    const generatedAt = formatGeneratedAtBogota();
    const rawList: any[] = Array.isArray(dbMiembros) ? dbMiembros : [];

    const records: MiembroExportRow[] = rawList.map((m) => {
      const estadoRaw = String(m?.estado || 'activo').toLowerCase().trim();
      const fechaInicio = normalizeYmd(m?.fecha_inicio) || 'No definida';
      const fechaFin = normalizeYmd(m?.fecha_fin);
      const diasRestantes = fechaFin ? diffDaysYmd(fechaFin, todayYmd) : null;
      const motivo = String(m?.razon_cambio || '').trim();

      const isManuallyArchived = estadoRaw !== 'activo';
      const isExpired = diasRestantes !== null && diasRestantes < 0;
      const isActivo = !isManuallyArchived && !isExpired;

      let estadoLabel = 'Activo · Vigente';
      if (!isActivo) {
        if (isManuallyArchived) {
          if (motivo) estadoLabel = 'Reemplazado / Retirado';
          else if (estadoRaw === 'inactivo') estadoLabel = 'Inactivo';
          else estadoLabel = 'Archivado · Histórico';
        } else if (diasRestantes !== null) {
          const diasVencidos = Math.abs(diasRestantes);
          estadoLabel = `Periodo Vencido (${diasVencidos}d)`;
        }
      } else if (diasRestantes !== null && diasRestantes <= 30) {
        estadoLabel =
          diasRestantes === 0
            ? 'Próximo a Vencer (Hoy)'
            : `Próximo a Vencer (${diasRestantes}d)`;
      }

      return {
        cuerpo: String(m?.cuerpo_colegiado || 'Sin Cuerpo Asignado').trim(),
        nombre: String(m?.nombre_completo || 'Sin nombre').trim(),
        cargo: String(m?.cargo_calidad || 'Representante').trim(),
        calidadParticipacion: normalizeParticipacionExport(m?.calidad_participacion),
        correo: String(m?.correo || 'No registrado').trim(),
        fechaInicio,
        fechaFin: fechaFin || 'No definida',
        diasRestantes,
        isActivo,
        estadoLabel,
        motivo: motivo || (isExpired && !isManuallyArchived ? 'Periodo estatutario vencido' : '--'),
      };
    });

    // Hoja 1: Miembros por Cuerpo (Todos: Activos primero, luego Inactivos / Archivo, ordenados por cuerpo y nombre)
    const allSorted = [...records].sort((a, b) => {
      const byCuerpo = a.cuerpo.localeCompare(b.cuerpo, 'es', { sensitivity: 'base' });
      if (byCuerpo !== 0) return byCuerpo;
      if (a.isActivo !== b.isActivo) return a.isActivo ? -1 : 1;
      return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
    });

    const sheet1Rows: XlsxCell[][] = [
      [
        { value: 'MIEMBROS DE CUERPOS COLEGIADOS — LISTADO GENERAL POR CUERPO', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: `Corte: ${generatedAt}`, style: 1 },
      ],
      [
        { value: 'Cuerpo Colegiado', style: 2 },
        { value: 'Nombre Completo', style: 2 },
        { value: 'Cargo / Calidad de Representación', style: 2 },
        { value: 'Calidad de Participación', style: 2 },
        { value: 'Correo Institucional', style: 2 },
        { value: 'Fecha Inicio', style: 2 },
        { value: 'Fecha Fin / Caducidad', style: 2 },
        { value: 'Estado Actual', style: 2 },
        { value: 'Motivo de Cierre / Observación', style: 2 },
      ],
    ];

    if (allSorted.length === 0) {
      sheet1Rows.push([
        { value: '--', style: 5 },
        { value: 'Sin miembros registrados en la base de datos', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
      ]);
    } else {
      allSorted.forEach((r, idx) => {
        const st: XlsxStyleId = idx % 2 === 0 ? 4 : 5;
        sheet1Rows.push([
          { value: r.cuerpo, style: st },
          { value: r.nombre, style: st },
          { value: r.cargo, style: st },
          { value: r.calidadParticipacion, style: st },
          { value: r.correo, style: st },
          { value: r.fechaInicio, style: st },
          { value: r.fechaFin, style: st },
          { value: r.estadoLabel, style: r.isActivo ? 6 : st },
          { value: r.motivo, style: st },
        ]);
      });
    }

    const sheet1: XlsxSheetSpec = {
      name: 'Miembros por Cuerpo',
      colWidths: computeColWidths(sheet1Rows, [28, 28, 30, 24, 30, 14, 20, 24, 34]),
      rows: sheet1Rows,
    };

    // Hoja 2: Activos (vigentes ordenados por Cuerpo Colegiado y caducidad más próxima)
    const activosSorted = records
      .filter((r) => r.isActivo)
      .sort((a, b) => {
        const byCuerpo = a.cuerpo.localeCompare(b.cuerpo, 'es', { sensitivity: 'base' });
        if (byCuerpo !== 0) return byCuerpo;
        const da = a.diasRestantes ?? Number.MAX_SAFE_INTEGER;
        const db = b.diasRestantes ?? Number.MAX_SAFE_INTEGER;
        if (da !== db) return da - db;
        return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
      });

    const sheet2Rows: XlsxCell[][] = [
      [
        { value: 'MIEMBROS ACTIVOS VIGENTES DE CUERPOS COLEGIADOS', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: `Corte: ${generatedAt}`, style: 1 },
      ],
      [
        { value: 'Cuerpo Colegiado', style: 2 },
        { value: 'Nombre Completo', style: 2 },
        { value: 'Cargo / Calidad de Representación', style: 2 },
        { value: 'Calidad de Participación', style: 2 },
        { value: 'Correo Institucional', style: 2 },
        { value: 'Fecha Inicio', style: 2 },
        { value: 'Fecha Fin / Caducidad', style: 2 },
        { value: 'Días Restantes', style: 2 },
        { value: 'Estado Actual', style: 2 },
      ],
    ];

    if (activosSorted.length === 0) {
      sheet2Rows.push([
        { value: '--', style: 5 },
        { value: 'Sin miembros activos vigentes actualmente', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
      ]);
    } else {
      activosSorted.forEach((r, idx) => {
        const st: XlsxStyleId = idx % 2 === 0 ? 4 : 5;
        sheet2Rows.push([
          { value: r.cuerpo, style: st },
          { value: r.nombre, style: st },
          { value: r.cargo, style: st },
          { value: r.calidadParticipacion, style: st },
          { value: r.correo, style: st },
          { value: r.fechaInicio, style: st },
          { value: r.fechaFin, style: st },
          { value: r.diasRestantes !== null ? r.diasRestantes : 'Indefinido', style: 6 },
          { value: r.estadoLabel, style: 6 },
        ]);
      });
    }

    const sheet2: XlsxSheetSpec = {
      name: 'Activos',
      colWidths: computeColWidths(sheet2Rows, [28, 28, 30, 24, 30, 14, 20, 16, 24]),
      rows: sheet2Rows,
    };

    // Hoja 3: Inactivos y Archivo (ordenados por Cuerpo Colegiado y fecha de finalización descendente)
    const archivoSorted = records
      .filter((r) => !r.isActivo)
      .sort((a, b) => {
        const byCuerpo = a.cuerpo.localeCompare(b.cuerpo, 'es', { sensitivity: 'base' });
        if (byCuerpo !== 0) return byCuerpo;
        const fa = a.fechaFin === 'No definida' ? '' : a.fechaFin;
        const fb = b.fechaFin === 'No definida' ? '' : b.fechaFin;
        if (fa !== fb) return fb.localeCompare(fa);
        return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
      });

    const sheet3Rows: XlsxCell[][] = [
      [
        { value: 'MIEMBROS INACTIVOS, VENCIDOS Y ARCHIVO HISTÓRICO', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: '', style: 1 },
        { value: `Corte: ${generatedAt}`, style: 1 },
      ],
      [
        { value: 'Cuerpo Colegiado', style: 2 },
        { value: 'Nombre Completo', style: 2 },
        { value: 'Cargo / Calidad de Representación', style: 2 },
        { value: 'Calidad de Participación', style: 2 },
        { value: 'Correo Institucional', style: 2 },
        { value: 'Fecha Inicio', style: 2 },
        { value: 'Fecha Fin / Caducidad', style: 2 },
        { value: 'Estado Actual', style: 2 },
        { value: 'Motivo de Finalización / Observación', style: 2 },
      ],
    ];

    if (archivoSorted.length === 0) {
      sheet3Rows.push([
        { value: '--', style: 5 },
        { value: 'Sin registros inactivos o históricos', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
        { value: '--', style: 5 },
      ]);
    } else {
      archivoSorted.forEach((r, idx) => {
        const st: XlsxStyleId = idx % 2 === 0 ? 4 : 5;
        sheet3Rows.push([
          { value: r.cuerpo, style: st },
          { value: r.nombre, style: st },
          { value: r.cargo, style: st },
          { value: r.calidadParticipacion, style: st },
          { value: r.correo, style: st },
          { value: r.fechaInicio, style: st },
          { value: r.fechaFin, style: st },
          { value: r.estadoLabel, style: st },
          { value: r.motivo, style: st },
        ]);
      });
    }

    const sheet3: XlsxSheetSpec = {
      name: 'Inactivos y Archivo',
      colWidths: computeColWidths(sheet3Rows, [28, 28, 30, 24, 30, 14, 20, 24, 36]),
      rows: sheet3Rows,
    };

    const buffer = buildXlsxWorkbookBuffer([sheet1, sheet2, sheet3]);
    const filename = `Miembros_Consejo_Unitropico_${todayYmd}.xlsx`;

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        Pragma: 'no-cache',
        Expires: '0',
      },
    });
  } catch (err: any) {
    console.error('Error exportando Miembros de Consejo Excel:', err);
    return new Response(
      JSON.stringify({ success: false, error: err?.message || 'Error interno generando archivo Excel.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};
