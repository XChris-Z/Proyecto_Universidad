// src/scripts/excel-import-modal.ts
// Controlador compartido para el modal compacto de importación Excel/CSV en Cuerpos Colegiados, Convenios y Programas Académicos

import * as XLSX from 'xlsx';
import {
  findModuleSheetName,
  parseSheetRowsForModule,
  type ImportModuleKey,
  type ParsedSheetResult,
} from '@lib/excel-import-mappers';

export interface ExcelImportModalOptions {
  moduleKey: ImportModuleKey;
  endpoint: string;
  modalId: string;
  openBtnId: string;
  reloadAfterImport?: boolean;
  flashStorageKey?: string;
  onImported?: (result: { importedCount: number; skippedCount: number; fileName: string }) => Promise<void> | void;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg: string, type: 'success' | 'error' | 'warning' | 'info' = 'info') {
  const fn = (window as any).showToast;
  if (typeof fn === 'function') {
    fn(msg, type);
  } else {
    alert(msg);
  }
}

export function consumeImportFlashToast(storageKey: string) {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return;
    sessionStorage.removeItem(storageKey);
    const parsed = JSON.parse(raw);
    if (parsed?.msg) {
      window.setTimeout(() => {
        showToast(parsed.msg, parsed.type || 'success');
      }, 150);
    }
  } catch {}
}

export function initExcelImportModal(options: ExcelImportModalOptions) {
  const modal = document.getElementById(options.modalId);
  const openBtn = document.getElementById(options.openBtnId);
  if (!modal || !openBtn) return;

  const closeBtns = modal.querySelectorAll('[data-excel-close]');
  const dropzone = modal.querySelector('[data-excel-dropzone]') as HTMLElement | null;
  const fileInput = modal.querySelector('[data-excel-input]') as HTMLInputElement | null;
  const browseBtn = modal.querySelector('[data-excel-browse]') as HTMLButtonElement | null;
  const fileNameEl = modal.querySelector('[data-excel-file-name]') as HTMLElement | null;
  const sheetBarEl = modal.querySelector('[data-excel-sheet-bar]') as HTMLElement | null;
  const sheetSelect = modal.querySelector('[data-excel-sheet-select]') as HTMLSelectElement | null;
  const headerBadgeEl = modal.querySelector('[data-excel-header-badge]') as HTMLElement | null;
  const summaryEl = modal.querySelector('[data-excel-summary]') as HTMLElement | null;
  const previewWrapEl = modal.querySelector('[data-excel-preview-wrap]') as HTMLElement | null;
  const errorsBoxEl = modal.querySelector('[data-excel-errors-box]') as HTMLElement | null;
  const submitBtn = modal.querySelector('[data-excel-submit]') as HTMLButtonElement | null;

  let currentWorkbook: XLSX.WorkBook | null = null;
  let currentFileName = '';
  let currentParsed: ParsedSheetResult | null = null;
  let isSubmitting = false;

  function resetModalState() {
    currentWorkbook = null;
    currentFileName = '';
    currentParsed = null;
    if (fileInput) fileInput.value = '';
    if (fileNameEl) {
      fileNameEl.textContent = '';
      fileNameEl.style.display = 'none';
    }
    if (sheetBarEl) sheetBarEl.style.display = 'none';
    if (sheetSelect) sheetSelect.innerHTML = '';
    if (headerBadgeEl) headerBadgeEl.textContent = '';
    if (summaryEl) {
      summaryEl.innerHTML = '';
      summaryEl.style.display = 'none';
    }
    if (previewWrapEl) {
      previewWrapEl.innerHTML = '';
      previewWrapEl.style.display = 'none';
    }
    if (errorsBoxEl) {
      errorsBoxEl.innerHTML = '';
      errorsBoxEl.style.display = 'none';
    }
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Confirmar e Importar 0 Registros';
    }
  }

  function openModal() {
    resetModalState();
    modal!.classList.add('open');
    modal!.style.display = 'flex';
  }

  function closeModal() {
    if (isSubmitting) return;
    modal!.classList.remove('open');
    modal!.style.display = 'none';
  }

  function parseSelectedSheet(sheetName: string) {
    if (!currentWorkbook) return;
    const ws = currentWorkbook.Sheets[sheetName];
    if (!ws) return;

    const aoa = XLSX.utils.sheet_to_json(ws, {
      header: 1,
      raw: true,
      defval: '',
    }) as unknown[][];

    const parsed = parseSheetRowsForModule(aoa, options.moduleKey);
    currentParsed = parsed;

    if (headerBadgeEl) {
      headerBadgeEl.textContent =
        parsed.headerRowNumber > 0
          ? `Encabezados detectados en fila ${parsed.headerRowNumber} (${parsed.matchedFieldsCount} columnas)`
          : 'No se detectaron encabezados compatibles';
    }

    if (summaryEl) {
      summaryEl.style.display = 'flex';
      if (parsed.headerRowNumber === 0) {
        summaryEl.innerHTML = `
          <span class="excel-stat-pill is-error">Sin columnas reconocidas en "${escapeHtml(sheetName)}"</span>
        `;
      } else {
        summaryEl.innerHTML = `
          <span class="excel-stat-pill is-neutral">${parsed.totalNonEmptyRows} fila${parsed.totalNonEmptyRows === 1 ? '' : 's'} con datos</span>
          <span class="excel-stat-pill is-valid">${parsed.validRows.length} válida${parsed.validRows.length === 1 ? '' : 's'}</span>
          ${
            parsed.invalidRows.length > 0
              ? `<span class="excel-stat-pill is-invalid">${parsed.invalidRows.length} con faltantes / error</span>`
              : ''
          }
        `;
      }
    }

    if (previewWrapEl) {
      if (parsed.previewRows.length === 0) {
        previewWrapEl.style.display = 'block';
        previewWrapEl.innerHTML = `
          <div class="excel-preview-empty">
            ${
              parsed.headerRowNumber === 0
                ? 'Verifica que la pestaña corresponda al módulo o que incluya los encabezados oficiales de la plantilla.'
                : 'No se encontraron filas con datos debajo de los encabezados.'
            }
          </div>
        `;
      } else {
        const headersHtml = parsed.previewColumns
          .map((col) => `<th>${escapeHtml(col.label)}</th>`)
          .join('');

        const bodyHtml = parsed.previewRows
          .map((row) => {
            const cellsHtml = parsed.previewColumns
              .map((col) => {
                const val = row.preview[col.key] ?? '--';
                return `<td title="${escapeHtml(val)}">${escapeHtml(val)}</td>`;
              })
              .join('');

            const statusHtml = row.valid
              ? `<span class="excel-row-badge is-ok">Válido</span>`
              : `<span class="excel-row-badge is-err" title="${escapeHtml(row.errors.join(' · '))}">Error</span>`;

            return `
              <tr class="${row.valid ? '' : 'is-row-invalid'}">
                <td class="excel-col-num">${row.rowNumber}</td>
                <td>${statusHtml}</td>
                ${cellsHtml}
              </tr>
            `;
          })
          .join('');

        const extraNote =
          parsed.totalNonEmptyRows > parsed.previewRows.length
            ? `<div class="excel-preview-footnote">Mostrando las primeras ${parsed.previewRows.length} filas de ${parsed.totalNonEmptyRows} detectadas.</div>`
            : '';

        previewWrapEl.style.display = 'block';
        previewWrapEl.innerHTML = `
          <div class="excel-preview-scroll">
            <table class="excel-preview-table">
              <thead>
                <tr>
                  <th>Fila</th>
                  <th>Estado</th>
                  ${headersHtml}
                </tr>
              </thead>
              <tbody>${bodyHtml}</tbody>
            </table>
          </div>
          ${extraNote}
        `;
      }
    }

    if (errorsBoxEl) {
      if (parsed.invalidRows.length > 0) {
        const itemsHtml = parsed.invalidRows
          .slice(0, 8)
          .map(
            (r) => `
            <li>
              <strong>Fila ${r.rowNumber}:</strong> ${escapeHtml(r.errors.join('; '))}
            </li>
          `
          )
          .join('');
        const moreText =
          parsed.invalidRows.length > 8
            ? `<div class="excel-errors-more">... y ${parsed.invalidRows.length - 8} fila(s) adicional(es) con observaciones (se omitirán al importar las válidas).</div>`
            : '';

        errorsBoxEl.style.display = 'block';
        errorsBoxEl.innerHTML = `
          <div class="excel-errors-title">Filas omitidas por campos obligatorios faltantes o inválidos:</div>
          <ul class="excel-errors-list">${itemsHtml}</ul>
          ${moreText}
        `;
      } else {
        errorsBoxEl.innerHTML = '';
        errorsBoxEl.style.display = 'none';
      }
    }

    if (submitBtn) {
      const count = parsed.validRows.length;
      submitBtn.disabled = count === 0;
      submitBtn.textContent = `Confirmar e Importar ${count} Registro${count === 1 ? '' : 's'}`;
    }
  }

  async function handleFileSelected(file: File) {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!['xlsx', 'xls', 'csv'].includes(ext)) {
      showToast('Formato no compatible. Selecciona un archivo .xlsx, .xls o .csv.', 'warning');
      return;
    }

    currentFileName = file.name;
    if (fileNameEl) {
      fileNameEl.textContent = `Archivo: ${file.name}`;
      fileNameEl.style.display = 'block';
    }

    try {
      let wb: XLSX.WorkBook;
      if (ext === 'csv') {
        const text = await file.text();
        wb = XLSX.read(text, { type: 'string', raw: true });
      } else {
        const buf = await file.arrayBuffer();
        wb = XLSX.read(buf, { type: 'array', raw: true });
      }

      currentWorkbook = wb;
      const sheetNames = wb.SheetNames || [];
      if (sheetNames.length === 0) {
        throw new Error('El libro seleccionado no contiene pestañas con datos.');
      }

      const sheetHasRows = (name: string) => {
        const ws = wb.Sheets[name];
        if (!ws) return false;
        const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }) as unknown[][];
        return aoa.some((row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== ''));
      };

      const targetSheet = findModuleSheetName(sheetNames, options.moduleKey, sheetHasRows) || sheetNames[0]!;

      if (sheetSelect && sheetBarEl) {
        sheetBarEl.style.display = 'flex';
        sheetSelect.innerHTML = '';
        sheetNames.forEach((name) => {
          const opt = document.createElement('option');
          opt.value = name;
          opt.textContent = name;
          sheetSelect.appendChild(opt);
        });
        sheetSelect.value = targetSheet;
      }

      parseSelectedSheet(targetSheet);
    } catch (err: any) {
      console.error('Error leyendo archivo Excel:', err);
      showToast(err?.message || 'No se pudo leer el archivo de hoja de cálculo.', 'error');
      resetModalState();
    }
  }

  openBtn.addEventListener('click', openModal);
  closeBtns.forEach((btn) => btn.addEventListener('click', closeModal));
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  browseBtn?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', () => {
    if (fileInput.files && fileInput.files[0]) {
      void handleFileSelected(fileInput.files[0]);
    }
  });

  if (dropzone) {
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    });
    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('is-dragover');
    });
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
      if (e.dataTransfer?.files && e.dataTransfer.files[0]) {
        void handleFileSelected(e.dataTransfer.files[0]);
      }
    });
  }

  sheetSelect?.addEventListener('change', () => {
    if (sheetSelect.value) {
      parseSelectedSheet(sheetSelect.value);
    }
  });

  submitBtn?.addEventListener('click', async () => {
    if (isSubmitting || !currentParsed || currentParsed.validRows.length === 0) return;

    isSubmitting = true;
    const totalValid = currentParsed.validRows.length;
    submitBtn.disabled = true;
    submitBtn.textContent = `Importando ${totalValid}...`;

    try {
      const res = await fetch(options.endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: currentFileName || 'plantilla_excel.xlsx',
          rows: currentParsed.validRows.map((r) => ({
            rowNumber: r.rowNumber,
            rawFields: r.rawFields,
          })),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Error importando los registros en el servidor.');
      }

      const importedCount = Number(data.importedCount) || totalValid;
      const skippedCount = Number(data.skippedCount) || 0;
      const msg =
        skippedCount > 0
          ? `Se importaron ${importedCount} registro(s) desde "${currentFileName}" (${skippedCount} omitido(s)).`
          : `Se importaron ${importedCount} registro(s) exitosamente desde "${currentFileName}".`;

      isSubmitting = false;
      closeModal();

      if (options.reloadAfterImport) {
        if (options.flashStorageKey) {
          try {
            sessionStorage.setItem(options.flashStorageKey, JSON.stringify({ msg, type: 'success' }));
          } catch {}
        }
        showToast(msg, 'success');
        window.setTimeout(() => window.location.reload(), 350);
        return;
      }

      showToast(msg, 'success');
      if (options.onImported) {
        await options.onImported({ importedCount, skippedCount, fileName: currentFileName });
      }
    } catch (err: any) {
      console.error('Error confirmando importación Excel:', err);
      showToast(err?.message || 'Error al importar registros.', 'error');
    } finally {
      isSubmitting = false;
      if (currentParsed && submitBtn) {
        const count = currentParsed.validRows.length;
        submitBtn.disabled = count === 0;
        submitBtn.textContent = `Confirmar e Importar ${count} Registro${count === 1 ? '' : 's'}`;
      }
    }
  });
}
