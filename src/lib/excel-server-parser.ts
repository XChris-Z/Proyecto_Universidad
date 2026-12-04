// src/lib/excel-server-parser.ts
// Parser server-side unificado con ExcelJS (soporte nativo de colores ARGB y celdas combinadas) + fallback XLSX (.xls/.csv)

import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import { Buffer } from 'node:buffer';
import {
  findModuleSheetName,
  normalizeHeaderKey,
  normalizeText,
  parseExcelDateToYmd,
  parseSheetRowsForModule,
  parseSpanishDateFromText,
  PREVIEW_COLUMNS_BY_MODULE,
  type ImportModuleKey,
  type PreviewColumnDef,
} from '@lib/excel-import-mappers';

export interface ServerPreviewResult {
  mode: 'plantilla' | 'crudo';
  modeLabel: string;
  sheetName: string;
  sheetNames: string[];
  headerRowNumber: number;
  detectedOrganoCode?: string;
  detectedTipo?: 'Acuerdo' | 'Resolución';
  previewColumns: PreviewColumnDef[];
  stats: {
    totalFound: number;
    validCount: number;
    vigentesCount?: number;
    noVigentesCount?: number;
    skippedEmptyCount: number;
    errorCount: number;
  };
  previewRows: Array<{
    rowNumber: number;
    valid: boolean;
    errors: string[];
    preview: Record<string, string>;
  }>;
  invalidDetails: Array<{ rowNumber: number; reason: string }>;
  skippedDetails: Array<{ rowNumber: number; code: string; reason: string }>;
  validPayloads: Record<string, any>[];
}

const ORGANO_CODE_TO_NAME: Record<string, string> = {
  csu: 'Consejo Superior Universitario',
  ca: 'Consejo Académico',
  rectoria: 'Consejo Rectoral de Administración',
  electoral: 'Consejo Electoral',
};

function unwrapExcelJsValue(val: unknown): unknown {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val;
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return val;
  if (typeof val === 'object') {
    const obj = val as Record<string, any>;
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((part: any) => String(part?.text ?? '')).join('');
    }
    if (obj.result !== undefined) {
      return unwrapExcelJsValue(obj.result);
    }
    if (typeof obj.text === 'string') {
      return obj.text;
    }
    if (typeof obj.hyperlink === 'string') {
      return obj.text || obj.hyperlink;
    }
  }
  return '';
}

function getEffectiveCell(ws: ExcelJS.Worksheet, rowNum: number, colNum: number): ExcelJS.Cell {
  const cell = ws.getRow(rowNum).getCell(colNum);
  if (cell.isMerged && cell.master) {
    return cell.master;
  }
  return cell;
}

type CellColorCategory = 'red' | 'green' | 'yellow' | 'none';

function classifyArgb(argbRaw?: string): CellColorCategory {
  if (!argbRaw) return 'none';
  const hex = String(argbRaw).replace(/^#/, '').trim().toUpperCase();
  const rgbHex = hex.length === 8 ? hex.slice(2) : hex.length === 6 ? hex : '';
  if (!rgbHex) return 'none';
  if (hex.length === 8 && hex.slice(0, 2) === '00') return 'none';

  const r = parseInt(rgbHex.slice(0, 2), 16);
  const g = parseInt(rgbHex.slice(2, 4), 16);
  const b = parseInt(rgbHex.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return 'none';

  // Ignorar blanco o grises neutros
  if (r >= 242 && g >= 242 && b >= 242) return 'none';
  if (Math.max(r, g, b) - Math.min(r, g, b) <= 18) return 'none';

  // Verde predominante (incluye verde brillante, verde lima y verde pastel)
  if (g >= 115 && g - r >= 22 && g - b >= 18) {
    return 'green';
  }

  // Rojo fuerte/medio (excluyendo ámbar/naranja donde g >> b)
  if (r >= 130 && r - g >= 40 && r - b >= 40 && g - b <= 48) {
    return 'red';
  }

  // Amarillo / dorado suave
  if (r >= 180 && g >= 150 && r - b >= 50 && g - b >= 45) {
    return 'yellow';
  }

  return 'none';
}

function getCellFillCategory(cell: ExcelJS.Cell): CellColorCategory {
  const fill = cell.fill as any;
  if (!fill || fill.type !== 'pattern' || fill.pattern === 'none') return 'none';

  const fg = fill.fgColor;
  if (fg?.argb) {
    const cat = classifyArgb(fg.argb);
    if (cat !== 'none') return cat;
  }
  if (typeof fg?.indexed === 'number') {
    if (fg.indexed === 10 || fg.indexed === 29 || fg.indexed === 45) return 'red';
    if (fg.indexed === 11 || fg.indexed === 17 || fg.indexed === 42 || fg.indexed === 50 || fg.indexed === 57) {
      return 'green';
    }
    if (fg.indexed === 13 || fg.indexed === 43 || fg.indexed === 51) return 'yellow';
  }
  if (typeof fg?.theme === 'number') {
    if (fg.theme === 9) return 'green';
    if (fg.theme === 5) return 'yellow';
  }

  const bg = fill.bgColor;
  if (bg?.argb && fill.pattern === 'solid') {
    return classifyArgb(bg.argb);
  }
  return 'none';
}

function worksheetToAOA(ws: ExcelJS.Worksheet): unknown[][] {
  const rows: unknown[][] = [];
  const maxRows = ws.actualRowCount || ws.rowCount || 0;
  const maxCols = Math.max(ws.actualColumnCount || ws.columnCount || 0, 12);
  for (let r = 1; r <= maxRows; r++) {
    const rowArr: unknown[] = [];
    let hasValue = false;
    for (let c = 1; c <= maxCols; c++) {
      const cell = getEffectiveCell(ws, r, c);
      const val = unwrapExcelJsValue(cell.value);
      if (String(val ?? '').trim() !== '') hasValue = true;
      rowArr.push(val);
    }
    rows.push(hasValue ? rowArr : []);
  }
  return rows;
}

function detectRawColegiadosHeaderRow(ws: ExcelJS.Worksheet): number | null {
  const scanRows = Math.min(ws.actualRowCount || ws.rowCount || 0, 6);
  for (let r = 1; r <= scanRows; r++) {
    const c1 = normalizeHeaderKey(unwrapExcelJsValue(getEffectiveCell(ws, r, 1).value));
    const c2 = normalizeHeaderKey(unwrapExcelJsValue(getEffectiveCell(ws, r, 2).value));
    const c3 = normalizeHeaderKey(unwrapExcelJsValue(getEffectiveCell(ws, r, 3).value));
    const c4 = normalizeHeaderKey(unwrapExcelJsValue(getEffectiveCell(ws, r, 4).value));

    const colALooksProject =
      c1.includes('proyecto') || c1 === 'no' || c1 === 'nro' || c1 === 'n';
    const colBLooksDesc =
      c2.includes('descripcion') || c2.includes('asunto') || c2.includes('titulo');
    const colCLooksDate = c3.includes('fecha');
    const colDLooksObs = c4.includes('observacion');

    if ((colALooksProject && colBLooksDesc) || (colBLooksDesc && colCLooksDate && colDLooksObs)) {
      return r;
    }
  }
  return null;
}

function detectRawDefaultsFromTitle(ws: ExcelJS.Worksheet, headerRow: number): {
  organoCode: string;
  tipo: 'Acuerdo' | 'Resolución';
  initialYear: number | null;
} {
  let titleText = '';
  for (let r = 1; r < headerRow; r++) {
    for (let c = 1; c <= 6; c++) {
      const v = String(unwrapExcelJsValue(getEffectiveCell(ws, r, c).value) ?? '').trim();
      if (v) titleText += ` ${v}`;
    }
  }
  const norm = normalizeHeaderKey(titleText);

  let organoCode = 'csu';
  if (norm.includes('academico')) organoCode = 'ca';
  else if (norm.includes('rectoral') || norm.includes('rectoria')) organoCode = 'rectoria';
  else if (norm.includes('electoral')) organoCode = 'electoral';
  else if (norm.includes('consejo superior') || norm.includes('csu')) organoCode = 'csu';

  let tipo: 'Acuerdo' | 'Resolución' = 'Acuerdo';
  if (norm.includes('resolucion') && !norm.includes('acuerdo')) {
    tipo = 'Resolución';
  }

  const yearMatch = titleText.match(/\b(20\d{2})\b/);
  const initialYear = yearMatch ? Number(yearMatch[1]) : null;

  return { organoCode, tipo, initialYear };
}

function formatConsecutivoRaw(rawColA: string, tipo: 'Acuerdo' | 'Resolución'): string {
  const clean = rawColA.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (/^(acuerdo|resoluci[oó]n)\b/i.test(clean)) {
    return clean;
  }
  if (/^\d+$/.test(clean)) {
    return `${tipo} ${clean.padStart(3, '0')}`;
  }
  return `${tipo} ${clean}`;
}

function parseRawColegiadosSheet(
  ws: ExcelJS.Worksheet,
  sheetName: string,
  sheetNames: string[],
  headerRow: number,
  overrideOrganoCode?: string | null,
  overrideTipo?: string | null
): ServerPreviewResult {
  const defaults = detectRawDefaultsFromTitle(ws, headerRow);
  const organoCode =
    overrideOrganoCode && ORGANO_CODE_TO_NAME[overrideOrganoCode]
      ? overrideOrganoCode
      : defaults.organoCode;
  const organoName = ORGANO_CODE_TO_NAME[organoCode] || 'Consejo Superior Universitario';

  const tipo: 'Acuerdo' | 'Resolución' =
    overrideTipo === 'Resolución' || overrideTipo === 'Resolucion'
      ? 'Resolución'
      : overrideTipo === 'Acuerdo'
      ? 'Acuerdo'
      : defaults.tipo;

  let anioActual = defaults.initialYear || new Date().getFullYear();
  const maxRows = ws.actualRowCount || ws.rowCount || 0;

  const previewRows: ServerPreviewResult['previewRows'] = [];
  const validPayloads: Record<string, any>[] = [];
  const invalidDetails: Array<{ rowNumber: number; reason: string }> = [];
  const skippedDetails: Array<{ rowNumber: number; code: string; reason: string }> = [];

  let vigentesCount = 0;
  let noVigentesCount = 0;

  for (let r = headerRow + 1; r <= maxRows; r++) {
    const cellA = getEffectiveCell(ws, r, 1);
    const cellB = getEffectiveCell(ws, r, 2);
    const cellC = getEffectiveCell(ws, r, 3);
    const cellD = getEffectiveCell(ws, r, 4);
    const cellE = getEffectiveCell(ws, r, 5);

    const rawA = unwrapExcelJsValue(cellA.value);
    const rawB = unwrapExcelJsValue(cellB.value);
    const rawC = unwrapExcelJsValue(cellC.value);
    const rawD = unwrapExcelJsValue(cellD.value);
    const rawE = unwrapExcelJsValue(cellE.value);

    const strA = normalizeText(rawA);
    const strB = String(rawB ?? '')
      .replace(/\s+/g, ' ')
      .replace(/^["'“”«»]+|["'“”«»]+$/g, '')
      .trim();
    const strC = normalizeText(rawC);
    const strD = normalizeText(rawD);
    const strE = normalizeText(rawE);

    if (!strA && !strB && !strC && !strD && !strE) {
      continue;
    }

    // Regla 2: Fila separadora de año (solo año en Col A y Col B vacía)
    if (/^(199\d|20[0-4]\d)$/.test(strA) && !strB) {
      anioActual = Number(strA);
      continue;
    }

    // Regla 3: Fila numerada con Descripción (Col B) vacía → omitir y reportar
    if (!strB) {
      skippedDetails.push({
        rowNumber: r,
        code: strA || `Fila ${r}`,
        reason: 'Descripción vacía (Col. B sin texto)',
      });
      continue;
    }

    // Regla 4: Número / Consecutivo SIEMPRE desde Col A
    if (!strA) {
      invalidDetails.push({
        rowNumber: r,
        reason: 'Falta número o consecutivo en Columna A',
      });
      if (previewRows.length < 20) {
        previewRows.push({
          rowNumber: r,
          valid: false,
          errors: ['Falta consecutivo en Col. A'],
          preview: {
            organo: organoName,
            tipo,
            numero: '--',
            year: String(anioActual),
            fecha: '--',
            titulo: strB,
            vigencia: '--',
          },
        });
      }
      continue;
    }
    const numero = formatConsecutivoRaw(strA, tipo);

    // Regla 5: Observaciones (Col D propagada por merge + Col E concatenada con " | ")
    const obsParts: string[] = [];
    if (strD) obsParts.push(strD);
    if (strE && strE !== strD) obsParts.push(strE);
    const observaciones = obsParts.join(' | ');

    // Regla 6: Color de relleno para Vigente vs No Vigente
    const colorA = getCellFillCategory(cellA);
    const colorD = getCellFillCategory(cellD);
    const colorE = getCellFillCategory(cellE);

    let vigencia: 'Vigente' | 'No Vigente' = 'Vigente';
    if (colorE === 'green') {
      vigencia = 'Vigente';
    } else if (colorD === 'red' || colorA === 'red') {
      vigencia = 'No Vigente';
    }

    if (vigencia === 'No Vigente') noVigentesCount++;
    else vigentesCount++;

    // Regla 8: Fecha en Col C o extraída desde Observaciones, año del acto desde fecha o anio_actual
    let parsedDate = parseExcelDateToYmd(rawC);
    if (!parsedDate && observaciones) {
      parsedDate = parseSpanishDateFromText(observaciones);
    }

    let finalYear = anioActual;
    if (parsedDate) {
      const yFromDate = Number(parsedDate.slice(0, 4));
      if (yFromDate >= 1950 && yFromDate <= 2150) {
        finalYear = yFromDate;
      }
    } else {
      parsedDate = `${finalYear}-01-01`;
    }

    const previewItem = {
      organo: organoName,
      tipo,
      numero,
      year: String(finalYear),
      fecha: parsedDate,
      titulo: strB,
      vigencia,
    };

    if (previewRows.length < 20) {
      previewRows.push({
        rowNumber: r,
        valid: true,
        errors: [],
        preview: previewItem,
      });
    }

    validPayloads.push({
      anio: finalYear,
      year: String(finalYear),
      cuerpo_colegiado: organoName,
      organo: organoName,
      organo_code: organoCode,
      tipo_acto: tipo,
      tipo,
      numero_acto: numero,
      numero,
      fecha_expedicion: parsedDate,
      fecha: parsedDate,
      fecha_fin_vigencia: null,
      asunto: strB,
      titulo: strB,
      descriptor: 'General',
      vigencia,
      resumen: strB,
      observaciones: observaciones || null,
      signatarios: 'Secretaría General / Rectoría',
    });
  }

  return {
    mode: 'crudo',
    modeLabel: 'Formato Institucional Crudo (detección de colores y año)',
    sheetName,
    sheetNames,
    headerRowNumber: headerRow,
    detectedOrganoCode: organoCode,
    detectedTipo: tipo,
    previewColumns: PREVIEW_COLUMNS_BY_MODULE.cuerpos_colegiados,
    stats: {
      totalFound: validPayloads.length + skippedDetails.length + invalidDetails.length,
      validCount: validPayloads.length,
      vigentesCount,
      noVigentesCount,
      skippedEmptyCount: skippedDetails.length,
      errorCount: invalidDetails.length,
    },
    previewRows,
    invalidDetails: invalidDetails.slice(0, 15),
    skippedDetails: skippedDetails.slice(0, 15),
    validPayloads,
  };
}

function buildStandardResultFromAOA(
  aoa: unknown[][],
  moduleKey: ImportModuleKey,
  sheetName: string,
  sheetNames: string[]
): ServerPreviewResult {
  const parsed = parseSheetRowsForModule(aoa, moduleKey);
  let vigentesCount: number | undefined;
  let noVigentesCount: number | undefined;

  if (moduleKey === 'cuerpos_colegiados') {
    vigentesCount = parsed.validRows.filter((r) => r.payload?.vigencia === 'Vigente').length;
    noVigentesCount = parsed.validRows.filter((r) => r.payload?.vigencia !== 'Vigente').length;
  }

  return {
    mode: 'plantilla',
    modeLabel: 'Plantilla Estandarizada',
    sheetName,
    sheetNames,
    headerRowNumber: parsed.headerRowNumber,
    previewColumns: parsed.previewColumns,
    stats: {
      totalFound: parsed.totalNonEmptyRows,
      validCount: parsed.validRows.length,
      vigentesCount,
      noVigentesCount,
      skippedEmptyCount: 0,
      errorCount: parsed.invalidRows.length,
    },
    previewRows: parsed.previewRows.map((r) => ({
      rowNumber: r.rowNumber,
      valid: r.valid,
      errors: r.errors,
      preview: r.preview,
    })),
    invalidDetails: parsed.invalidRows.slice(0, 15).map((r) => ({
      rowNumber: r.rowNumber,
      reason: r.errors.join('; '),
    })),
    skippedDetails: [],
    validPayloads: parsed.validRows.map((r) => r.payload),
  };
}

export async function parseUploadedWorkbookOnServer(params: {
  file: File;
  moduleKey: ImportModuleKey;
  requestedSheetName?: string | null;
  overrideOrganoCode?: string | null;
  overrideTipo?: string | null;
}): Promise<ServerPreviewResult> {
  const { file, moduleKey, requestedSheetName, overrideOrganoCode, overrideTipo } = params;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';

  if (ext === 'xlsx') {
    const rawBuf = await file.arrayBuffer();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(rawBuf);

    const sheetNames = workbook.worksheets.map((ws) => ws.name).filter(Boolean);
    if (sheetNames.length === 0) {
      throw new Error('El libro Excel (.xlsx) no contiene pestañas.');
    }

    const sheetHasRows = (name: string) => {
      const ws = workbook.getWorksheet(name);
      return Boolean(ws && (ws.actualRowCount || ws.rowCount || 0) > 0);
    };

    const targetName =
      (requestedSheetName && sheetNames.includes(requestedSheetName) ? requestedSheetName : null) ||
      findModuleSheetName(sheetNames, moduleKey, sheetHasRows) ||
      sheetNames[0]!;

    const ws = workbook.getWorksheet(targetName);
    if (!ws) {
      throw new Error(`No se encontró la pestaña "${targetName}" en el libro.`);
    }

    if (moduleKey === 'cuerpos_colegiados') {
      const rawHeaderRow = detectRawColegiadosHeaderRow(ws);
      if (rawHeaderRow !== null) {
        return parseRawColegiadosSheet(
          ws,
          targetName,
          sheetNames,
          rawHeaderRow,
          overrideOrganoCode,
          overrideTipo
        );
      }
    }

    const aoa = worksheetToAOA(ws);
    return buildStandardResultFromAOA(aoa, moduleKey, targetName, sheetNames);
  }

  // Fallback .csv / .xls mediante SheetJS (XLSX)
  let wb: XLSX.WorkBook;
  if (ext === 'csv') {
    const text = await file.text();
    wb = XLSX.read(text, { type: 'string', raw: true });
  } else {
    const buf = Buffer.from(await file.arrayBuffer());
    wb = XLSX.read(buf, { type: 'buffer', raw: true });
  }

  const sheetNames = wb.SheetNames || [];
  if (sheetNames.length === 0) {
    throw new Error('El archivo no contiene hojas con datos.');
  }

  const sheetHasRows = (name: string) => {
    const sheet = wb.Sheets[name];
    if (!sheet) return false;
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' }) as unknown[][];
    return rows.some((r) => Array.isArray(r) && r.some((c) => String(c ?? '').trim() !== ''));
  };

  const targetName =
    (requestedSheetName && sheetNames.includes(requestedSheetName) ? requestedSheetName : null) ||
    findModuleSheetName(sheetNames, moduleKey, sheetHasRows) ||
    sheetNames[0]!;

  const sheet = wb.Sheets[targetName];
  const aoa = sheet
    ? (XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' }) as unknown[][])
    : [];

  return buildStandardResultFromAOA(aoa, moduleKey, targetName, sheetNames);
}
