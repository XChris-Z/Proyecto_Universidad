// src/pages/api/cuerpos-colegiados/importar.ts
export const prerender = false;

import { createExcelImportHandler } from '@lib/excel-import-server';

export const POST = createExcelImportHandler({
  moduleKey: 'cuerpos_colegiados',
  rbacModule: 'cuerpos_colegiados',
  tableName: 'colegiados_normas',
  idPrefix: 'norma',
  auditEntity: 'Cuerpos Colegiados',
  auditAction: 'Importación Masiva Excel · Cuerpos Colegiados',
  forbiddenMessage: 'No cuenta con permisos para importar actos en Cuerpos Colegiados.',
});
