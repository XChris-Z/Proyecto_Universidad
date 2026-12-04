// src/lib/excel-import-mappers.ts
// Mapeo, normalización y validación compartida entre UI y endpoints para importación Excel/CSV
// Módulos soportados: Cuerpos Colegiados, Convenios y Programas Académicos

export type ImportModuleKey = 'cuerpos_colegiados' | 'convenios' | 'programas_academicos';

export interface PreviewColumnDef {
  key: string;
  label: string;
}

export interface ParsedImportRow {
  rowNumber: number;
  valid: boolean;
  errors: string[];
  rawFields: Record<string, unknown>;
  preview: Record<string, string>;
  payload: Record<string, any>;
}

export interface ParsedSheetResult {
  headerRowNumber: number;
  matchedFieldsCount: number;
  previewColumns: PreviewColumnDef[];
  totalNonEmptyRows: number;
  validRows: ParsedImportRow[];
  invalidRows: ParsedImportRow[];
  previewRows: ParsedImportRow[];
}

export function normalizeText(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeHeaderKey(raw: unknown): string {
  return normalizeText(raw)
    .replace(/\*/g, ' ')
    .replace(/[()[\]/\\_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();
}

const SPANISH_MONTHS: Array<[RegExp, number]> = [
  [/^ene/, 1],
  [/^feb/, 2],
  [/^mar/, 3],
  [/^abr/, 4],
  [/^may/, 5],
  [/^jun/, 6],
  [/^jul/, 7],
  [/^(?:ago|ags|agst)/, 8],
  [/^(?:sep|set)/, 9],
  [/^oct/, 10],
  [/^nov/, 11],
  [/^dic/, 12],
];

function matchSpanishMonth(rawMonth: string): number | null {
  let clean = normalizeText(rawMonth).toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return null;
  if (clean.length > 4 && clean.endsWith('de')) {
    clean = clean.slice(0, -2);
  }
  clean = clean
    .replace(/^agsoto$/, 'agosto')
    .replace(/^agsto$/, 'agosto')
    .replace(/^agoto$/, 'agosto')
    .replace(/^setiembre$/, 'septiembre')
    .replace(/^novimebre$/, 'noviembre')
    .replace(/^dicimebre$/, 'diciembre');

  for (const [re, monthNum] of SPANISH_MONTHS) {
    if (re.test(clean)) return monthNum;
  }
  return null;
}

export function parseSpanishDateFromText(raw: unknown): string | null {
  const txt = normalizeText(raw);
  if (!txt) return null;

  // Buscar formato español: "29 de agosto de 2023", "29de agsoto de 2023", "15 noviembrede 2022"
  const reEs = /(\d{1,2})\s*(?:de\s*)?([a-zA-Z]{3,16})\s*(?:de|del)?\s*(\d{4})/gi;
  let m: RegExpExecArray | null;
  while ((m = reEs.exec(txt)) !== null) {
    const day = Number(m[1]);
    const month = matchSpanishMonth(m[2] || '');
    const year = Number(m[3]);
    if (month) {
      const ymd = buildValidatedYmd(year, month, day);
      if (ymd) return ymd;
    }
  }

  // Buscar formato numérico dentro de texto libre: DD/MM/YYYY o YYYY-MM-DD
  const numIso = txt.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (numIso) {
    const ymd = buildValidatedYmd(Number(numIso[1]), Number(numIso[2]), Number(numIso[3]));
    if (ymd) return ymd;
  }

  const numDmy = txt.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);
  if (numDmy) {
    const p1 = Number(numDmy[1]);
    const p2 = Number(numDmy[2]);
    const y = Number(numDmy[3]);
    if (p2 <= 12 && p1 <= 31) {
      const ymd = buildValidatedYmd(y, p2, p1);
      if (ymd) return ymd;
    }
  }

  return null;
}

export function parseExcelDateToYmd(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getUTCFullYear();
    const m = String(raw.getUTCMonth() + 1).padStart(2, '0');
    const d = String(raw.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw >= 20000 && raw <= 80000) {
      const utcMs = Date.UTC(1899, 11, 30) + Math.floor(raw) * 86_400_000;
      const dt = new Date(utcMs);
      if (!Number.isNaN(dt.getTime())) {
        const y = dt.getUTCFullYear();
        const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const d = String(dt.getUTCDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
      }
    }
    return null;
  }

  const str = String(raw).trim();
  if (!str || /^(-+|n\/?a|no\s*aplica|sin\s*fecha)$/i.test(str)) return null;

  // Número serial de Excel almacenado como texto (ej. "46099")
  if (/^\d{5}(\.\d+)?$/.test(str)) {
    const serial = Number(str);
    if (Number.isFinite(serial) && serial >= 20000 && serial <= 80000) {
      return parseExcelDateToYmd(serial);
    }
  }

  // Formato ISO / YYYY-MM-DD / YYYY/MM/DD
  const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    return buildValidatedYmd(y, m, d);
  }

  // Formato DD/MM/YYYY o DD-MM-YYYY
  const dmyMatch = str.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmyMatch) {
    const p1 = Number(dmyMatch[1]);
    const p2 = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (p2 <= 12 && p1 <= 31) {
      return buildValidatedYmd(y, p2, p1);
    }
    if (p1 <= 12 && p2 <= 31) {
      return buildValidatedYmd(y, p1, p2);
    }
  }

  // Intentar fecha textual en español (p. ej. "29de agsoto de 2023")
  return parseSpanishDateFromText(str);
}

function buildValidatedYmd(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2150 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseCleanCopNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
  }
  const str = String(raw ?? '').trim();
  if (!str || /sin\s*cuant[ií]a/i.test(str) || /^n\/?a$/i.test(str)) {
    return 0;
  }

  let cleaned = str.replace(/cop/gi, '').replace(/\$/g, '').replace(/\s+/g, '').trim();
  if (!cleaned) return 0;

  // Formato europeo/colombiano con decimales coma: 1.500.000,50
  if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(cleaned) || /^\d+,\d{1,2}$/.test(cleaned)) {
    const [intPart] = cleaned.split(',');
    const digits = (intPart || '').replace(/\./g, '');
    const num = Number(digits);
    return Number.isFinite(num) && num > 0 ? Math.round(num) : 0;
  }

  // Formato US con decimales punto: 1,500,000.50 o 2400000.00
  if (/^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(cleaned) || /^\d+\.\d{1,2}$/.test(cleaned)) {
    const num = Number(cleaned.replace(/,/g, ''));
    return Number.isFinite(num) && num > 0 ? Math.round(num) : 0;
  }

  const digitsOnly = cleaned.replace(/[^\d]/g, '');
  if (!digitsOnly) return 0;
  const parsed = Number(digitsOnly);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

export function formatCopDisplay(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return 'Sin cuantía';
  return `$ ${Math.round(amount)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

interface FieldSpec {
  key: string;
  label: string;
  aliases: string[];
}

const MODULE_FIELD_SPECS: Record<ImportModuleKey, FieldSpec[]> = {
  cuerpos_colegiados: [
    {
      key: 'cuerpo_colegiado',
      label: 'Cuerpo Colegiado',
      aliases: ['cuerpo colegiado', 'organo colegiado', 'organo', 'cuerpo'],
    },
    {
      key: 'tipo_acto',
      label: 'Tipo de Acto',
      aliases: ['tipo de acto', 'tipo acto', 'tipo'],
    },
    {
      key: 'numero_acto',
      label: 'Número de Acto',
      aliases: ['numero de acto', 'numero acto', 'numero', 'consecutivo', 'no acto', 'nro acto'],
    },
    {
      key: 'anio',
      label: 'Año',
      aliases: ['ano', 'anio', 'year', 'ano del acto', 'anio del acto'],
    },
    {
      key: 'fecha_expedicion',
      label: 'Fecha Expedición',
      aliases: ['fecha expedicion', 'fecha de expedicion', 'fecha'],
    },
    {
      key: 'asunto',
      label: 'Asunto / Título',
      aliases: ['asunto titulo del acto', 'asunto', 'titulo oficial asunto', 'titulo asunto', 'titulo del acto', 'titulo'],
    },
    {
      key: 'vigencia',
      label: 'Estado de Vigencia',
      aliases: ['estado de vigencia', 'vigencia', 'estado'],
    },
    {
      key: 'fecha_fin_vigencia',
      label: 'Fecha Fin Vigencia',
      aliases: ['fecha fin vigencia', 'fecha fin de vigencia', 'fecha fin', 'fin vigencia'],
    },
    {
      key: 'observaciones',
      label: 'Observaciones',
      aliases: ['observaciones', 'observacion', 'notas', 'resumen'],
    },
    {
      key: 'descriptor',
      label: 'Descriptor',
      aliases: ['descriptor tematico', 'descriptor'],
    },
  ],
  convenios: [
    {
      key: 'numero',
      label: 'Código / Número',
      aliases: ['codigo numero', 'codigo', 'numero de convenio', 'numero convenio', 'numero', 'codigo convenio'],
    },
    {
      key: 'entidad',
      label: 'Entidad Aliada',
      aliases: ['entidad aliada contraparte', 'entidad aliada', 'contraparte', 'entidad o institucion aliada', 'entidad'],
    },
    {
      key: 'tipo',
      label: 'Tipo de Convenio',
      aliases: ['tipo de convenio', 'tipo convenio', 'tipo de cooperacion', 'tipo'],
    },
    {
      key: 'objeto',
      label: 'Objeto del Convenio',
      aliases: ['objeto del convenio', 'objeto'],
    },
    {
      key: 'cuantia',
      label: 'Cuantía (COP)',
      aliases: ['cuantia cop', 'cuantia', 'aporte cuantia estimada', 'aporte', 'valor cop', 'valor'],
    },
    {
      key: 'inicio',
      label: 'Fecha Inicio',
      aliases: ['fecha inicio', 'fecha de inicio', 'inicio'],
    },
    {
      key: 'fin',
      label: 'Fecha Fin',
      aliases: ['fecha fin', 'fecha de terminacion', 'fecha terminacion', 'fin'],
    },
    {
      key: 'estado',
      label: 'Estado',
      aliases: ['estado', 'estado actual'],
    },
    {
      key: 'supervisor',
      label: 'Dependencia Responsable',
      aliases: ['dependencia responsable', 'dependencia', 'supervisor interno', 'supervisor', 'unidad responsable'],
    },
    {
      key: 'observaciones',
      label: 'Observaciones',
      aliases: ['observaciones', 'observacion', 'notas'],
    },
  ],
  programas_academicos: [
    {
      key: 'nombre',
      label: 'Nombre del Programa',
      aliases: ['nombre del programa', 'nombre programa academico', 'nombre programa', 'programa', 'nombre'],
    },
    {
      key: 'facultad',
      label: 'Facultad',
      aliases: ['facultad', 'unidad academica'],
    },
    {
      key: 'nivel',
      label: 'Nivel de Formación',
      aliases: ['nivel de formacion', 'nivel formacion', 'nivel'],
    },
    {
      key: 'codigo_snies',
      label: 'Código SNIES',
      aliases: ['codigo snies', 'snies'],
    },
    {
      key: 'resolucion_men',
      label: 'Resolución RC',
      aliases: ['resolucion registro calificado', 'resolucion men', 'registro calificado', 'resolucion', 'acto administrativo'],
    },
    {
      key: 'fecha_resolucion',
      label: 'Fecha Expedición RC',
      aliases: ['fecha expedicion rc', 'fecha expedicion', 'fecha resolucion', 'fecha del acto', 'fecha'],
    },
    {
      key: 'fecha_vencimiento_rc',
      label: 'Vencimiento Reg. Calificado',
      aliases: ['vencimiento reg calificado', 'fecha vencimiento rc', 'fecha vencimiento', 'fecha fin rc', 'vencimiento rc'],
    },
    {
      key: 'modalidad',
      label: 'Modalidad',
      aliases: ['modalidad'],
    },
    {
      key: 'estado',
      label: 'Estado',
      aliases: ['estado', 'estado actual'],
    },
    {
      key: 'acreditacion',
      label: 'Acreditación Alta Calidad',
      aliases: ['acreditacion alta calidad', 'acreditacion cna', 'acreditacion'],
    },
    {
      key: 'observaciones',
      label: 'Observaciones',
      aliases: ['observaciones', 'observacion', 'notas'],
    },
    {
      key: 'categoria',
      label: 'Categoría',
      aliases: ['categoria', 'modulo pestana', 'pestana'],
    },
  ],
};

export const PREVIEW_COLUMNS_BY_MODULE: Record<ImportModuleKey, PreviewColumnDef[]> = {
  cuerpos_colegiados: [
    { key: 'organo', label: 'Cuerpo' },
    { key: 'tipo', label: 'Tipo' },
    { key: 'numero', label: 'Número' },
    { key: 'year', label: 'Año' },
    { key: 'fecha', label: 'Expedición' },
    { key: 'titulo', label: 'Asunto / Título' },
    { key: 'vigencia', label: 'Vigencia' },
  ],
  convenios: [
    { key: 'numero', label: 'Código' },
    { key: 'entidad', label: 'Entidad Aliada' },
    { key: 'tipo_label', label: 'Tipo' },
    { key: 'cuantia', label: 'Cuantía' },
    { key: 'inicio', label: 'Inicio' },
    { key: 'fin', label: 'Fin' },
    { key: 'estado', label: 'Estado' },
  ],
  programas_academicos: [
    { key: 'nombre', label: 'Programa' },
    { key: 'facultad', label: 'Facultad' },
    { key: 'nivel', label: 'Nivel' },
    { key: 'codigo_snies', label: 'SNIES' },
    { key: 'modalidad', label: 'Modalidad' },
    { key: 'estado', label: 'Estado' },
  ],
};

const SHEET_SEARCH_PRIORITY: Record<ImportModuleKey, string[]> = {
  cuerpos_colegiados: ['cuerpos colegiados', 'cuerpo colegiado', 'normas'],
  convenios: ['convenios', 'convenio', 'relacionamiento'],
  programas_academicos: ['programas academicos', 'programa academico', 'programas'],
};

export function findModuleSheetName(
  sheetNames: string[],
  moduleKey: ImportModuleKey,
  hasNonEmptyRows: (name: string) => boolean
): string | null {
  if (!Array.isArray(sheetNames) || sheetNames.length === 0) return null;
  const terms = SHEET_SEARCH_PRIORITY[moduleKey] || [];

  for (const term of terms) {
    const exact = sheetNames.find((s) => normalizeHeaderKey(s) === term);
    if (exact && hasNonEmptyRows(exact)) return exact;
  }
  for (const term of terms) {
    const partial = sheetNames.find((s) => normalizeHeaderKey(s).includes(term));
    if (partial && hasNonEmptyRows(partial)) return partial;
  }

  return sheetNames.find((s) => hasNonEmptyRows(s)) || sheetNames[0] || null;
}

function matchHeaderToFieldKey(headerNorm: string, specs: FieldSpec[]): string | null {
  if (!headerNorm) return null;
  // Coincidencia exacta contra alias
  for (const spec of specs) {
    if (spec.aliases.includes(headerNorm)) return spec.key;
  }
  // Coincidencia parcial segura
  for (const spec of specs) {
    if (spec.aliases.some((alias) => headerNorm.includes(alias) && alias.length >= 4)) {
      return spec.key;
    }
  }
  return null;
}

function isRowEmpty(row: unknown[]): boolean {
  return !Array.isArray(row) || row.every((cell) => String(cell ?? '').trim() === '');
}

function mapCuerpoColegiado(raw: unknown): { organoCode: string; organoName: string } | null {
  const norm = normalizeHeaderKey(raw);
  if (!norm) return null;
  if (norm.includes('superior') || norm === 'csu') {
    return { organoCode: 'csu', organoName: 'Consejo Superior Universitario' };
  }
  if (norm.includes('academico') || norm === 'ca') {
    return { organoCode: 'ca', organoName: 'Consejo Académico' };
  }
  if (norm.includes('rectoral') || norm.includes('rectoria') || norm.includes('administracion')) {
    return { organoCode: 'rectoria', organoName: 'Consejo Rectoral de Administración' };
  }
  if (norm.includes('electoral')) {
    return { organoCode: 'electoral', organoName: 'Consejo Electoral' };
  }
  return null;
}

function mapTipoActoStrict(raw: unknown): 'Acuerdo' | 'Resolución' | null {
  const norm = normalizeHeaderKey(raw);
  if (!norm) return null;
  if (norm === 'acuerdo' || norm.startsWith('acuerdo ')) return 'Acuerdo';
  if (norm === 'resolucion' || norm.startsWith('resolucion ')) return 'Resolución';
  return null;
}

function normalizeVigenciaActo(raw: unknown): string | null {
  const norm = normalizeHeaderKey(raw);
  if (!norm) return null;
  if (norm.includes('derogad') || norm.includes('modificad')) return 'Derogado / Modificado';
  if (norm.includes('no vigente') || norm === 'no_vigente' || norm.includes('vencid') || norm === 'inactivo') {
    return 'No Vigente';
  }
  if (norm.includes('vigente') || norm === 'activo') return 'Vigente';
  return null;
}

function mapTipoConvenio(raw: unknown): { tipo: 'gubernamental' | 'internacional' | 'nacional'; tipoLabel: string } | null {
  const norm = normalizeHeaderKey(raw);
  if (!norm) return null;
  if (norm.includes('gubernamental') || norm === 'gob' || norm.includes('public') || norm.includes('ente')) {
    return { tipo: 'gubernamental', tipoLabel: 'Ente Gubernamental' };
  }
  if (norm.includes('internacional')) {
    return { tipo: 'internacional', tipoLabel: 'Cooperación Internacional' };
  }
  if (norm.includes('nacional') || norm.includes('cooperacion')) {
    return { tipo: 'nacional', tipoLabel: 'Cooperación Nacional' };
  }
  return null;
}

export function normalizeAndValidateImportRow(
  rawFields: Record<string, unknown>,
  moduleKey: ImportModuleKey,
  rowNumber: number
): ParsedImportRow {
  const errors: string[] = [];

  if (moduleKey === 'cuerpos_colegiados') {
    const cuerpoRaw = String(rawFields.cuerpo_colegiado ?? '').trim();
    const mappedOrgano = mapCuerpoColegiado(cuerpoRaw);
    if (!mappedOrgano) {
      errors.push('Cuerpo Colegiado inválido o vacío (use CSU, Consejo Académico, Consejo Rectoral o Electoral)');
    }

    const tipoActo = mapTipoActoStrict(rawFields.tipo_acto);
    if (!tipoActo) {
      errors.push('Tipo de Acto inválido (solo se admite "Acuerdo" o "Resolución")');
    }

    const numero = String(rawFields.numero_acto ?? '').trim();
    if (!numero) errors.push('Falta Número de Acto');

    const fechaExp = parseExcelDateToYmd(rawFields.fecha_expedicion);
    if (!fechaExp) errors.push('Fecha Expedición inválida o vacía');

    const rawYearStr = String(rawFields.anio ?? '').trim();
    let anioNum = parseInt(rawYearStr.replace(/[^\d]/g, ''), 10);
    if ((!Number.isFinite(anioNum) || anioNum < 1950 || anioNum > 2150) && fechaExp) {
      anioNum = Number(fechaExp.slice(0, 4));
    }
    if (!Number.isFinite(anioNum) || anioNum < 1950 || anioNum > 2150) {
      if (rawYearStr) {
        errors.push('Año inválido');
      } else {
        errors.push('Falta Año');
      }
    }

    const titulo = String(rawFields.asunto ?? '')
      .replace(/^["'“”«»]+|["'“”«»]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!titulo) errors.push('Falta Asunto / Título del Acto');

    const vigenciaRaw = String(rawFields.vigencia ?? '').trim();
    const vigenciaNorm = vigenciaRaw ? normalizeVigenciaActo(vigenciaRaw) : 'Vigente';
    if (!vigenciaNorm) errors.push('Estado de Vigencia inválido');

    const rawFechaFin = String(rawFields.fecha_fin_vigencia ?? '').trim();
    const fechaFin = parseExcelDateToYmd(rawFields.fecha_fin_vigencia);
    if (rawFechaFin && !/^(-+|n\/?a|no\s*aplica|sin\s*fecha)$/i.test(rawFechaFin) && !fechaFin) {
      errors.push('Fecha Fin Vigencia inválida');
    }
    if (fechaExp && fechaFin && fechaFin < fechaExp) {
      errors.push('Fecha Fin Vigencia anterior a Fecha Expedición');
    }

    const observaciones = String(rawFields.observaciones ?? '').trim();
    const descriptor = String(rawFields.descriptor ?? '').trim() || 'General';

    const preview = {
      organo: mappedOrgano?.organoName || cuerpoRaw || '--',
      tipo: tipoActo || String(rawFields.tipo_acto ?? '--'),
      numero: numero || '--',
      year: Number.isFinite(anioNum) ? String(anioNum) : rawYearStr || '--',
      fecha: fechaExp || String(rawFields.fecha_expedicion ?? '--'),
      titulo: titulo || '--',
      vigencia: vigenciaNorm || vigenciaRaw || '--',
    };

    const payload =
      errors.length === 0 && mappedOrgano && tipoActo && fechaExp && vigenciaNorm
        ? {
            anio: anioNum,
            year: String(anioNum),
            cuerpo_colegiado: mappedOrgano.organoName,
            organo: mappedOrgano.organoName,
            organo_code: mappedOrgano.organoCode,
            tipo_acto: tipoActo,
            tipo: tipoActo,
            numero_acto: numero,
            numero,
            fecha_expedicion: fechaExp,
            fecha: fechaExp,
            fecha_fin_vigencia: fechaFin || null,
            asunto: titulo,
            titulo,
            descriptor,
            vigencia: vigenciaNorm,
            resumen: titulo,
            observaciones: observaciones || null,
            signatarios: 'Secretaría General / Rectoría',
          }
        : {};

    return { rowNumber, valid: errors.length === 0, errors, rawFields, preview, payload };
  }

  if (moduleKey === 'convenios') {
    const numero = String(rawFields.numero ?? '').trim();
    if (!numero) errors.push('Falta Código / Número');

    const entidad = String(rawFields.entidad ?? '').trim();
    if (!entidad) errors.push('Falta Entidad Aliada / Contraparte');

    const mappedTipo = mapTipoConvenio(rawFields.tipo);
    if (!mappedTipo) {
      errors.push('Tipo de Convenio inválido (use Gubernamental, Internacional o Nacional)');
    }

    const objetoBase = String(rawFields.objeto ?? '').trim();
    if (!objetoBase) errors.push('Falta Objeto del Convenio');

    const inicio = parseExcelDateToYmd(rawFields.inicio);
    if (!inicio) errors.push('Fecha Inicio inválida o vacía');

    const fin = parseExcelDateToYmd(rawFields.fin);
    if (!fin) errors.push('Fecha Fin inválida o vacía');

    if (inicio && fin && fin < inicio) {
      errors.push('Fecha Fin anterior a Fecha Inicio');
    }

    const estado = String(rawFields.estado ?? '').trim();
    if (!estado) errors.push('Falta Estado');

    const cuantiaNum = parseCleanCopNumber(rawFields.cuantia);
    const cuantiaDisplay = formatCopDisplay(cuantiaNum);
    const supervisor = String(rawFields.supervisor ?? '').trim() || 'Secretaría General';
    const observaciones = String(rawFields.observaciones ?? '').trim();
    const objetoFinal = observaciones ? `${objetoBase} · Obs: ${observaciones}` : objetoBase;

    const preview = {
      numero: numero || '--',
      entidad: entidad || '--',
      tipo_label: mappedTipo?.tipoLabel || String(rawFields.tipo ?? '--'),
      cuantia: cuantiaDisplay,
      inicio: inicio || String(rawFields.inicio ?? '--'),
      fin: fin || String(rawFields.fin ?? '--'),
      estado: estado || '--',
    };

    const payload =
      errors.length === 0 && mappedTipo && inicio && fin
        ? {
            tipo: mappedTipo.tipo,
            tipo_label: mappedTipo.tipoLabel,
            numero,
            entidad,
            objeto: objetoFinal,
            inicio,
            fin,
            cuantia: cuantiaDisplay,
            supervisor,
            estado,
            archivo_minuta: `${numero.replace(/\s+/g, '_')}.pdf`,
          }
        : {};

    return { rowNumber, valid: errors.length === 0, errors, rawFields, preview, payload };
  }

  // programas_academicos
  const nombre = String(rawFields.nombre ?? '').trim();
  if (!nombre) errors.push('Falta Nombre del Programa');

  const facultad = String(rawFields.facultad ?? '').trim() || 'General';
  const nivel = String(rawFields.nivel ?? '').trim() || 'Pregrado Universitario';
  const modalidad = String(rawFields.modalidad ?? '').trim() || 'Presencial';
  const estado = String(rawFields.estado ?? '').trim() || 'Activo';
  const acreditacion = String(rawFields.acreditacion ?? '').trim();

  const codigoSnies = String(rawFields.codigo_snies ?? '').trim() || null;
  const resolucionMen = String(rawFields.resolucion_men ?? '').trim() || null;

  const rawFechaExp = String(rawFields.fecha_resolucion ?? '').trim();
  const fechaResolucion = parseExcelDateToYmd(rawFields.fecha_resolucion);
  if (rawFechaExp && !/^(-+|n\/?a|no\s*aplica|sin\s*fecha)$/i.test(rawFechaExp) && !fechaResolucion) {
    errors.push('Fecha Expedición RC inválida');
  }

  const rawFechaVenc = String(rawFields.fecha_vencimiento_rc ?? '').trim();
  const fechaVencimiento = parseExcelDateToYmd(rawFields.fecha_vencimiento_rc);
  if (rawFechaVenc && !/^(-+|n\/?a|no\s*aplica|sin\s*fecha)$/i.test(rawFechaVenc) && !fechaVencimiento) {
    errors.push('Fecha Vencimiento RC inválida');
  }
  if (fechaResolucion && fechaVencimiento && fechaVencimiento < fechaResolucion) {
    errors.push('Fecha Vencimiento RC anterior a Fecha Expedición RC');
  }

  let vigenciaAnos = 7;
  if (fechaResolucion && fechaVencimiento) {
    const startMs = Date.parse(`${fechaResolucion}T00:00:00Z`);
    const endMs = Date.parse(`${fechaVencimiento}T00:00:00Z`);
    const diffYears = Math.round((endMs - startMs) / (365.25 * 86_400_000));
    if (Number.isFinite(diffYears) && diffYears >= 1 && diffYears <= 25) {
      vigenciaAnos = diffYears;
    }
  }

  const observaciones = String(rawFields.observaciones ?? '').trim();
  const categoriaRaw = normalizeHeaderKey(rawFields.categoria);
  const acredNorm = normalizeHeaderKey(acreditacion);
  const contextoCat = `${categoriaRaw} ${normalizeHeaderKey(estado)} ${normalizeHeaderKey(observaciones)}`;
  let categoria: 'historial' | 'saces' | 'acreditacion' = 'historial';
  if (categoriaRaw === 'saces' || contextoCat.includes('saces')) {
    categoria = 'saces';
  } else if (
    categoriaRaw === 'acreditacion' ||
    (acredNorm && !['no', 'na', 'ninguna', 'sin acreditacion'].includes(acredNorm)) ||
    contextoCat.includes('acredit') ||
    contextoCat.includes('cna')
  ) {
    categoria = 'acreditacion';
  }

  const metaParts: string[] = [];
  if (modalidad) metaParts.push(`Modalidad: ${modalidad}`);
  if (fechaVencimiento) metaParts.push(`Vence RC: ${fechaVencimiento}`);
  if (acreditacion) metaParts.push(`Acreditación: ${acreditacion}`);
  if (observaciones) metaParts.push(`Obs: ${observaciones}`);

  const preview = {
    nombre: nombre || '--',
    facultad: facultad || '--',
    nivel: nivel || '--',
    codigo_snies: codigoSnies || '--',
    modalidad: modalidad || '--',
    estado: estado || '--',
  };

  const payload =
    errors.length === 0
      ? {
          categoria,
          codigo_snies: codigoSnies,
          nombre,
          nivel,
          facultad,
          resolucion_men: resolucionMen,
          fecha_resolucion: fechaResolucion || null,
          vigencia_anos: vigenciaAnos,
          estado,
          radicado_saces: metaParts.length > 0 ? metaParts.join(' | ') : null,
        }
      : {};

  return { rowNumber, valid: errors.length === 0, errors, rawFields, preview, payload };
}

export function parseSheetRowsForModule(
  rowsAOA: unknown[][],
  moduleKey: ImportModuleKey
): ParsedSheetResult {
  const specs = MODULE_FIELD_SPECS[moduleKey];
  const previewColumns = PREVIEW_COLUMNS_BY_MODULE[moduleKey];

  let bestHeaderIdx = -1;
  let bestScore = 0;
  let bestColMap = new Map<number, string>();

  const scanLimit = Math.min(rowsAOA.length, 15);
  for (let r = 0; r < scanLimit; r++) {
    const row = rowsAOA[r];
    if (!Array.isArray(row) || isRowEmpty(row)) continue;

    const colMap = new Map<number, string>();
    const usedKeys = new Set<string>();
    row.forEach((cell, cIdx) => {
      const hNorm = normalizeHeaderKey(cell);
      const matchedKey = matchHeaderToFieldKey(hNorm, specs);
      if (matchedKey && !usedKeys.has(matchedKey)) {
        colMap.set(cIdx, matchedKey);
        usedKeys.add(matchedKey);
      }
    });

    if (colMap.size > bestScore) {
      bestScore = colMap.size;
      bestHeaderIdx = r;
      bestColMap = colMap;
    }
  }

  if (bestHeaderIdx < 0 || bestScore < 2) {
    return {
      headerRowNumber: 0,
      matchedFieldsCount: bestScore,
      previewColumns,
      totalNonEmptyRows: 0,
      validRows: [],
      invalidRows: [],
      previewRows: [],
    };
  }

  const validRows: ParsedImportRow[] = [];
  const invalidRows: ParsedImportRow[] = [];
  const allRows: ParsedImportRow[] = [];

  for (let r = bestHeaderIdx + 1; r < rowsAOA.length; r++) {
    const row = rowsAOA[r];
    if (!Array.isArray(row) || isRowEmpty(row)) continue;

    const rawFields: Record<string, unknown> = {};
    bestColMap.forEach((fieldKey, colIdx) => {
      rawFields[fieldKey] = row[colIdx] ?? '';
    });

    // Ignorar filas plantilla de ejemplo/instrucción vacías si todas las columnas mapeadas están vacías
    const hasAnyMappedVal = Object.values(rawFields).some((v) => String(v ?? '').trim() !== '');
    if (!hasAnyMappedVal) continue;

    const parsed = normalizeAndValidateImportRow(rawFields, moduleKey, r + 1);
    allRows.push(parsed);
    if (parsed.valid) validRows.push(parsed);
    else invalidRows.push(parsed);
  }

  return {
    headerRowNumber: bestHeaderIdx + 1,
    matchedFieldsCount: bestScore,
    previewColumns,
    totalNonEmptyRows: allRows.length,
    validRows,
    invalidRows,
    previewRows: allRows.slice(0, 15),
  };
}
