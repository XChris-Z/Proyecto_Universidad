// src/scripts/excel-import-modal.ts
// Controlador compartido server-assisted para vista previa e importación Excel/CSV en Cuerpos Colegiados, Convenios y Programas Académicos

export interface ExcelImportModalOptions {
  moduleKey: 'cuerpos_colegiados' | 'convenios' | 'programas_academicos';
  endpoint: string;
  modalId: string;
  openBtnId: string;
  reloadAfterImport?: boolean;
  flashStorageKey?: string;
  onImported?: (result: { importedCount: number; skippedCount: number; fileName: string }) => Promise<void> | void;
}

interface PreviewApiResponse {
  success: boolean;
  error?: string;
  fileName: string;
  mode: 'plantilla' | 'crudo';
  modeLabel: string;
  sheetName: string;
  sheetNames: string[];
  headerRowNumber: number;
  detectedOrganoCode?: string;
  detectedTipo?: 'Acuerdo' | 'Resolución';
  previewColumns: Array<{ key: string; label: string }>;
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
  const modePillEl = modal.querySelector('[data-excel-mode-pill]') as HTMLElement | null;
  const headerBadgeEl = modal.querySelector('[data-excel-header-badge]') as HTMLElement | null;
  const crudoControlsEl = modal.querySelector('[data-excel-crudo-controls]') as HTMLElement | null;
  const organoOverrideSel = modal.querySelector('[data-excel-organo-override]') as HTMLSelectElement | null;
  const tipoOverrideSel = modal.querySelector('[data-excel-tipo-override]') as HTMLSelectElement | null;
  const summaryEl = modal.querySelector('[data-excel-summary]') as HTMLElement | null;
  const previewWrapEl = modal.querySelector('[data-excel-preview-wrap]') as HTMLElement | null;
  const errorsBoxEl = modal.querySelector('[data-excel-errors-box]') as HTMLElement | null;
  const submitBtn = modal.querySelector('[data-excel-submit]') as HTMLButtonElement | null;

  let selectedFile: File | null = null;
  let lastValidCount = 0;
  let isBusy = false;

  function resetModalState() {
    selectedFile = null;
    lastValidCount = 0;
    if (fileInput) fileInput.value = '';
    if (fileNameEl) {
      fileNameEl.textContent = '';
      fileNameEl.style.display = 'none';
    }
    if (sheetBarEl) sheetBarEl.style.display = 'none';
    if (sheetSelect) sheetSelect.innerHTML = '';
    if (modePillEl) modePillEl.textContent = '';
    if (headerBadgeEl) headerBadgeEl.textContent = '';
    if (crudoControlsEl) crudoControlsEl.style.display = 'none';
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
      submitBtn.textContent = 'Confirmar Importación (0 registros)';
    }
  }

  function openModal() {
    resetModalState();
    modal!.classList.add('open');
    modal!.style.display = 'flex';
  }

  function closeModal() {
    if (isBusy) return;
    modal!.classList.remove('open');
    modal!.style.display = 'none';
  }

  function renderPreview(data: PreviewApiResponse) {
    lastValidCount = data.stats.validCount;

    if (sheetBarEl) sheetBarEl.style.display = 'flex';
    if (sheetSelect && Array.isArray(data.sheetNames)) {
      sheetSelect.innerHTML = '';
      data.sheetNames.forEach((name) => {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        sheetSelect.appendChild(opt);
      });
      sheetSelect.value = data.sheetName;
    }

    if (modePillEl) {
      modePillEl.textContent = data.mode === 'crudo' ? 'Formato Crudo' : 'Plantilla';
      modePillEl.className = `excel-mode-pill ${data.mode === 'crudo' ? 'is-crudo' : 'is-plantilla'}`;
    }

    if (headerBadgeEl) {
      headerBadgeEl.textContent =
        data.headerRowNumber > 0
          ? `Hoja "${data.sheetName}" · Encabezado fila ${data.headerRowNumber}`
          : `Hoja "${data.sheetName}" · Sin encabezados compatibles`;
    }

    if (crudoControlsEl) {
      if (data.mode === 'crudo') {
        crudoControlsEl.style.display = 'grid';
        if (organoOverrideSel && data.detectedOrganoCode) {
          organoOverrideSel.value = data.detectedOrganoCode;
        }
        if (tipoOverrideSel && data.detectedTipo) {
          tipoOverrideSel.value = data.detectedTipo;
        }
      } else {
        crudoControlsEl.style.display = 'none';
      }
    }

    if (summaryEl) {
      summaryEl.style.display = 'flex';
      if (data.headerRowNumber === 0) {
        summaryEl.innerHTML = `
          <span class="excel-stat-pill is-error">Sin columnas reconocidas en "${escapeHtml(data.sheetName)}"</span>
        `;
      } else {
        const breakdownHtml =
          typeof data.stats.vigentesCount === 'number'
            ? `<span class="excel-stat-pill is-neutral">Vigentes: ${data.stats.vigentesCount} · No Vigentes: ${data.stats.noVigentesCount ?? 0}</span>`
            : '';

        const skippedHtml =
          data.stats.skippedEmptyCount > 0
            ? `<span class="excel-stat-pill is-warn">${data.stats.skippedEmptyCount} fila${data.stats.skippedEmptyCount === 1 ? '' : 's'} vacía${data.stats.skippedEmptyCount === 1 ? '' : 's'} omitida${data.stats.skippedEmptyCount === 1 ? '' : 's'}</span>`
            : '';

        const errorHtml =
          data.stats.errorCount > 0
            ? `<span class="excel-stat-pill is-invalid">${data.stats.errorCount} con error</span>`
            : '';

        summaryEl.innerHTML = `
          <span class="excel-stat-pill is-valid">${data.stats.validCount} registro${data.stats.validCount === 1 ? '' : 's'} válido${data.stats.validCount === 1 ? '' : 's'}</span>
          ${breakdownHtml}
          ${skippedHtml}
          ${errorHtml}
        `;
      }
    }

    if (previewWrapEl) {
      if (data.previewRows.length === 0) {
        previewWrapEl.style.display = 'block';
        previewWrapEl.innerHTML = `
          <div class="excel-preview-empty">
            ${
              data.headerRowNumber === 0
                ? 'Verifica que la pestaña corresponda al módulo o incluya los encabezados esperados.'
                : 'No se encontraron registros válidos debajo de los encabezados.'
            }
          </div>
        `;
      } else {
        const headersHtml = data.previewColumns.map((col) => `<th>${escapeHtml(col.label)}</th>`).join('');
        const bodyHtml = data.previewRows
          .map((row) => {
            const cellsHtml = data.previewColumns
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

        const totalShownInfo =
          data.stats.validCount + data.stats.errorCount > data.previewRows.length
            ? `<div class="excel-preview-footnote">Mostrando las primeras ${data.previewRows.length} filas de ${data.stats.validCount + data.stats.errorCount} procesadas.</div>`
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
          ${totalShownInfo}
        `;
      }
    }

    if (errorsBoxEl) {
      const notes: string[] = [];
      data.skippedDetails?.slice(0, 6).forEach((s) => {
        notes.push(`<li><strong>Fila ${s.rowNumber} (${escapeHtml(s.code)}):</strong> ${escapeHtml(s.reason)}</li>`);
      });
      data.invalidDetails?.slice(0, 6).forEach((err) => {
        notes.push(`<li><strong>Fila ${err.rowNumber}:</strong> ${escapeHtml(err.reason)}</li>`);
      });

      if (notes.length > 0) {
        errorsBoxEl.style.display = 'block';
        errorsBoxEl.innerHTML = `
          <div class="excel-errors-title">Observaciones de lectura (estas filas no se importarán):</div>
          <ul class="excel-errors-list">${notes.join('')}</ul>
        `;
      } else {
        errorsBoxEl.innerHTML = '';
        errorsBoxEl.style.display = 'none';
      }
    }

    if (submitBtn) {
      submitBtn.disabled = data.stats.validCount === 0;
      submitBtn.textContent = `Confirmar Importación (${data.stats.validCount} registro${data.stats.validCount === 1 ? '' : 's'})`;
    }
  }

  async function requestServerPreview(useCurrentOverrides = false) {
    if (!selectedFile) return;
    isBusy = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Analizando archivo...';
    }

    try {
      const fd = new FormData();
      fd.append('action', 'preview');
      fd.append('file', selectedFile);
      if (useCurrentOverrides && sheetSelect?.value) {
        fd.append('sheetName', sheetSelect.value);
      }
      if (useCurrentOverrides && crudoControlsEl && crudoControlsEl.style.display !== 'none') {
        if (organoOverrideSel?.value) fd.append('organo_override', organoOverrideSel.value);
        if (tipoOverrideSel?.value) fd.append('tipo_override', tipoOverrideSel.value);
      }

      const res = await fetch(options.endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        body: fd,
      });

      const data = (await res.json().catch(() => ({}))) as PreviewApiResponse;
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'No se pudo analizar la hoja de cálculo.');
      }

      renderPreview(data);
    } catch (err: any) {
      console.error('Error previsualizando Excel:', err);
      showToast(err?.message || 'Error analizando el archivo Excel.', 'error');
      resetModalState();
    } finally {
      isBusy = false;
    }
  }

  async function handleFileSelected(file: File) {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!['xlsx', 'xls', 'csv'].includes(ext)) {
      showToast('Formato no compatible. Selecciona un archivo .xlsx, .xls o .csv.', 'warning');
      return;
    }

    selectedFile = file;
    if (fileNameEl) {
      fileNameEl.textContent = `Archivo seleccionado: ${file.name}`;
      fileNameEl.style.display = 'block';
    }
    await requestServerPreview(false);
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

  sheetSelect?.addEventListener('change', () => void requestServerPreview(true));
  organoOverrideSel?.addEventListener('change', () => void requestServerPreview(true));
  tipoOverrideSel?.addEventListener('change', () => void requestServerPreview(true));

  submitBtn?.addEventListener('click', async () => {
    if (isBusy || !selectedFile || lastValidCount === 0) return;

    isBusy = true;
    submitBtn.disabled = true;
    submitBtn.textContent = `Importando ${lastValidCount}...`;

    try {
      const fd = new FormData();
      fd.append('action', 'import');
      fd.append('file', selectedFile);
      if (sheetSelect?.value) fd.append('sheetName', sheetSelect.value);
      if (crudoControlsEl && crudoControlsEl.style.display !== 'none') {
        if (organoOverrideSel?.value) fd.append('organo_override', organoOverrideSel.value);
        if (tipoOverrideSel?.value) fd.append('tipo_override', tipoOverrideSel.value);
      }

      const res = await fetch(options.endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        body: fd,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Error importando los registros en el servidor.');
      }

      const importedCount = Number(data.importedCount) || lastValidCount;
      const skippedCount = Number(data.skippedCount) || 0;
      const msg =
        skippedCount > 0
          ? `Se importaron ${importedCount} registro(s) desde "${selectedFile.name}" (${skippedCount} omitido(s)).`
          : `Se importaron ${importedCount} registro(s) exitosamente desde "${selectedFile.name}".`;

      isBusy = false;
      closeModal();

      if (options.reloadAfterImport) {
        if (options.flashStorageKey) {
          try {
            sessionStorage.setItem(options.flashStorageKey, JSON.stringify({ msg, type: 'success' }));
          } catch {}
        }
        showToast(msg, 'success');
        window.setTimeout(() => window.location.reload(), 300);
        return;
      }

      showToast(msg, 'success');
      if (options.onImported) {
        await options.onImported({ importedCount, skippedCount, fileName: selectedFile.name });
      }
    } catch (err: any) {
      console.error('Error confirmando importación Excel:', err);
      showToast(err?.message || 'Error al importar registros.', 'error');
    } finally {
      isBusy = false;
      if (submitBtn) {
        submitBtn.disabled = lastValidCount === 0;
        submitBtn.textContent = `Confirmar Importación (${lastValidCount} registro${lastValidCount === 1 ? '' : 's'})`;
      }
    }
  });
}
