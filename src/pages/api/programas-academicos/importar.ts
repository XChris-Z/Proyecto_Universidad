// src/pages/api/programas-academicos/importar.ts
export const prerender = false;

import { createExcelImportHandler } from '@lib/excel-import-server';

export const POST = createExcelImportHandler({
  moduleKey: 'programas_academicos',
  rbacModule: 'programas_academicos',
  tableName: 'programas_academicos',
  idPrefix: 'prog',
  auditEntity: 'Programas Académicos',
  auditAction: 'Importación Masiva Excel · Programas Académicos',
  forbiddenMessage: 'No cuenta con permisos para importar programas académicos.',
});
