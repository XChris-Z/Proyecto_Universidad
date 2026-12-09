// src/scripts/relacionamiento.ts
// Lógica de cliente para Relacionamiento Institucional y Convenios vía /api/convenios

import { consumeImportFlashToast, initExcelImportModal } from '@scripts/excel-import-modal';

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isRealMinutaUrl(val?: string | null): boolean {
  const clean = String(val || '').trim();
  return /^https?:\/\//i.test(clean) || clean.startsWith('/');
}

function extractMinutaFileName(val?: string | null, fallbackCode = 'Minuta'): string {
  const clean = String(val || '').trim();
  if (!clean) return `${fallbackCode}.pdf`;
  const lastSeg = (clean.split('/').pop() || '').split('?')[0] || '';
  try {
    const decoded = decodeURIComponent(lastSeg);
    return decoded.replace(/^\d+_/, '') || `${fallbackCode}.pdf`;
  } catch {
    return lastSeg.replace(/^\d+_/, '') || `${fallbackCode}.pdf`;
  }
}

export function initRelacionamiento() {
  consumeImportFlashToast('sgd_convenios_import_flash');
  initExcelImportModal({
    moduleKey: 'convenios',
    endpoint: '/api/convenios/importar',
    modalId: 'excel-import-convenios-modal',
    openBtnId: 'btn-open-excel-convenios',
    reloadAfterImport: true,
    flashStorageKey: 'sgd_convenios_import_flash',
  });

  const gridEl = document.getElementById('convenios-cards-grid');
  const canAttachMinuta = gridEl?.getAttribute('data-can-attach') === 'true';

  const modal = document.getElementById('new-convenio-modal');
  const modalTitle = document.getElementById('conv-modal-title');
  const openBtn = document.getElementById('btn-open-convenio-modal');
  const closeBtn = document.getElementById('btn-close-new-conv-modal');
  const cancelBtn = document.getElementById('btn-cancel-new-conv');
  const form = document.getElementById('new-convenio-form') as HTMLFormElement | null;
  const submitBtn = document.getElementById('btn-submit-convenio') as HTMLButtonElement | null;

  const editIdInput = document.getElementById('conv-edit-id') as HTMLInputElement | null;
  const tipoSelect = document.getElementById('select-conv-tipo') as HTMLSelectElement | null;
  const numeroInput = document.getElementById('input-conv-numero') as HTMLInputElement | null;
  const entidadInput = document.getElementById('input-conv-entidad') as HTMLInputElement | null;
  const objetoInput = document.getElementById('input-conv-objeto') as HTMLTextAreaElement | null;
  const inicioInput = document.getElementById('input-conv-inicio') as HTMLInputElement | null;
  const finInput = document.getElementById('input-conv-fin') as HTMLInputElement | null;
  const supervisorInput = document.getElementById('input-conv-supervisor') as HTMLInputElement | null;
  const cuantiaInput = document.getElementById('input-conv-cuantia') as HTMLInputElement | null;
  const estadoRow = document.getElementById('conv-estado-row') as HTMLElement | null;
  const estadoSelect = document.getElementById('select-conv-estado') as HTMLSelectElement | null;

  const fileInput = document.getElementById('input-conv-archivo') as HTMLInputElement | null;
  const browseFileBtn = document.getElementById('btn-conv-browse-minuta');
  const archivoLabel = document.getElementById('conv-archivo-label');
  const currentMinutaCard = document.getElementById('conv-current-minuta-card') as HTMLElement | null;
  const currentMinutaName = document.getElementById('conv-current-minuta-name');
  const currentMinutaLink = document.getElementById('conv-current-minuta-link') as HTMLAnchorElement | null;
  const deleteMinutaBtn = document.getElementById('btn-conv-delete-minuta') as HTMLButtonElement | null;
  const uploadDropzoneWrap = document.getElementById('conv-upload-dropzone-wrap') as HTMLElement | null;
  const quickMinutaInput = document.getElementById('conv-quick-minuta-input') as HTMLInputElement | null;

  let activeEditingConv: any = null;
  let pendingQuickConvId: string | null = null;
  let pendingQuickTrigger: HTMLButtonElement | null = null;

  function syncModalMinutaState(conv?: any | null) {
    const hasMinuta = Boolean(conv && isRealMinutaUrl(conv.archivo_minuta));
    if (currentMinutaCard) {
      currentMinutaCard.style.display = hasMinuta ? 'flex' : 'none';
    }
    if (currentMinutaName) {
      currentMinutaName.textContent = hasMinuta
        ? extractMinutaFileName(conv.archivo_minuta, conv.numero || 'Minuta')
        : 'Minuta.pdf';
    }
    if (currentMinutaLink) {
      currentMinutaLink.href = hasMinuta ? String(conv.archivo_minuta) : '#';
    }
    if (uploadDropzoneWrap) {
      uploadDropzoneWrap.style.display = hasMinuta ? 'none' : 'block';
    }
    if (archivoLabel && !fileInput?.files?.length) {
      archivoLabel.textContent = 'Ninguna minuta adjunta (opcional)';
      archivoLabel.style.color = '';
      archivoLabel.style.fontWeight = 'normal';
    }
  }

  function syncCardMinutaUI(convId: string, convData: any) {
    const hasMinuta = isRealMinutaUrl(convData?.archivo_minuta);
    const fileName = extractMinutaFileName(convData?.archivo_minuta, convData?.numero || 'Minuta');
    const url = String(convData?.archivo_minuta || '');
    const codeLabel = String(convData?.numero || '').trim() || 'este convenio';

    const card = gridEl?.querySelector<HTMLElement>(`.convenio-card[data-id="${CSS.escape(convId)}"]`);
    if (card) {
      const editBtn = card.querySelector<HTMLElement>('.btn-convenio-edit');
      if (editBtn) {
        editBtn.setAttribute('data-convenio', JSON.stringify(convData));
      }
      const leftWrap = card.querySelector('.convenio-footer-left');
      const existingSin = card.querySelector(`[data-conv-sin-minuta="${CSS.escape(convId)}"]`);
      if (hasMinuta) {
        existingSin?.remove();
      } else if (leftWrap && !existingSin) {
        const pill = document.createElement('span');
        pill.className = 'convenio-sin-minuta-badge';
        pill.setAttribute('data-conv-sin-minuta', convId);
        pill.title = 'Sin documento de minuta adjunto';
        pill.textContent = 'Sin Minuta';
        leftWrap.appendChild(pill);
      }
    }

    const slot = gridEl?.querySelector<HTMLElement>(`[data-conv-minuta-slot="${CSS.escape(convId)}"]`);
    if (slot) {
      if (hasMinuta) {
        slot.innerHTML = `
          <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="btn-convenio-minuta" title="Ver minuta: ${escapeHtml(fileName)}">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
            <span>Ver</span>
          </a>
          <a href="${escapeHtml(url)}" download="${escapeHtml(fileName)}" class="btn-convenio-minuta" title="Descargar minuta (${escapeHtml(fileName)})">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <span>Descargar Minuta</span>
          </a>
        `;
      } else {
        slot.innerHTML = canAttachMinuta
          ? `
            <button type="button" class="btn-convenio-attach-minuta" data-id="${escapeHtml(convId)}" data-label="${escapeHtml(codeLabel)}" title="Adjuntar documento soporte de minuta (PDF / DOCX)">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
              <span>Adjuntar Minuta</span>
            </button>
          `
          : '';
      }
    }
  }

  function openCreateModal() {
    form?.reset();
    activeEditingConv = null;
    if (editIdInput) editIdInput.value = '';
    if (modalTitle) modalTitle.textContent = 'Registrar Nuevo Convenio Institucional';
    if (submitBtn) submitBtn.textContent = 'Guardar Convenio';
    if (estadoRow) estadoRow.style.display = 'none';
    if (estadoSelect) estadoSelect.value = 'Activo / En Ejecución';
    if (finInput) finInput.removeAttribute('min');
    if (fileInput) fileInput.value = '';
    syncModalMinutaState(null);

    if (modal) {
      modal.classList.add('open');
      modal.style.display = 'flex';
    }
  }

  function openEditModal(conv: any) {
    form?.reset();
    activeEditingConv = conv;
    if (editIdInput) editIdInput.value = String(conv.id || '');
    if (modalTitle) modalTitle.textContent = `Editar Convenio · ${conv.numero || ''}`.trim();
    if (submitBtn) submitBtn.textContent = 'Guardar Cambios';
    if (tipoSelect) tipoSelect.value = conv.tipo || 'nacional';
    if (numeroInput) numeroInput.value = conv.numero || '';
    if (entidadInput) entidadInput.value = conv.entidad || '';
    if (objetoInput) objetoInput.value = conv.objeto || '';
    if (inicioInput) inicioInput.value = conv.inicio ? String(conv.inicio).slice(0, 10) : '';
    if (finInput) {
      finInput.value = conv.fin ? String(conv.fin).slice(0, 10) : '';
      if (inicioInput?.value) finInput.min = inicioInput.value;
    }
    if (supervisorInput) supervisorInput.value = conv.supervisor || '';
    if (cuantiaInput) cuantiaInput.value = conv.cuantia && conv.cuantia !== 'Sin cuantía' ? conv.cuantia : '';
    if (estadoRow) estadoRow.style.display = 'block';
    if (estadoSelect) estadoSelect.value = conv.estado || 'Activo / En Ejecución';
    if (fileInput) fileInput.value = '';
    syncModalMinutaState(conv);

    if (modal) {
      modal.classList.add('open');
      modal.style.display = 'flex';
    }
  }

  function closeModal() {
    if (modal) {
      modal.classList.remove('open');
      modal.style.display = 'none';
    }
    form?.reset();
    activeEditingConv = null;
    if (editIdInput) editIdInput.value = '';
    if (fileInput) fileInput.value = '';
  }

  openBtn?.addEventListener('click', openCreateModal);
  closeBtn?.addEventListener('click', closeModal);
  cancelBtn?.addEventListener('click', closeModal);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  browseFileBtn?.addEventListener('click', async (e) => {
    e.preventDefault();
    if (typeof (window as any).abrirModalSubida === 'function') {
      const files = await (window as any).abrirModalSubida({
        titulo: 'Adjuntar Minuta del Convenio',
        subtitulo: 'Arrastre la minuta oficial (PDF, DOCX o XLSX) o examine en su equipo',
        accept: '.pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg',
        multiple: false,
        textoConfirmar: 'Seleccionar Minuta',
      });
      if (files && files[0] && fileInput) {
        const dt = new DataTransfer();
        dt.items.add(files[0]);
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } else {
      fileInput?.click();
    }
  });

  fileInput?.addEventListener('change', () => {
    if (fileInput.files && fileInput.files[0] && archivoLabel) {
      const f = fileInput.files[0];
      archivoLabel.textContent = `Minuta seleccionada: ${f.name} (${(f.size / 1024).toFixed(1)} KB)`;
      archivoLabel.style.color = 'var(--brand-primary-text)';
      archivoLabel.style.fontWeight = '700';
    } else if (archivoLabel) {
      archivoLabel.textContent = 'Ninguna minuta adjunta (opcional)';
      archivoLabel.style.color = '';
      archivoLabel.style.fontWeight = 'normal';
    }
  });

  deleteMinutaBtn?.addEventListener('click', async () => {
    const id = (editIdInput?.value || '').trim();
    if (!id) return;
    const fileName = extractMinutaFileName(activeEditingConv?.archivo_minuta, activeEditingConv?.numero || 'Minuta');

    const ok =
      typeof (window as any).showConfirm === 'function'
        ? await (window as any).showConfirm(`¿Eliminar la minuta "${fileName}" de este convenio?`, 'Eliminar Minuta')
        : window.confirm(`¿Eliminar la minuta "${fileName}" de este convenio?`);
    if (!ok) return;

    const origHtml = deleteMinutaBtn.innerHTML;
    deleteMinutaBtn.disabled = true;
    deleteMinutaBtn.textContent = 'Eliminando...';

    try {
      const res = await fetch('/api/convenios', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, remove_minuta: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Error eliminando minuta.');
      }

      activeEditingConv = {
        ...(activeEditingConv || {}),
        ...(data.convenio || {}),
        archivo_minuta: null,
      };
      if (fileInput) fileInput.value = '';
      syncModalMinutaState(activeEditingConv);
      syncCardMinutaUI(id, activeEditingConv);
      (window as any).showToast?.('Minuta eliminada. Ya puede cargar una nueva o cerrar.', 'success');
    } catch (err: any) {
      (window as any).showToast?.(err?.message || 'Error al eliminar la minuta.', 'error');
    } finally {
      deleteMinutaBtn.disabled = false;
      deleteMinutaBtn.innerHTML = origHtml;
    }
  });

  async function uploadQuickMinuta(convId: string, file: File, triggerBtn?: HTMLButtonElement | null) {
    const origHtml = triggerBtn?.innerHTML || '';
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = 'Subiendo...';
    }

    try {
      const fd = new FormData();
      fd.append('id', convId);
      fd.append('archivo', file);

      const res = await fetch('/api/convenios', {
        method: 'PATCH',
        credentials: 'same-origin',
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'No se pudo adjuntar la minuta.');
      }

      const updatedConv = data.convenio || { id: convId, archivo_minuta: data.archivo_minuta };
      syncCardMinutaUI(convId, updatedConv);
      (window as any).showToast?.(`Minuta "${file.name}" adjuntada exitosamente.`, 'success');
    } catch (err: any) {
      (window as any).showToast?.(err?.message || 'Error subiendo minuta.', 'error');
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.innerHTML = origHtml;
      }
    }
  }

  document.addEventListener('click', async (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const attachBtn = target.closest('.btn-convenio-attach-minuta') as HTMLButtonElement | null;
    if (attachBtn) {
      e.stopPropagation();
      const id = attachBtn.getAttribute('data-id') || '';
      const label = attachBtn.getAttribute('data-label') || 'este convenio';
      if (!id) return;

      if (typeof (window as any).abrirModalSubida === 'function') {
        const files = await (window as any).abrirModalSubida({
          titulo: `Adjuntar Minuta · ${label}`,
          subtitulo: 'Seleccione o arrastre el documento de minuta del convenio',
          accept: '.pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg',
          multiple: false,
          textoConfirmar: 'Subir Minuta',
        });
        if (files && files[0]) {
          await uploadQuickMinuta(id, files[0], attachBtn);
        }
      } else if (quickMinutaInput) {
        pendingQuickConvId = id;
        pendingQuickTrigger = attachBtn;
        quickMinutaInput.value = '';
        quickMinutaInput.click();
      }
      return;
    }

    const editBtn = target.closest('.btn-convenio-edit') as HTMLButtonElement | null;
    if (editBtn) {
      e.stopPropagation();
      const raw = editBtn.getAttribute('data-convenio');
      if (!raw) return;
      try {
        openEditModal(JSON.parse(raw));
      } catch {
        (window as any).showToast?.('No se pudieron cargar los datos del convenio.', 'error');
      }
      return;
    }

    const delBtn = target.closest('.btn-convenio-delete') as HTMLButtonElement | null;
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.getAttribute('data-id') || '';
      const numero = delBtn.getAttribute('data-numero') || id;
      if (!id) return;

      const confirmed =
        typeof (window as any).showConfirm === 'function'
          ? await (window as any).showConfirm(
              `¿Eliminar permanentemente el convenio "${numero}" y su minuta adjunta?`,
              'Eliminar Convenio'
            )
          : window.confirm(`¿Eliminar permanentemente el convenio "${numero}" y su minuta adjunta?`);
      if (!confirmed) return;

      delBtn.disabled = true;
      try {
        const res = await fetch('/api/convenios', {
          method: 'DELETE',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.success) {
          throw new Error(data?.error || 'Error al eliminar el convenio.');
        }
        (window as any).showToast?.(`Convenio "${numero}" eliminado correctamente.`, 'success');
        window.location.reload();
      } catch (err: any) {
        delBtn.disabled = false;
        (window as any).showToast?.(err?.message || 'Error al eliminar convenio.', 'error');
      }
    }
  });

  quickMinutaInput?.addEventListener('change', async () => {
    if (pendingQuickConvId && quickMinutaInput.files?.[0]) {
      const id = pendingQuickConvId;
      const btn = pendingQuickTrigger;
      const file = quickMinutaInput.files[0];
      pendingQuickConvId = null;
      pendingQuickTrigger = null;
      await uploadQuickMinuta(id, file, btn);
    }
  });

  // Filtrado de pestañas y buscador en tiempo real
  const tabButtons = document.querySelectorAll('#convenios-module-tabs .module-tab-btn');
  const cards = document.querySelectorAll('.convenio-card') as NodeListOf<HTMLElement>;
  const searchInput = document.getElementById('convenios-search-input') as HTMLInputElement | null;
  let currentFilter = 'all';

  function filterConvenios() {
    const q = (searchInput?.value || '').toLowerCase().trim();
    cards.forEach((card) => {
      const tipo = card.getAttribute('data-tipo');
      const text = card.textContent?.toLowerCase() || '';
      const matchesTab = currentFilter === 'all' || tipo === currentFilter;
      const matchesQ = !q || text.includes(q);
      card.style.display = matchesTab && matchesQ ? '' : 'none';
    });
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      tabButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      currentFilter = btn.getAttribute('data-ctab') || 'all';
      filterConvenios();
    });
  });

  searchInput?.addEventListener('input', filterConvenios);

  function formatCuantiaInputValue(rawValue: string): string {
    const clean = rawValue.trim();
    if (!clean) return '';
    const withoutPrefix = clean.replace(/COP/gi, '').replace(/\$/g, '').trim();
    if (/^[\d.\s]+$/.test(withoutPrefix)) {
      const digits = withoutPrefix.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
      if (!digits || digits === '0') return '';
      return `$ ${digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
    }
    return clean;
  }

  cuantiaInput?.addEventListener('blur', () => {
    const formatted = formatCuantiaInputValue(cuantiaInput.value);
    if (formatted) cuantiaInput.value = formatted;
  });

  inicioInput?.addEventListener('change', () => {
    if (finInput && inicioInput.value) {
      finInput.min = inicioInput.value;
    }
  });

  // Guardar / Actualizar convenio en /api/convenios
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = (editIdInput?.value || '').trim();
    const tipo = tipoSelect?.value || 'nacional';
    const numero = numeroInput?.value.trim() || '';
    const entidad = entidadInput?.value.trim() || '';
    const objeto = objetoInput?.value.trim() || '';
    const inicio = inicioInput?.value || '';
    const fin = finInput?.value || '';
    const supervisor = supervisorInput?.value.trim() || 'Secretaría General';
    const rawCuantia = cuantiaInput?.value.trim() || '';
    const cuantia = rawCuantia ? formatCuantiaInputValue(rawCuantia) : 'Sin cuantía';
    const estado = estadoSelect?.value || 'Activo / En Ejecución';

    if (inicio && fin && fin < inicio) {
      (window as any).showToast?.('La fecha de terminación debe ser igual o posterior a la fecha de inicio.', 'error');
      finInput?.focus();
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = editId ? 'Guardando cambios...' : 'Guardando Convenio...';
    }

    try {
      const fd = new FormData();
      if (editId) fd.append('id', editId);
      fd.append('tipo', tipo);
      fd.append('numero', numero);
      fd.append('entidad', entidad);
      fd.append('objeto', objeto);
      fd.append('inicio', inicio);
      fd.append('fin', fin);
      fd.append('cuantia', cuantia);
      fd.append('supervisor', supervisor);
      fd.append('estado', estado);

      if (fileInput?.files && fileInput.files[0]) {
        fd.append('archivo', fileInput.files[0]);
      }

      const res = await fetch('/api/convenios', {
        method: 'POST',
        credentials: 'same-origin',
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Error al guardar el convenio.');
      }

      (window as any).showToast?.(
        editId
          ? `Convenio "${numero}" actualizado exitosamente.`
          : `Convenio "${numero}" registrado exitosamente.`,
        'success'
      );
      closeModal();
      window.location.reload();
    } catch (err: any) {
      (window as any).showToast?.('Error: ' + (err?.message || 'Error en el servidor'), 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = editId ? 'Guardar Cambios' : 'Guardar Convenio';
      }
    }
  });
}
