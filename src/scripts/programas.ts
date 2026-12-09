// src/scripts/programas.ts
// Lógica de cliente para Gestión Académica y Acreditación Institucional (Multi-documento)

import { initExcelImportModal } from '@scripts/excel-import-modal';

export interface ProgramaDocumento {
  id: string;
  programa_id: string;
  titulo: string;
  tipo_documento?: string | null;
  archivo_url: string;
  archivo_nombre: string;
  tamano_bytes?: number | null;
  subido_por?: string | null;
  created_at?: string | null;
}

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const ALLOWED_EXTS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'png', 'jpg', 'jpeg']);

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showNotify(message: string, type: 'success' | 'error' | 'info' | 'warning' = 'success') {
  const fn = (window as any).showToast;
  if (typeof fn === 'function') {
    fn(message, type);
  } else {
    alert(message);
  }
}

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return 'Tamaño N/D';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function getFileExt(name: string): string {
  const clean = String(name || '').split('?')[0] || '';
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx + 1).toLowerCase() : '';
}

function getExtBadgeInfo(name: string): { label: string; cls: string } {
  const ext = getFileExt(name);
  if (ext === 'pdf') return { label: 'PDF', cls: 'prog-ext-pdf' };
  if (ext === 'doc' || ext === 'docx') return { label: ext.toUpperCase(), cls: 'prog-ext-word' };
  if (ext === 'xls' || ext === 'xlsx') return { label: ext.toUpperCase(), cls: 'prog-ext-excel' };
  if (ext === 'png' || ext === 'jpg' || ext === 'jpeg') return { label: ext.toUpperCase(), cls: 'prog-ext-img' };
  return { label: (ext || 'DOC').toUpperCase().slice(0, 4), cls: 'prog-ext-other' };
}

function getProgramDocuments(p: any): ProgramaDocumento[] {
  if (!p) return [];
  if (Array.isArray(p.documentos) && p.documentos.length > 0) {
    return p.documentos;
  }
  if (p.archivo_url) {
    return [
      {
        id: '',
        programa_id: p.id,
        titulo: p.archivo_nombre || 'Documento Soporte',
        tipo_documento: 'Anexo / Soporte',
        archivo_url: p.archivo_url,
        archivo_nombre: p.archivo_nombre || 'Documento_Soporte.pdf',
        tamano_bytes: null,
        created_at: p.created_at || null,
      },
    ];
  }
  return [];
}

function appendValidatedFiles(current: File[], incoming: FileList | File[]): File[] {
  const next = [...current];
  const arr = Array.from(incoming || []);
  for (const file of arr) {
    const ext = getFileExt(file.name);
    if (!ALLOWED_EXTS.has(ext)) {
      showNotify(`Formato no permitido (${file.name}). Usa PDF, DOC, DOCX, XLS, XLSX, PNG o JPG.`, 'warning');
      continue;
    }
    if (file.size > MAX_FILE_BYTES) {
      showNotify(`"${file.name}" supera el límite de 25 MB.`, 'warning');
      continue;
    }
    const exists = next.some((f) => f.name === file.name && f.size === file.size);
    if (!exists) {
      next.push(file);
    }
  }
  return next;
}

function renderStagedQueue(
  queueEl: HTMLElement | null,
  labelEl: HTMLElement | null,
  files: File[],
  onRemove: (idx: number) => void
) {
  if (labelEl) {
    if (files.length === 0) {
      labelEl.textContent = 'Ningún archivo seleccionado';
      labelEl.style.color = 'var(--text-muted)';
      labelEl.style.fontWeight = '600';
    } else {
      labelEl.textContent = `${files.length} archivo${files.length === 1 ? '' : 's'} listo${files.length === 1 ? '' : 's'} para subir`;
      labelEl.style.color = 'var(--brand-primary-text)';
      labelEl.style.fontWeight = '750';
    }
  }
  if (!queueEl) return;

  if (files.length === 0) {
    queueEl.innerHTML = '';
    return;
  }

  queueEl.innerHTML = files
    .map(
      (f, idx) => `
      <div class="prog-staged-item">
        <span class="prog-staged-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
        <span class="prog-staged-size">${formatBytes(f.size)}</span>
        <button type="button" class="prog-staged-remove" data-remove-idx="${idx}" title="Quitar de la cola">&times;</button>
      </div>
    `
    )
    .join('');

  queueEl.querySelectorAll('.prog-staged-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-remove-idx'));
      if (!Number.isNaN(idx)) onRemove(idx);
    });
  });
}

let currentProgramasTab = 'historial';
let programasList: any[] = [];
let progSearchQuery = '';
let selectedProgram: any = null;
let selectedDetailFiles: File[] = [];
let selectedNewProgFiles: File[] = [];

export async function initProgramas() {
  const boardEl = document.querySelector<HTMLElement>('.programas-board');
  const canEdit = boardEl?.getAttribute('data-can-edit') === 'true';
  const container = document.getElementById('programas-tab-content');
  if (!container) return;

  const quickDocInput = document.getElementById('prog-quick-doc-input') as HTMLInputElement | null;
  let quickAttachTargetId = '';

  const searchInput = document.getElementById('programas-search-input') as HTMLInputElement | null;
  searchInput?.addEventListener('input', () => {
    progSearchQuery = (searchInput.value || '').toLowerCase().trim();
    renderProgramasTab(currentProgramasTab);
  });

  async function loadProgramas() {
    try {
      const res = await fetch(`/api/programas?_ts=${Date.now()}`, { method: 'GET', cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data?.success && Array.isArray(data.programas)) {
        programasList = data.programas;
      } else {
        throw new Error(data?.error || 'No se pudieron cargar los programas.');
      }
    } catch (err: any) {
      console.warn('Error cargando programas:', err);
      showNotify(err?.message || 'Error consultando programas académicos.', 'error');
    }
    updateCounts();
    renderProgramasTab(currentProgramasTab);
  }

  function updateCounts() {
    const hist = programasList.filter((p) => p.categoria === 'historial').length;
    const saces = programasList.filter((p) => p.categoria === 'saces').length;
    const acred = programasList.filter((p) => p.categoria === 'acreditacion').length;

    const elHist = document.getElementById('prog-count-total');
    const elSaces = document.getElementById('prog-count-saces');
    const elAcred = document.getElementById('prog-count-cna');

    if (elHist) elHist.textContent = String(hist);
    if (elSaces) elSaces.textContent = String(saces);
    if (elAcred) elAcred.textContent = String(acred);
  }

  function renderEmptyState(label: string) {
    if (!container) return;
    container.innerHTML = `
      <div style="text-align: center; padding: 48px 16px; color: var(--text-muted); background: var(--bg-surface-elevated); border-radius: var(--radius-md); border: 1px dashed var(--border-color);">
        <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="color: var(--verde-principal); margin-bottom: 8px;"><path d="M12 14l9-5-9-5-9 5 9 5zm0 0l6.16-3.422a12.083 12.083 0 0 1 .665 6.479A11.952 11.952 0 0 0 12 20.055a11.952 11.952 0 0 0-6.824-2.998 12.078 12.078 0 0 1 .665-6.479L12 14zm-4 6v-7.5l4-2.222"/></svg>
        <div style="font-weight: 700; color: var(--text-main); font-size: 1rem;">No hay ${escapeHtml(label)} registrados actualmente</div>
        <p style="font-size: 0.85rem; margin-top: 4px;">Utilice el botón superior para registrar un nuevo programa o trámite ante el MEN.</p>
      </div>
    `;
  }

  function renderProgramasTab(tabName = 'historial') {
    if (!container) return;
    currentProgramasTab = tabName;
    updateCounts();

    document.querySelectorAll('#programas-module-tabs .module-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-ptab') === tabName);
    });

    let items = programasList.filter((p) => p.categoria === tabName);
    if (progSearchQuery) {
      items = items.filter(
        (p) =>
          String(p.nombre || '').toLowerCase().includes(progSearchQuery) ||
          String(p.codigo_snies || '').toLowerCase().includes(progSearchQuery) ||
          String(p.resolucion_men || '').toLowerCase().includes(progSearchQuery) ||
          String(p.estado || '').toLowerCase().includes(progSearchQuery) ||
          String(p.nivel || '').toLowerCase().includes(progSearchQuery)
      );
    }

    if (items.length === 0) {
      const labels: Record<string, string> = {
        historial: 'programas académicos aprobados o negados',
        saces: 'procesos radicados ante SACES / MEN',
        acreditacion: 'procesos de acreditación CNA',
      };
      renderEmptyState(labels[tabName] || 'registros');
      return;
    }

    container.innerHTML = `
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; margin-top: 18px;">
        ${items
          .map((p) => {
            const docs = getProgramDocuments(p);
            const docCount = docs.length;
            return `
            <div 
              class="program-card" 
              data-id="${escapeHtml(p.id)}" 
              role="button" 
              tabindex="0"
              style="background: var(--bg-surface); border: 1px solid var(--border-color); border-radius: var(--radius-md); padding: 18px; display: flex; flex-direction: column; justify-content: space-between; cursor: pointer; transition: all 0.2s cubic-bezier(0.22, 1, 0.36, 1); box-shadow: 0 1px 3px rgba(0,0,0,0.05);"
              onmouseover="this.style.transform='translateY(-2px)'; this.style.boxShadow='0 8px 16px -4px rgba(0,0,0,0.1)';"
              onmouseout="this.style.transform='translateY(0)'; this.style.boxShadow='0 1px 3px rgba(0,0,0,0.05)';"
            >
              <div>
                <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px; gap: 6px;">
                  <span class="badge" style="background: var(--verde-suave-bg); color: var(--verde-principal); font-size: 0.70rem; font-weight: 700;">
                    ${escapeHtml(p.nivel || 'Pregrado')}
                  </span>
                  <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap; justify-content: flex-end;">
                    ${
                      docCount > 0
                        ? `
                      <span title="${docCount} documento${docCount === 1 ? '' : 's'} de soporte" style="font-size: 0.65rem; font-weight: 800; color: var(--badge-blue-text); background: var(--badge-blue-bg); border: 1px solid var(--badge-blue-border); padding: 2px 7px; border-radius: 999px; display: inline-flex; align-items: center; gap: 4px;">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                        ${docCount} ${docCount === 1 ? 'soporte' : 'soportes'}
                      </span>
                    `
                        : ''
                    }
                    <span style="font-size: 0.68rem; font-weight: 700; color: var(--badge-green-text); background: var(--badge-green-bg); padding: 2px 8px; border-radius: 4px;">
                      ${escapeHtml(p.estado || 'Activo')}
                    </span>
                  </div>
                </div>

                <h4 style="font-size: 1.05rem; font-weight: 800; color: var(--text-main); margin: 0 0 6px 0; line-height: 1.35;">
                  ${escapeHtml(p.nombre)}
                </h4>

                ${
                  p.facultad
                    ? `<div style="font-size: 0.76rem; color: var(--text-muted); margin-bottom: 8px;">${escapeHtml(p.facultad)}</div>`
                    : ''
                }

                <div style="background: var(--bg-surface-elevated); padding: 10px 12px; border-radius: 6px; font-size: 0.78rem; display: flex; flex-direction: column; gap: 4px; border: 1px solid var(--border-subtle);">
                  ${p.codigo_snies ? `<div><strong>SNIES:</strong> <span style="font-family: monospace;">${escapeHtml(p.codigo_snies)}</span></div>` : ''}
                  ${p.resolucion_men ? `<div><strong>Acto / Radicado:</strong> ${escapeHtml(p.resolucion_men)}</div>` : ''}
                  ${p.fecha_resolucion ? `<div><strong>Fecha:</strong> ${escapeHtml(p.fecha_resolucion)}</div>` : ''}
                </div>
              </div>

              <div class="prog-card-footer">
                <div class="prog-card-doc-group">
                  ${
                    docCount > 0 && docs[0]?.archivo_url
                      ? `
                        <a href="${escapeHtml(docs[0].archivo_url)}" target="_blank" rel="noopener noreferrer" class="prog-card-btn prog-card-btn-ver btn-prog-card-action">
                          <span>Ver PDF${docCount > 1 ? ` (${docCount})` : ''}</span>
                        </a>
                        <a href="${escapeHtml(docs[0].archivo_url)}" download="${escapeHtml(docs[0].archivo_nombre || 'Soporte.pdf')}" target="_blank" rel="noopener noreferrer" class="prog-card-btn prog-card-btn-dl btn-prog-card-action">
                          <span>Descargar</span>
                        </a>
                      `
                      : `
                        <span class="prog-card-sin-pdf">Sin PDF</span>
                        ${
                          canEdit
                            ? `<button type="button" class="prog-card-btn prog-card-btn-attach btn-prog-quick-attach btn-prog-card-action" data-id="${escapeHtml(p.id)}">Adjuntar PDF</button>`
                            : ''
                        }
                      `
                  }
                </div>
                <div class="prog-card-doc-group">
                  ${
                    canEdit
                      ? `<button type="button" class="prog-card-btn prog-card-btn-edit btn-prog-edit-card btn-prog-card-action" data-id="${escapeHtml(p.id)}">Editar</button>`
                      : ''
                  }
                </div>
              </div>
            </div>
          `;
          })
          .join('')}
      </div>
    `;

    container.querySelectorAll('.btn-prog-card-action').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
      });
    });

    container.querySelectorAll<HTMLButtonElement>('.btn-prog-edit-card').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const progId = btn.getAttribute('data-id') || '';
        const prog = programasList.find((p) => p.id === progId);
        if (prog) openEditModal(prog);
      });
    });

    container.querySelectorAll<HTMLButtonElement>('.btn-prog-quick-attach').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        quickAttachTargetId = btn.getAttribute('data-id') || '';
        if (quickDocInput && quickAttachTargetId) {
          quickDocInput.value = '';
          quickDocInput.click();
        }
      });
    });

    container.querySelectorAll('.program-card').forEach((card) => {
      card.addEventListener('click', () => {
        const progId = card.getAttribute('data-id');
        const prog = programasList.find((p) => p.id === progId);
        if (prog) openDetailModal(prog);
      });
    });
  }

  quickDocInput?.addEventListener('change', async () => {
    const files = quickDocInput.files;
    const targetId = quickAttachTargetId;
    quickDocInput.value = '';
    quickAttachTargetId = '';
    if (!targetId || !files || files.length === 0) return;

    const validFiles = appendValidatedFiles([], files);
    if (validFiles.length === 0) return;

    const btn = container?.querySelector<HTMLButtonElement>(`.btn-prog-quick-attach[data-id="${CSS.escape(targetId)}"]`);
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Subiendo...';
    }

    try {
      const fd = new FormData();
      fd.append('programa_id', targetId);
      fd.append('tipo_documento', 'Resolución MEN');
      for (const f of validFiles) {
        fd.append('archivos', f);
      }

      const res = await fetch('/api/programas/documentos', {
        method: 'POST',
        body: fd,
      });
      const payload = await res.json();
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || 'Error subiendo documento del programa.');
      }

      showNotify(`Documento(s) adjuntado(s) exitosamente.`, 'success');
      await loadProgramas();
    } catch (err: any) {
      showNotify(err?.message || 'Error al adjuntar documento.', 'error');
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Adjuntar PDF';
      }
    }
  });

  document.querySelectorAll('#programas-module-tabs .module-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ptab = btn.getAttribute('data-ptab') || 'historial';
      renderProgramasTab(ptab);
    });
  });

  // Referencias Modal Detalle
  const detailModal = document.getElementById('detail-programa-modal');
  const closeDetailBtn = document.getElementById('btn-close-detail-modal');
  const closeDetailBottomBtn = document.getElementById('btn-detail-close');
  const deleteBtn = document.getElementById('btn-detail-delete-prog') as HTMLButtonElement | null;
  const uploadDocBtn = document.getElementById('btn-detail-upload-doc') as HTMLButtonElement | null;
  const detailFileInput = document.getElementById('detail-upload-file-input') as HTMLInputElement | null;
  const detailBrowseBtn = document.getElementById('btn-detail-browse-files');
  const detailDropzone = document.getElementById('detail-upload-dropzone');
  const detailQueueEl = document.getElementById('detail-upload-queue');
  const detailFileLabel = document.getElementById('detail-upload-file-label');
  const detailTipoDocSelect = document.getElementById('detail-upload-tipo-doc') as HTMLSelectElement | null;

  function syncDetailQueueUI() {
    renderStagedQueue(detailQueueEl, detailFileLabel, selectedDetailFiles, (idx) => {
      selectedDetailFiles.splice(idx, 1);
      syncDetailQueueUI();
    });
  }

  detailBrowseBtn?.addEventListener('click', () => detailFileInput?.click());

  detailFileInput?.addEventListener('change', () => {
    if (detailFileInput.files && detailFileInput.files.length > 0) {
      selectedDetailFiles = appendValidatedFiles(selectedDetailFiles, detailFileInput.files);
      detailFileInput.value = '';
      syncDetailQueueUI();
    }
  });

  if (detailDropzone) {
    detailDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      detailDropzone.classList.add('drag-over');
    });
    detailDropzone.addEventListener('dragleave', () => {
      detailDropzone.classList.remove('drag-over');
    });
    detailDropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      detailDropzone.classList.remove('drag-over');
      if (e.dataTransfer?.files?.length) {
        selectedDetailFiles = appendValidatedFiles(selectedDetailFiles, e.dataTransfer.files);
        syncDetailQueueUI();
      }
    });
  }

  function renderDetailDocuments(prog: any) {
    const docContainer = document.getElementById('detail-document-container');
    const docsCountEl = document.getElementById('detail-docs-count');
    const detailUploadBox = document.querySelector<HTMLElement>('#detail-programa-modal .prog-upload-box');
    const docs = getProgramDocuments(prog);

    if (docsCountEl) docsCountEl.textContent = String(docs.length);
    if (detailUploadBox) {
      detailUploadBox.style.display = docs.length === 0 && canEdit ? 'flex' : 'none';
    }
    if (!docContainer) return;

    if (docs.length === 0) {
      docContainer.innerHTML = `
        <div class="prog-doc-empty">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink:0;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          <div>Este programa aún no tiene documentos de soporte adjuntos en el expediente digital.</div>
        </div>
      `;
      return;
    }

    docContainer.innerHTML = docs
      .map((doc) => {
        const badge = getExtBadgeInfo(doc.archivo_nombre);
        const dateStr = doc.created_at ? new Date(doc.created_at).toLocaleDateString('es-CO') : 'Histórico';
        const sizeStr = formatBytes(doc.tamano_bytes);

        return `
          <div class="prog-doc-row">
            <div class="prog-doc-main">
              <span class="prog-ext-badge ${badge.cls}">${escapeHtml(badge.label)}</span>
              <div class="prog-doc-meta">
                <div class="prog-doc-name" title="${escapeHtml(doc.archivo_nombre)}">${escapeHtml(doc.archivo_nombre)}</div>
                <div class="prog-doc-sub">
                  <span class="prog-doc-type-chip">${escapeHtml(doc.tipo_documento || 'Anexo / Soporte')}</span>
                  <span>${escapeHtml(dateStr)}</span>
                  ${doc.tamano_bytes ? `<span>· ${escapeHtml(sizeStr)}</span>` : ''}
                </div>
              </div>
            </div>
            <div class="prog-doc-actions">
              <a
                href="${escapeHtml(doc.archivo_url)}"
                target="_blank"
                rel="noopener noreferrer"
                class="prog-doc-btn prog-doc-btn-view"
                title="Abrir documento en nueva pestaña"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                <span>Ver</span>
              </a>
              <a
                href="${escapeHtml(doc.archivo_url)}"
                download="${escapeHtml(doc.archivo_nombre)}"
                target="_blank"
                rel="noopener noreferrer"
                class="prog-doc-btn prog-doc-btn-dl"
                title="Descargar soporte"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                <span>Descargar</span>
              </a>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function closeDetail() {
    if (detailModal) {
      detailModal.style.display = 'none';
      selectedProgram = null;
      selectedDetailFiles = [];
      syncDetailQueueUI();
    }
  }

  closeDetailBtn?.addEventListener('click', closeDetail);
  closeDetailBottomBtn?.addEventListener('click', closeDetail);

  function openDetailModal(prog: any) {
    selectedProgram = prog;
    if (!detailModal) return;

    const titleEl = document.getElementById('modal-detail-prog-title');
    const nivelEl = document.getElementById('modal-detail-prog-nivel');
    const sniesEl = document.getElementById('detail-snies');
    const facEl = document.getElementById('detail-facultad');
    const resEl = document.getElementById('detail-resolucion');
    const fechaEl = document.getElementById('detail-fecha');
    const vigEl = document.getElementById('detail-vigencia');

    if (titleEl) titleEl.textContent = prog.nombre || 'Programa Académico';
    if (nivelEl)
      nivelEl.textContent = `${prog.nivel || 'Pregrado Universitario'} — ${String(prog.categoria || 'HISTORIAL').toUpperCase()}`;
    if (sniesEl) sniesEl.textContent = prog.codigo_snies || 'N/A';
    if (facEl) facEl.textContent = prog.facultad || 'No especificada';
    if (resEl) resEl.textContent = prog.resolucion_men || 'En trámite / No registrada';
    if (fechaEl) fechaEl.textContent = prog.fecha_resolucion || 'Sin fecha de expedición';
    if (vigEl) vigEl.textContent = `${prog.vigencia_anos || 7} Años`;

    renderDetailDocuments(prog);
    if (detailFileInput) detailFileInput.value = '';
    selectedDetailFiles = [];
    syncDetailQueueUI();

    detailModal.style.display = 'flex';
  }

  // Subida múltiple desde el modal de detalle
  uploadDocBtn?.addEventListener('click', async () => {
    if (!selectedProgram) return;
    if (selectedDetailFiles.length === 0) {
      showNotify('Selecciona o arrastra al menos un archivo para subir.', 'warning');
      return;
    }

    uploadDocBtn.disabled = true;
    const origHtml = uploadDocBtn.innerHTML;
    uploadDocBtn.textContent = `Subiendo (${selectedDetailFiles.length})...`;

    try {
      const fd = new FormData();
      fd.append('programa_id', selectedProgram.id);
      fd.append('tipo_documento', detailTipoDocSelect?.value || 'Anexo / Soporte');
      for (const file of selectedDetailFiles) {
        fd.append('archivos', file);
      }

      const res = await fetch('/api/programas/documentos', {
        method: 'POST',
        body: fd,
      });
      const payload = await res.json();
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || 'Error subiendo los documentos.');
      }

      const countUploaded = Array.isArray(payload.documentos) ? payload.documentos.length : selectedDetailFiles.length;
      showNotify(
        `${countUploaded} documento${countUploaded === 1 ? '' : 's'} adjuntado${countUploaded === 1 ? '' : 's'} al expediente.`,
        'success'
      );

      const progId = selectedProgram.id;
      selectedDetailFiles = [];
      syncDetailQueueUI();
      await loadProgramas();
      const updatedProg = programasList.find((p) => p.id === progId);
      if (updatedProg) openDetailModal(updatedProg);
    } catch (err: any) {
      console.error('Error subiendo documentos:', err);
      showNotify(err?.message || 'Error al subir documentos.', 'error');
    } finally {
      uploadDocBtn.disabled = false;
      uploadDocBtn.innerHTML = origHtml;
    }
  });

  // Eliminar programa académico completo
  deleteBtn?.addEventListener('click', async () => {
    if (!selectedProgram) return;
    const confirmDelete = window.confirm(
      `¿Está seguro de eliminar formalmente el programa académico "${selectedProgram.nombre}"?\n\nEsta acción eliminará el registro institucional y todos sus documentos asociados.`
    );
    if (!confirmDelete) return;

    deleteBtn.disabled = true;
    const origHtml = deleteBtn.innerHTML;
    deleteBtn.textContent = 'Eliminando...';

    try {
      const res = await fetch('/api/programas', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: selectedProgram.id }),
      });
      const payload = await res.json();
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || 'No se pudo eliminar el programa.');
      }

      showNotify(`Programa "${selectedProgram.nombre}" eliminado correctamente.`, 'success');
      closeDetail();
      await loadProgramas();
    } catch (err: any) {
      console.error('Error eliminando programa:', err);
      showNotify(err?.message || 'Error al eliminar el programa.', 'error');
    } finally {
      deleteBtn.disabled = false;
      deleteBtn.innerHTML = origHtml;
    }
  });

  // Modal para Nuevo / Editar Programa Académico
  const modal = document.getElementById('new-programa-modal');
  const openBtn = document.getElementById('btn-open-programa-modal');
  const closeBtn = document.getElementById('btn-close-new-prog-modal');
  const cancelBtn = document.getElementById('btn-cancel-new-prog');
  const form = document.getElementById('form-new-programa') as HTMLFormElement | null;
  const submitBtn = document.getElementById('btn-submit-prog') as HTMLButtonElement | null;
  const editIdInput = document.getElementById('new-prog-edit-id') as HTMLInputElement | null;
  const progModalTitle = document.getElementById('prog-modal-title');
  const editCurrentDocsWrap = document.getElementById('prog-edit-current-docs-wrap');
  const editCurrentDocsEl = document.getElementById('prog-edit-current-docs');
  const newProgFileInput = document.getElementById('new-prog-archivo') as HTMLInputElement | null;
  const newProgBrowseBtn = document.getElementById('btn-new-prog-files');
  const newProgQueueEl = document.getElementById('new-prog-queue');
  const newProgFileLabel = document.getElementById('new-prog-archivo-label');
  const newProgTipoDoc = document.getElementById('new-prog-tipo-doc') as HTMLSelectElement | null;

  function renderEditModalCurrentDocs(prog: any | null) {
    if (!editCurrentDocsWrap || !editCurrentDocsEl) return;
    const docs = prog ? getProgramDocuments(prog) : [];
    if (!prog || docs.length === 0) {
      editCurrentDocsWrap.style.display = 'none';
      editCurrentDocsEl.innerHTML = '';
      return;
    }

    editCurrentDocsWrap.style.display = 'flex';
    editCurrentDocsEl.innerHTML = docs
      .map(
        (doc) => `
        <div class="prog-doc-row">
          <div class="prog-doc-main">
            <div class="prog-doc-meta">
              <div class="prog-doc-name" title="${escapeHtml(doc.archivo_nombre)}">${escapeHtml(doc.archivo_nombre)}</div>
              <div class="prog-doc-sub">
                <span class="prog-doc-type-chip">${escapeHtml(doc.tipo_documento || 'Soporte')}</span>
              </div>
            </div>
          </div>
          <div class="prog-doc-actions">
            <a href="${escapeHtml(doc.archivo_url)}" target="_blank" rel="noopener noreferrer" class="prog-doc-btn prog-doc-btn-dl">Ver PDF &nearr;</a>
            <button
              type="button"
              class="prog-doc-btn prog-doc-btn-del btn-prog-edit-del-doc"
              data-doc-id="${escapeHtml(doc.id || `legacy-${prog.id}`)}"
              data-prog-id="${escapeHtml(prog.id)}"
              data-doc-name="${escapeHtml(doc.archivo_nombre)}"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
              <span>Eliminar PDF</span>
            </button>
          </div>
        </div>
      `
      )
      .join('');

    editCurrentDocsEl.querySelectorAll<HTMLButtonElement>('.btn-prog-edit-del-doc').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const docId = btn.getAttribute('data-doc-id') || '';
        const progId = btn.getAttribute('data-prog-id') || '';
        const docName = btn.getAttribute('data-doc-name') || 'este documento';
        if (!docId || !progId) return;

        const ok = window.confirm(
          `¿Está seguro de eliminar el archivo "${docName}"? Podrá adjuntar uno nuevo de inmediato o guardar sin PDF.`
        );
        if (!ok) return;

        btn.disabled = true;
        btn.textContent = 'Eliminando...';

        try {
          const res = await fetch('/api/programas/documentos', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: docId, programa_id: progId }),
          });
          const payload = await res.json();
          if (!res.ok || !payload?.success) {
            throw new Error(payload?.error || 'No se pudo eliminar el PDF.');
          }

          await loadProgramas();
          const refreshed = programasList.find((p) => String(p.id) === progId);
          renderEditModalCurrentDocs(refreshed || null);
          showNotify(`Archivo "${docName}" eliminado. Ahora puede subir otro soporte si lo desea.`, 'success');
        } catch (err: any) {
          showNotify(err?.message || 'Error al eliminar PDF.', 'error');
          btn.disabled = false;
          btn.textContent = 'Eliminar PDF';
        }
      });
    });
  }

  function syncNewProgQueueUI() {
    renderStagedQueue(newProgQueueEl, newProgFileLabel, selectedNewProgFiles, (idx) => {
      selectedNewProgFiles.splice(idx, 1);
      syncNewProgQueueUI();
    });
  }

  newProgBrowseBtn?.addEventListener('click', () => newProgFileInput?.click());

  newProgFileInput?.addEventListener('change', () => {
    if (newProgFileInput.files && newProgFileInput.files.length > 0) {
      selectedNewProgFiles = appendValidatedFiles(selectedNewProgFiles, newProgFileInput.files);
      newProgFileInput.value = '';
      syncNewProgQueueUI();
    }
  });

  function openCreateModal() {
    form?.reset();
    if (editIdInput) editIdInput.value = '';
    if (progModalTitle) progModalTitle.textContent = 'Registrar Programa Académico / Trámite MEN';
    if (submitBtn) submitBtn.textContent = 'Guardar Programa';
    selectedNewProgFiles = [];
    syncNewProgQueueUI();
    renderEditModalCurrentDocs(null);
    if (modal) {
      modal.classList.add('open');
      modal.style.display = 'flex';
    }
  }

  function openEditModal(prog: any) {
    form?.reset();
    if (editIdInput) editIdInput.value = String(prog.id || '');
    if (progModalTitle) progModalTitle.textContent = `Editar Programa · ${prog.nombre || ''}`;
    if (submitBtn) submitBtn.textContent = 'Guardar Cambios';

    const catEl = document.getElementById('new-prog-categoria') as HTMLSelectElement | null;
    const nivEl = document.getElementById('new-prog-nivel') as HTMLSelectElement | null;
    const nomEl = document.getElementById('new-prog-nombre') as HTMLInputElement | null;
    const sniesEl = document.getElementById('new-prog-snies') as HTMLInputElement | null;
    const facEl = document.getElementById('new-prog-facultad') as HTMLInputElement | null;
    const resEl = document.getElementById('new-prog-resolucion') as HTMLInputElement | null;
    const fechaEl = document.getElementById('new-prog-fecha') as HTMLInputElement | null;

    if (catEl && prog.categoria) catEl.value = prog.categoria;
    if (nivEl && prog.nivel) nivEl.value = prog.nivel;
    if (nomEl) nomEl.value = prog.nombre || '';
    if (sniesEl) sniesEl.value = prog.codigo_snies || '';
    if (facEl) facEl.value = prog.facultad || '';
    if (resEl) resEl.value = prog.resolucion_men || '';
    if (fechaEl) fechaEl.value = prog.fecha_resolucion || '';

    selectedNewProgFiles = [];
    syncNewProgQueueUI();
    renderEditModalCurrentDocs(prog);

    if (modal) {
      modal.classList.add('open');
      modal.style.display = 'flex';
    }
  }

  openBtn?.addEventListener('click', openCreateModal);

  const closeModal = () => {
    if (modal) {
      modal.classList.remove('open');
      modal.style.display = 'none';
    }
    if (editIdInput) editIdInput.value = '';
    selectedNewProgFiles = [];
    syncNewProgQueueUI();
    renderEditModalCurrentDocs(null);
  };

  closeBtn?.addEventListener('click', closeModal);
  cancelBtn?.addEventListener('click', closeModal);

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = (editIdInput?.value || '').trim();
    const categoria = (document.getElementById('new-prog-categoria') as HTMLSelectElement).value;
    const nivel = (document.getElementById('new-prog-nivel') as HTMLSelectElement).value;
    const nombre = (document.getElementById('new-prog-nombre') as HTMLInputElement).value.trim();
    const snies = (document.getElementById('new-prog-snies') as HTMLInputElement).value.trim();
    const facultad = (document.getElementById('new-prog-facultad') as HTMLInputElement).value.trim();
    const resolucion = (document.getElementById('new-prog-resolucion') as HTMLInputElement).value.trim();
    const fecha = (document.getElementById('new-prog-fecha') as HTMLInputElement).value;

    if (!nombre) {
      showNotify('Ingresa el nombre del programa académico.', 'warning');
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Guardando...';
    }

    try {
      const fd = new FormData();
      if (editId) fd.append('id', editId);
      fd.append('categoria', categoria);
      fd.append('nivel', nivel);
      fd.append('nombre', nombre);
      fd.append('codigo_snies', snies);
      fd.append('facultad', facultad);
      fd.append('resolucion_men', resolucion);
      fd.append('fecha_resolucion', fecha);
      fd.append('tipo_documento', newProgTipoDoc?.value || 'Resolución MEN');
      for (const file of selectedNewProgFiles) {
        fd.append('archivos', file);
      }

      const res = await fetch('/api/programas', {
        method: editId ? 'PUT' : 'POST',
        body: fd,
      });
      const payload = await res.json();
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || 'No se pudo guardar el programa académico.');
      }

      showNotify(
        editId ? `Programa "${nombre}" actualizado exitosamente.` : `Programa "${nombre}" registrado exitosamente.`,
        'success'
      );
      form.reset();
      closeModal();
      await loadProgramas();
    } catch (err: any) {
      console.error('Error guardando programa académico:', err);
      showNotify(err?.message || 'Error al guardar el programa académico.', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = editIdInput?.value ? 'Guardar Cambios' : 'Guardar Programa';
      }
    }
  });

  initExcelImportModal({
    moduleKey: 'programas_academicos',
    endpoint: '/api/programas/importar',
    modalId: 'excel-import-programas-modal',
    openBtnId: 'btn-open-excel-programas',
    reloadAfterImport: false,
    onImported: async () => {
      await loadProgramas();
    },
  });

  await loadProgramas();
}
