// src/scripts/juzgamiento.ts
// Lógica de cliente para Fase de Juzgamiento y Régimen Disciplinario vía /api/juzgamiento

let currentStageFilter = 'all';
let procesosList: any[] = [];
let juzgSearchQuery = '';
let selectedNewFile: File | null = null;
let selectedProceso: any = null;

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const ALLOWED_EXTS = new Set(['pdf', 'docx', 'doc', 'png', 'jpg', 'jpeg']);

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

function getFileExt(name: string): string {
  const clean = String(name || '').split('?')[0] || '';
  const idx = clean.lastIndexOf('.');
  return idx >= 0 ? clean.slice(idx + 1).toLowerCase() : '';
}

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return 'Archivo oficial';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function validateFile(file?: File | null): file is File {
  if (!file) return false;
  const ext = getFileExt(file.name);
  if (!ALLOWED_EXTS.has(ext)) {
    showNotify(`Formato no permitido (${file.name}). Usa PDF, DOCX, DOC, PNG o JPG.`, 'warning');
    return false;
  }
  if (file.size > MAX_FILE_BYTES) {
    showNotify(`El archivo "${file.name}" supera el máximo permitido de 25 MB.`, 'warning');
    return false;
  }
  return true;
}

function computeTermDisplay(c: any): { text: string; isUrgent: boolean } {
  const dias = Number(c?.dias_restantes);
  const estadoStr = String(c?.estado || 'En Términos');
  const isVencido = estadoStr.toLowerCase().includes('vencid') || (Number.isFinite(dias) && dias < 0);
  const isUrgent = isVencido || (Number.isFinite(dias) && dias <= 7 && dias >= 0);

  if (Number.isFinite(dias) && dias > 0) {
    return { text: `${dias} días restantes`, isUrgent };
  }
  if (Number.isFinite(dias) && dias === 0) {
    return { text: 'Vence hoy', isUrgent: true };
  }
  if (isVencido && !estadoStr.toLowerCase().includes('vencid')) {
    return { text: 'Vencido', isUrgent: true };
  }
  return { text: estadoStr, isUrgent };
}

export async function initJuzgamiento() {
  const tbody = document.getElementById('juzgamiento-table-body');
  const stageTabs = document.querySelectorAll('#juzgamiento-module-tabs .module-tab-btn');
  const searchInput = document.getElementById('juzgamiento-search-input') as HTMLInputElement | null;

  searchInput?.addEventListener('input', () => {
    juzgSearchQuery = (searchInput.value || '').toLowerCase().trim();
    renderTable();
  });

  async function loadProcesos() {
    try {
      const res = await fetch(`/api/juzgamiento?_ts=${Date.now()}`, { method: 'GET', cache: 'no-store' });
      const payload = await res.json();
      if (res.ok && payload?.success && Array.isArray(payload.procesos)) {
        procesosList = payload.procesos;
      } else {
        throw new Error(payload?.error || 'Error cargando procesos disciplinarios.');
      }
    } catch (err: any) {
      console.warn('Error cargando procesos disciplinarios:', err);
      showNotify(err?.message || 'Error consultando expedientes disciplinarios.', 'error');
    }
    updateCounts();
    renderTable();
  }

  function updateCounts() {
    const total = procesosList.length;
    const autos = procesosList.filter(
      (c) => c.tipo_acto && String(c.tipo_acto).toLowerCase().includes('auto')
    ).length;
    const apelaciones = procesosList.filter(
      (c) =>
        c.tipo_acto &&
        (String(c.tipo_acto).toLowerCase().includes('apelación') ||
          (c.etapa_procesal && String(c.etapa_procesal).toLowerCase().includes('segunda')))
    ).length;

    const elAll = document.getElementById('juzg-count-all');
    const elAutos = document.getElementById('juzg-count-autos');
    const elApel = document.getElementById('juzg-count-apelaciones');

    if (elAll) elAll.textContent = String(total);
    if (elAutos) elAutos.textContent = String(autos);
    if (elApel) elApel.textContent = String(apelaciones);
  }

  function renderTable() {
    if (!tbody) return;
    tbody.innerHTML = '';

    const q = juzgSearchQuery.toLowerCase().trim();
    const filtered = procesosList.filter((c) => {
      let matchesStage = true;
      if (currentStageFilter === 'autos') {
        matchesStage = Boolean(c.tipo_acto && String(c.tipo_acto).toLowerCase().includes('auto'));
      } else if (currentStageFilter === 'apelaciones') {
        matchesStage = Boolean(
          c.tipo_acto &&
            (String(c.tipo_acto).toLowerCase().includes('apelación') ||
              (c.etapa_procesal && String(c.etapa_procesal).toLowerCase().includes('segunda')))
        );
      }

      const text = [
        c.radicado,
        c.implicado,
        c.cargo,
        c.conducta,
        c.etapa_procesal,
        c.tipo_acto,
        c.segunda_instancia,
      ]
        .map((v) => String(v || ''))
        .join(' ')
        .toLowerCase();

      return matchesStage && (!q || text.includes(q));
    });

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; padding: 42px 16px; color: var(--text-muted);">
            <div style="font-weight: 700; color: var(--text-main); font-size: 0.95rem; margin-bottom: 4px;">No se registran expedientes disciplinarios activos</div>
            <p style="font-size: 0.82rem; margin: 0;">Utilice el botón superior para radicar el primer auto o pieza procesal disciplinaria.</p>
          </td>
        </tr>
      `;
      return;
    }

    filtered.forEach((c) => {
      const tr = document.createElement('tr');
      const term = computeTermDisplay(c);

      tr.innerHTML = `
        <td>
          <div class="juzg-implicado-name">${escapeHtml(c.implicado || '')}</div>
          <div class="juzg-implicado-cargo">${escapeHtml(c.cargo || 'Funcionario')}</div>
          <span class="juzg-radicado-chip">${escapeHtml(c.radicado || '')}</span>
        </td>
        <td>
          <span class="juzg-badge juzg-badge-acto">${escapeHtml(c.tipo_acto || '')}</span>
        </td>
        <td>
          <div class="juzg-conducta-text">${escapeHtml(c.conducta || 'Sin descripción adicional')}</div>
        </td>
        <td>
          <div class="juzg-etapa-title">${escapeHtml(c.etapa_procesal || '')}</div>
          <div class="juzg-instancia-sub">${escapeHtml(c.segunda_instancia || 'CSU / Rectoría')}</div>
        </td>
        <td>
          <span class="juzg-fecha-text">${escapeHtml(c.fecha_notificacion || 'Pendiente')}</span>
        </td>
        <td>
          <span class="juzg-term-badge ${term.isUrgent ? 'juzg-badge-urgent' : 'juzg-badge-ok'}">${escapeHtml(term.text)}</span>
        </td>
        <td>
          <button type="button" class="btn-view-expediente" data-id="${escapeHtml(c.id)}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
            <span>Ver Expediente</span>
          </button>
        </td>
      `;
      tbody.appendChild(tr);
    });

    tbody.querySelectorAll<HTMLButtonElement>('.btn-view-expediente').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id') || '';
        const proc = procesosList.find((p) => p.id === id);
        if (proc) {
          openDetailModal(proc);
        }
      });
    });
  }

  stageTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      stageTabs.forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      currentStageFilter = tab.getAttribute('data-jstage') || 'all';
      renderTable();
    });
  });

  // ------------------------------------------------------------------
  // Modal: Ficha del Expediente Disciplinario
  // ------------------------------------------------------------------
  const detailModal = document.getElementById('detail-juzgamiento-modal');
  const closeDetailBtn = document.getElementById('btn-close-detail-juzg');
  const closeDetailFooterBtn = document.getElementById('btn-detail-close-footer');
  const deleteDetailBtn = document.getElementById('btn-detail-delete-juzg') as HTMLButtonElement | null;
  const detailDocInput = document.getElementById('detail-juzg-doc-input') as HTMLInputElement | null;

  function renderDetailDocSlot(proc: any) {
    const slot = document.getElementById('detail-juzg-doc-slot');
    if (!slot) return;

    if (proc.archivo_url) {
      const fileName = proc.archivo_nombre || `Soporte_${proc.radicado || proc.id}.pdf`;
      const sizeStr = formatBytes(proc.archivo_tamano);
      slot.innerHTML = `
        <div class="juzg-doc-filled">
          <div class="juzg-doc-filled-main">
            <div class="juzg-doc-icon-box">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            </div>
            <div class="juzg-doc-meta">
              <div class="juzg-doc-filename" title="${escapeHtml(fileName)}">${escapeHtml(fileName)}</div>
              <div class="juzg-doc-filesize">${escapeHtml(sizeStr)} · Soporte custodiado</div>
            </div>
          </div>
          <div class="juzg-doc-actions">
            <a
              href="${escapeHtml(proc.archivo_url)}"
              target="_blank"
              rel="noopener noreferrer"
              class="juzg-doc-btn juzg-doc-btn-ver"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              <span>Ver</span>
            </a>
            <a
              href="${escapeHtml(proc.archivo_url)}"
              download="${escapeHtml(fileName)}"
              target="_blank"
              rel="noopener noreferrer"
              class="juzg-doc-btn juzg-doc-btn-dl"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              <span>Descargar</span>
            </a>
          </div>
        </div>
        <button type="button" class="juzg-doc-replace-link" id="btn-detail-replace-doc">
          Reemplazar documento
        </button>
      `;

      document.getElementById('btn-detail-replace-doc')?.addEventListener('click', () => {
        detailDocInput?.click();
      });
    } else {
      slot.innerHTML = `
        <div class="juzg-doc-empty-box">
          <div class="juzg-doc-empty-text">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            <span>Sin documento soporte adjunto</span>
          </div>
          <button type="button" class="juzg-doc-attach-btn" id="btn-detail-attach-doc">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            <span>Adjuntar Documento (Opcional)</span>
          </button>
        </div>
      `;

      document.getElementById('btn-detail-attach-doc')?.addEventListener('click', () => {
        detailDocInput?.click();
      });
    }
  }

  function openDetailModal(proc: any) {
    selectedProceso = proc;
    if (!detailModal) return;

    const radBadge = document.getElementById('detail-juzg-radicado');
    const termBadge = document.getElementById('detail-juzg-term-badge');
    const impTitle = document.getElementById('detail-juzg-implicado');
    const cargoSub = document.getElementById('detail-juzg-cargo');
    const tipoEl = document.getElementById('detail-juzg-tipo');
    const etapaEl = document.getElementById('detail-juzg-etapa');
    const instEl = document.getElementById('detail-juzg-instancia');
    const fechaEl = document.getElementById('detail-juzg-fecha');
    const condEl = document.getElementById('detail-juzg-conducta');

    const term = computeTermDisplay(proc);
    if (radBadge) radBadge.textContent = `RAD. ${proc.radicado || '--'}`;
    if (termBadge) {
      termBadge.textContent = term.text;
      termBadge.classList.toggle('is-urgent', term.isUrgent);
    }
    if (impTitle) impTitle.textContent = proc.implicado || 'Sin nombre registrado';
    if (cargoSub) cargoSub.textContent = proc.cargo || 'Funcionario / Sin cargo especificado';
    if (tipoEl) tipoEl.textContent = proc.tipo_acto || '--';
    if (etapaEl) etapaEl.textContent = proc.etapa_procesal || '--';
    if (instEl) instEl.textContent = proc.segunda_instancia || 'Consejo Superior / Rectoría';
    if (fechaEl) fechaEl.textContent = proc.fecha_notificacion || 'Pendiente';
    if (condEl) condEl.textContent = proc.conducta || 'Sin descripción adicional registrada.';

    renderDetailDocSlot(proc);
    if (detailDocInput) detailDocInput.value = '';
    detailModal.style.display = 'flex';
  }

  function closeDetailModal() {
    if (detailModal) {
      detailModal.style.display = 'none';
    }
    selectedProceso = null;
  }

  closeDetailBtn?.addEventListener('click', closeDetailModal);
  closeDetailFooterBtn?.addEventListener('click', closeDetailModal);

  detailDocInput?.addEventListener('change', async () => {
    const file = detailDocInput.files?.[0];
    detailDocInput.value = '';
    if (!selectedProceso || !validateFile(file)) return;

    const procId = selectedProceso.id;
    const attachBtn = document.getElementById('btn-detail-attach-doc') as HTMLButtonElement | null;
    const replaceBtn = document.getElementById('btn-detail-replace-doc') as HTMLButtonElement | null;
    if (attachBtn) {
      attachBtn.disabled = true;
      attachBtn.textContent = 'Subiendo...';
    }
    if (replaceBtn) {
      replaceBtn.disabled = true;
      replaceBtn.textContent = 'Reemplazando...';
    }

    try {
      const fd = new FormData();
      fd.append('id', procId);
      fd.append('archivo', file);

      const res = await fetch('/api/juzgamiento', {
        method: 'PATCH',
        body: fd,
      });
      const payload = await res.json();
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || 'Error subiendo documento del expediente.');
      }

      showNotify(`Documento "${file.name}" guardado en el expediente.`, 'success');
      await loadProcesos();
      const updated = procesosList.find((p) => p.id === procId);
      if (updated) {
        openDetailModal(updated);
      }
    } catch (err: any) {
      console.error('Error adjuntando documento en juzgamiento:', err);
      showNotify(err?.message || 'Error al adjuntar el documento.', 'error');
      if (selectedProceso) renderDetailDocSlot(selectedProceso);
    }
  });

  deleteDetailBtn?.addEventListener('click', async () => {
    if (!selectedProceso) return;
    const ok = window.confirm(
      `¿Está seguro de eliminar el expediente disciplinario "${selectedProceso.radicado}" (${selectedProceso.implicado})?\n\nEsta acción eliminará el registro y su soporte adjunto.`
    );
    if (!ok) return;

    deleteDetailBtn.disabled = true;
    const origHtml = deleteDetailBtn.innerHTML;
    deleteDetailBtn.textContent = 'Eliminando...';

    try {
      const res = await fetch('/api/juzgamiento', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: selectedProceso.id }),
      });
      const payload = await res.json();
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || 'Error al eliminar el expediente.');
      }

      showNotify(`Expediente "${selectedProceso.radicado}" eliminado correctamente.`, 'success');
      closeDetailModal();
      await loadProcesos();
    } catch (err: any) {
      console.error('Error eliminando expediente:', err);
      showNotify(err?.message || 'Error al eliminar el expediente.', 'error');
    } finally {
      deleteDetailBtn.disabled = false;
      deleteDetailBtn.innerHTML = origHtml;
    }
  });

  // ------------------------------------------------------------------
  // Modal: Radicar Auto / Pieza Procesal (con soporte opcional)
  // ------------------------------------------------------------------
  const modal = document.getElementById('new-juzgamiento-modal');
  const openBtn = document.getElementById('btn-open-juzgamiento-modal');
  const closeBtn = document.getElementById('btn-close-new-juzg-modal');
  const cancelBtn = document.getElementById('btn-cancel-new-juzg');
  const form = document.getElementById('form-new-juzgamiento') as HTMLFormElement | null;
  const submitBtn = document.getElementById('btn-submit-juzg') as HTMLButtonElement | null;

  const newFileInput = document.getElementById('new-juzg-archivo') as HTMLInputElement | null;
  const newBrowseBtn = document.getElementById('btn-juzg-browse-file');
  const newDropzone = document.getElementById('juzg-file-dropzone');
  const newPreview = document.getElementById('juzg-file-preview');
  const newFileName = document.getElementById('juzg-file-name');
  const newFileSize = document.getElementById('juzg-file-size');
  const newClearBtn = document.getElementById('btn-juzg-clear-file');

  function syncNewFilePreview() {
    if (!newPreview || !newFileName || !newFileSize) return;
    if (selectedNewFile) {
      newPreview.style.display = 'flex';
      newFileName.textContent = selectedNewFile.name;
      newFileSize.textContent = formatBytes(selectedNewFile.size);
    } else {
      newPreview.style.display = 'none';
      newFileName.textContent = '';
      newFileSize.textContent = '';
    }
  }

  newBrowseBtn?.addEventListener('click', () => newFileInput?.click());
  newFileInput?.addEventListener('change', () => {
    const f = newFileInput.files?.[0];
    newFileInput.value = '';
    if (validateFile(f)) {
      selectedNewFile = f;
      syncNewFilePreview();
    }
  });

  if (newDropzone) {
    newDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      newDropzone.classList.add('drag-over');
    });
    newDropzone.addEventListener('dragleave', () => {
      newDropzone.classList.remove('drag-over');
    });
    newDropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      newDropzone.classList.remove('drag-over');
      const f = e.dataTransfer?.files?.[0];
      if (validateFile(f)) {
        selectedNewFile = f;
        syncNewFilePreview();
      }
    });
  }

  newClearBtn?.addEventListener('click', () => {
    selectedNewFile = null;
    if (newFileInput) newFileInput.value = '';
    syncNewFilePreview();
  });

  openBtn?.addEventListener('click', () => {
    if (modal) {
      modal.classList.add('open');
      modal.style.display = 'flex';
    }
  });

  const closeModal = () => {
    if (modal) {
      modal.classList.remove('open');
      modal.style.display = 'none';
    }
    selectedNewFile = null;
    syncNewFilePreview();
  };

  closeBtn?.addEventListener('click', closeModal);
  cancelBtn?.addEventListener('click', closeModal);

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const radicado = (document.getElementById('new-juzg-radicado') as HTMLInputElement).value.trim();
    const implicado = (document.getElementById('new-juzg-implicado') as HTMLInputElement).value.trim();
    const cargo = (document.getElementById('new-juzg-cargo') as HTMLInputElement).value.trim();
    const tipo = (document.getElementById('new-juzg-tipo') as HTMLSelectElement).value;
    const etapa = (document.getElementById('new-juzg-etapa') as HTMLSelectElement).value;
    const fecha = (document.getElementById('new-juzg-fecha') as HTMLInputElement).value;
    const conducta = (document.getElementById('new-juzg-conducta') as HTMLTextAreaElement).value.trim();

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Guardando...';
    }

    try {
      const fd = new FormData();
      fd.append('radicado', radicado);
      fd.append('implicado', implicado);
      fd.append('cargo', cargo);
      fd.append('tipo_acto', tipo);
      fd.append('etapa_procesal', etapa);
      fd.append('fecha_notificacion', fecha);
      fd.append('conducta', conducta);
      fd.append('segunda_instancia', 'Consejo Superior / Rectoría');
      if (selectedNewFile) {
        fd.append('archivo', selectedNewFile);
      }

      const res = await fetch('/api/juzgamiento', {
        method: 'POST',
        body: fd,
      });
      const payload = await res.json();
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || 'Error al incorporar el expediente.');
      }

      showNotify(`Expediente procesal "${radicado}" incorporado exitosamente.`, 'success');
      form.reset();
      closeModal();
      await loadProcesos();
    } catch (err: any) {
      console.error('Error guardando proceso disciplinario:', err);
      showNotify(err?.message || 'Error al incorporar expediente.', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Incorporar Expediente';
      }
    }
  });

  await loadProcesos();
}
