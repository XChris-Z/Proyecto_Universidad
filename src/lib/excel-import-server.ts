// src/lib/excel-import-server.ts
// Helper compartido de servidor para importación masiva desde Excel/CSV con RBAC, supabaseAdmin y auditoría

import type { APIRoute } from 'astro';
import { supabase, supabaseAdmin } from '@lib/supabase';
import { requireApiPermission } from '@lib/rbac-server';
import { logSystemActivity } from '@lib/audit';
import { extractClientIp, resolveSessionActor } from '@lib/request-actor';
import {
  normalizeAndValidateImportRow,
  type ImportModuleKey,
} from '@lib/excel-import-mappers';

interface ImportEndpointConfig {
  moduleKey: ImportModuleKey;
  rbacModule: string;
  tableName: 'colegiados_normas' | 'convenios' | 'programas_academicos';
  idPrefix: string;
  auditEntity: string;
  auditAction: string;
  forbiddenMessage: string;
}

export function createExcelImportHandler(cfg: ImportEndpointConfig): APIRoute {
  return async ({ request, cookies, clientAddress }) => {
    try {
      const guard = await requireApiPermission(
        cookies,
        { module: cfg.rbacModule, action: 'crear' },
        cfg.forbiddenMessage
      );
      if (!guard.ok) return guard.response;

      const body = await request.json().catch(() => ({}));
      const rawRows = Array.isArray(body?.rows) ? body.rows : [];
      const fileName = String(body?.fileName || 'archivo_excel.xlsx').trim().slice(0, 200);

      if (rawRows.length === 0) {
        return new Response(
          JSON.stringify({
            success: false,
            error: 'No se recibieron filas válidas para importar.',
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (rawRows.length > 2000) {
        return new Response(
          JSON.stringify({
            success: false,
            error: 'El lote supera el límite máximo de 2.000 registros por importación.',
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const nowIso = new Date().toISOString();
      const batchStamp = Date.now().toString(36);
      const validPayloads: Record<string, any>[] = [];
      const rowErrors: Array<{ rowNumber: number; errors: string[] }> = [];

      rawRows.forEach((item: any, idx: number) => {
        const rowNum = Number(item?.rowNumber) || idx + 1;
        const hasRawFields = item?.rawFields && typeof item.rawFields === 'object';
        const sourceObj = hasRawFields
          ? item.rawFields
          : item?.payload && typeof item.payload === 'object'
          ? item.payload
          : item;

        // Reconstruir objeto uniforme aceptando rawFields exactos o claves mapeadas
        const normalizedInput: Record<string, unknown> = hasRawFields
          ? sourceObj
          : cfg.moduleKey === 'cuerpos_colegiados'
            ? {
                cuerpo_colegiado: sourceObj?.cuerpo_colegiado ?? sourceObj?.organo ?? sourceObj?.organo_code,
                tipo_acto: sourceObj?.tipo_acto ?? sourceObj?.tipo,
                numero_acto: sourceObj?.numero_acto ?? sourceObj?.numero,
                anio: sourceObj?.anio ?? sourceObj?.year,
                fecha_expedicion: sourceObj?.fecha_expedicion ?? sourceObj?.fecha,
                asunto: sourceObj?.asunto ?? sourceObj?.titulo,
                vigencia: sourceObj?.vigencia,
                fecha_fin_vigencia: sourceObj?.fecha_fin_vigencia,
                observaciones: sourceObj?.observaciones ?? (sourceObj?.resumen !== sourceObj?.titulo ? sourceObj?.resumen : ''),
                descriptor: sourceObj?.descriptor,
              }
            : cfg.moduleKey === 'convenios'
            ? {
                numero: sourceObj?.numero,
                entidad: sourceObj?.entidad,
                tipo: sourceObj?.tipo_label || sourceObj?.tipo,
                objeto: sourceObj?.objeto,
                cuantia: sourceObj?.cuantia,
                inicio: sourceObj?.inicio,
                fin: sourceObj?.fin,
                estado: sourceObj?.estado,
                supervisor: sourceObj?.supervisor,
                observaciones: sourceObj?.observaciones,
              }
            : {
                nombre: sourceObj?.nombre,
                facultad: sourceObj?.facultad,
                nivel: sourceObj?.nivel,
                codigo_snies: sourceObj?.codigo_snies,
                resolucion_men: sourceObj?.resolucion_men,
                fecha_resolucion: sourceObj?.fecha_resolucion,
                fecha_vencimiento_rc: sourceObj?.fecha_vencimiento_rc,
                modalidad: sourceObj?.modalidad ?? extractModalidadFallback(sourceObj?.radicado_saces),
                estado: sourceObj?.estado,
                observaciones: sourceObj?.observaciones,
                categoria: sourceObj?.categoria,
              };

        const validated = normalizeAndValidateImportRow(normalizedInput, cfg.moduleKey, rowNum);
        if (!validated.valid) {
          rowErrors.push({ rowNumber: rowNum, errors: validated.errors });
          return;
        }

        // Conservar vigencia_anos / radicado_saces enriquecidos si venían precomputados
        const finalPayload: Record<string, any> = {
          ...validated.payload,
          id: `${cfg.idPrefix}-${batchStamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          created_at: nowIso,
        };
        if (cfg.moduleKey === 'programas_academicos') {
          if (typeof sourceObj?.vigencia_anos === 'number' && sourceObj.vigencia_anos > 0) {
            finalPayload.vigencia_anos = sourceObj.vigencia_anos;
          }
          if (sourceObj?.radicado_saces && !finalPayload.radicado_saces) {
            finalPayload.radicado_saces = String(sourceObj.radicado_saces);
          }
        }
        validPayloads.push(finalPayload);
      });

      if (validPayloads.length === 0) {
        return new Response(
          JSON.stringify({
            success: false,
            error: 'Ninguna fila superó la validación obligatoria en el servidor.',
            rowErrors: rowErrors.slice(0, 20),
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const db = (supabaseAdmin || supabase) as any;
      const insertedAll: any[] = [];
      const chunkSize = 200;

      for (let i = 0; i < validPayloads.length; i += chunkSize) {
        const chunk = validPayloads.slice(i, i + chunkSize);
        const { data, error } = await db
          .from(cfg.tableName)
          .insert(chunk)
          .select('id');

        if (error) {
          return new Response(
            JSON.stringify({
              success: false,
              error: `Error insertando lote en ${cfg.tableName}: ${error.message}`,
              importedCount: insertedAll.length,
            }),
            { status: 500, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (Array.isArray(data)) {
          insertedAll.push(...data);
        }
      }

      const importedCount = insertedAll.length || validPayloads.length;
      const actor = await resolveSessionActor(cookies, null);
      const clientIp = extractClientIp(request, clientAddress);

      await logSystemActivity({
        actor,
        ip: clientIp,
        action: cfg.auditAction,
        actionType: 'SUBIDA_ARCHIVO',
        entity: cfg.auditEntity,
        entityId: fileName,
        after: {
          fileName,
          importedCount,
          rejectedCount: rowErrors.length,
          table: cfg.tableName,
        },
        details: `Importación masiva Excel en ${cfg.auditEntity}: se importaron ${importedCount} registro(s) desde "${fileName}"${rowErrors.length > 0 ? ` (${rowErrors.length} fila(s) omitidas por validación)` : ''}.`,
        severity: 'INFO',
        request,
        clientAddress,
        cookies,
      }).catch(() => {});

      return new Response(
        JSON.stringify({
          success: true,
          importedCount,
          skippedCount: rowErrors.length,
          fileName,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    } catch (err: any) {
      console.error(`[IMPORTAR ${cfg.moduleKey}] Error:`, err);
      return new Response(
        JSON.stringify({
          success: false,
          error: err?.message || 'Error interno procesando la importación Excel.',
        }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }
  };
}

function extractModalidadFallback(radicadoSaces: unknown): string {
  const str = String(radicadoSaces ?? '');
  const m = str.match(/Modalidad:\s*([^|]+)/i);
  return m?.[1]?.trim() || '';
}
