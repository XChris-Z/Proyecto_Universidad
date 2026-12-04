// src/pages/api/convenios/importar.ts
export const prerender = false;

import { createExcelImportHandler } from '@lib/excel-import-server';

export const POST = createExcelImportHandler({
  moduleKey: 'convenios',
  rbacModule: 'relacionamiento_institucional',
  tableName: 'convenios',
  idPrefix: 'conv',
  auditEntity: 'Convenios y Cooperación',
  auditAction: 'Importación Masiva Excel · Convenios',
  forbiddenMessage: 'No cuenta con permisos para importar convenios institucionales.',
});
