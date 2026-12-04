// src/lib/excel-import-server.ts
// Helper compartido de servidor para previsualización e importación masiva desde Excel/CSV con RBAC, supabaseAdmin y auditoría

import type { APIRoute } from 'astro';
import { supabase, supabaseAdmin } from '@lib/supabase';
import { requireApiPermission } from '@lib/rbac-server';
import { logSystemActivity } from '@lib/audit';
import { extractClientIp, resolveSessionActor } from '@lib/request-actor';
import {
  normalizeAndValidateImportRow,
  type ImportModuleKey,
} from '@lib/excel-import-mappers';
import { parseUploadedWorkbookOnServer } from '@lib/excel-server-parser';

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

      const contentType = request.headers.get('content-type') || '';
      let actionMode: 'preview' | 'import' = 'import';
      let fileName = 'archivo_excel.xlsx';
      let validPayloads: Record<string, any>[] = [];
      let skippedEmptyCount = 0;
      let errorCount = 0;
      let detectedModeLabel = 'Plantilla';
      let previewResponsePayload: Record<string, any> | null = null;

      if (contentType.includes('multipart/form-data')) {
        const formData = await request.formData();
        const rawAction = String(formData.get('action') || 'import').trim().toLowerCase();
        actionMode = rawAction === 'preview' ? 'preview' : 'import';
        const file = formData.get('file');
        const requestedSheetName = String(formData.get('sheetName') || '').trim() || null;
        const overrideOrganoCode = String(formData.get('organo_override') || '').trim() || null;
        const overrideTipo = String(formData.get('tipo_override') || '').trim() || null;

        if (!(file instanceof File) || file.size === 0) {
          return new Response(
            JSON.stringify({ success: false, error: 'Debe adjuntar un archivo .xlsx, .xls o .csv válido.' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }

        fileName = file.name || fileName;
        const parsed = await parseUploadedWorkbookOnServer({
          file,
          moduleKey: cfg.moduleKey,
          requestedSheetName,
          overrideOrganoCode,
          overrideTipo,
        });

        if (actionMode === 'preview') {
          const { validPayloads: _omit, ...clientPreview } = parsed;
          return new Response(
            JSON.stringify({
              success: true,
              fileName,
              ...clientPreview,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        validPayloads = parsed.validPayloads;
        skippedEmptyCount = parsed.stats.skippedEmptyCount;
        errorCount = parsed.stats.errorCount;
        detectedModeLabel = parsed.modeLabel;
        previewResponsePayload = {
          mode: parsed.mode,
          sheetName: parsed.sheetName,
        };
      } else {
        // Fallback JSON por compatibilidad
        const body = await request.json().catch(() => ({}));
        const rawRows = Array.isArray(body?.rows) ? body.rows : [];
        fileName = String(body?.fileName || fileName).trim().slice(0, 200);

        if (rawRows.length === 0) {
          return new Response(
            JSON.stringify({ success: false, error: 'No se recibieron filas válidas para importar.' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }

        rawRows.forEach((item: any, idx: number) => {
          const rowNum = Number(item?.rowNumber) || idx + 1;
          const sourceObj =
            item?.rawFields && typeof item.rawFields === 'object'
              ? item.rawFields
              : item?.payload && typeof item.payload === 'object'
              ? item.payload
              : item;

          const validated = normalizeAndValidateImportRow(sourceObj, cfg.moduleKey, rowNum);
          if (validated.valid) {
            validPayloads.push(validated.payload);
          } else {
            errorCount++;
          }
        });
      }

      if (validPayloads.length === 0) {
        return new Response(
          JSON.stringify({
            success: false,
            error: 'No se encontraron registros válidos para importar.',
            skippedEmptyCount,
            errorCount,
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (validPayloads.length > 2000) {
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
      const rowsToInsert = validPayloads.map((payload, idx) => ({
        ...payload,
        id: `${cfg.idPrefix}-${batchStamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        created_at: nowIso,
      }));

      const db = (supabaseAdmin || supabase) as any;
      const insertedAll: any[] = [];
      const chunkSize = 200;

      for (let i = 0; i < rowsToInsert.length; i += chunkSize) {
        const chunk = rowsToInsert.slice(i, i + chunkSize);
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

      const importedCount = insertedAll.length || rowsToInsert.length;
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
          skippedEmptyCount,
          errorCount,
          mode: detectedModeLabel,
          ...(previewResponsePayload || {}),
          table: cfg.tableName,
        },
        details: `Importación masiva Excel en ${cfg.auditEntity} (${detectedModeLabel}): se importaron ${importedCount} registro(s) desde "${fileName}"${skippedEmptyCount > 0 ? `, ${skippedEmptyCount} fila(s) vacías omitidas` : ''}${errorCount > 0 ? `, ${errorCount} con error` : ''}.`,
        severity: 'INFO',
        request,
        clientAddress,
        cookies,
      }).catch(() => {});

      return new Response(
        JSON.stringify({
          success: true,
          importedCount,
          skippedCount: skippedEmptyCount + errorCount,
          skippedEmptyCount,
          errorCount,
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
