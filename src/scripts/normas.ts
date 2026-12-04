// src/scripts/normas.ts
// Lógica de cliente para Cuerpos Colegiados en Supabase

import { consumeImportFlashToast, initExcelImportModal } from '@scripts/excel-import-modal';

export function initNormas() {
  consumeImportFlashToast('sgd_normas_import_flash');
  const rows = document.querySelectorAll('.norma-row') as NodeListOf<HTMLElement>;
  const orgTabs = document.querySelectorAll('#normas-module-tabs .module-tab-btn');
  const yearPills = document.querySelectorAll('#normas-year-tabs .normas-year-pill');
  const searchInput = document.getElementById('normas-search-input') as HTMLInputElement | null;
  const vigenciaSelect = document.getElementById('normas-filter-vigencia') as HTMLSelectElement | null;
  const scrollContainer = document.getElementById('normas-scroll-container');
  const visibleCountEl = document.getElementById('normas-visible-count');
  const filterEmptyRow = document.getElementById('normas-filter-empty-row') as HTMLTableRowElement | null;

  // Mapa de registros cargados desde el DOM para edición directa
  const normasById = new Map<string, any>();
  try {
    const jsonEl = document.getElementById('normas-data-json');
    if (jsonEl?.textContent) {
      const parsed = JSON.parse(jsonEl.textContent);
      if (Array.isArray(parsed)) {
        parsed.forEach((n: any) => {
          if (n?.id) normasById.set(String(n.id), n);
        });
      }
    }
  } catch {}

  let currentOrg = 'all';
  let currentYear = 'all';

  function triggerCrossfade() {
    if (!scrollContainer) return;
    scrollContainer.classList.remove('normas-crossfade-in');
    void scrollContainer.offsetWidth;
    scrollContainer.classList.add('normas-crossfade-in');
  }

  function filterNormas(animate = false) {
    const q = (searchInput?.value || '').toLowerCase().trim();
    const vig = (vigenciaSelect?.value || 'all').toLowerCase().trim();

    let visibleCount = 0;

    rows.forEach((row) => {
      const org = (row.getAttribute('data-org') || '').toLowerCase().trim();
      const rowVig = (row.getAttribute('data-vigencia') || '').toLowerCase().trim();
      const rowYear = (row.getAttribute('data-year') || '').trim();
      const searchable = (row.getAttribute('data-search') || row.textContent || '').toLowerCase();

      const matchesOrg = currentOrg === 'all' || org === currentOrg;
      const matchesVig = vig === 'all' || rowVig === vig;
      const matchesYear = currentYear === 'all' || rowYear === currentYear;
      const matchesQ = !q || searchable.includes(q);
      const show = matchesOrg && matchesVig && matchesYear && matchesQ;

      row.hidden = !show;
      row.classList.toggle('is-hidden-row', !show);
      row.style.display = show ? '' : 'none';
      if (show) visibleCount += 1;
    });

    if (visibleCountEl) {
      visibleCountEl.textContent = String(visibleCount);
    }

    if (filterEmptyRow && rows.length > 0) {
      const showEmpty = visibleCount === 0;
      filterEmptyRow.hidden = !showEmpty;
      filterEmptyRow.classList.toggle('is-hidden-row', !showEmpty);
    }

    if (animate) {
      triggerCrossfade();
    }
  }

  orgTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      orgTabs.forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      currentOrg = (tab.getAttribute('data-org') || 'all').toLowerCase().trim();
      filterNormas(true);
    });
  });

  yearPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      yearPills.forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      currentYear = (pill.getAttribute('data-year') || 'all').toLowerCase().trim();
      filterNormas(true);
    });
  });

  searchInput?.addEventListener('input', () => filterNormas(false));
  vigenciaSelect?.addEventListener('change', () => filterNormas(true));
  vigenciaSelect?.addEventListener('input', () => filterNormas(true));

  // Modal unificado Radicar / Editar Acto
  const modal = document.getElementById('new-norma-modal');
  const modalTitle = document.getElementById('norma-modal-title');
  const openBtn = document.getElementById('btn-open-new-norma-modal');
  const closeBtn = document.getElementById('btn-close-new-norma-modal');
  const cancelBtn = document.getElementById('btn-cancel-norma');
  const form = document.getElementById('form-new-norma') as HTMLFormElement | null;
  const submitBtn = document.getElementById('btn-submit-norma') as HTMLButtonElement | null;

  const editIdInput = document.getElementById('norma-edit-id') as HTMLInputElement | null;
  const organoSelect = document.getElementById('new-norma-organo') as HTMLSelectElement | null;
  const yearSelect = document.getElementById('new-norma-year') as HTMLSelectElement | null;
  const tipoSelect = document.getElementById('new-norma-tipo') as HTMLSelectElement | null;
  const numeroInput = document.getElementById('new-norma-numero') as HTMLInputElement | null;
  const tituloInput = document.getElementById('new-norma-titulo') as HTMLTextAreaElement | null;
  const fechaInput = document.getElementById('new-norma-fecha') as HTMLInputElement | null;
  const fechaFinInput = document.getElementById('new-norma-fecha-fin') as HTMLInputElement | null;
  const vigenciaFormSelect = document.getElementById('new-norma-vigencia') as HTMLSelectElement | null;
  const descriptorInput = document.getElementById('new-norma-descriptor') as HTMLInputElement | null;
  const observacionesInput = document.getElementById('new-norma-observaciones') as HTMLTextAreaElement | null;
  const fileInput = document.getElementById('new-norma-archivo') as HTMLInputElement | null;
  const browseFileBtn = document.getElementById('btn-browse-norma-archivo');
  const fileLabel = document.getElementById('norma-archivo-label');
  const quickPdfInput = document.getElementById('norma-quick-pdf-input') as HTMLInputElement | null;

  function syncSelectUi(sel: HTMLSelectElement | null) {
    if (sel && typeof (window as any).refrescarSelectPersonalizado === 'function') {
      (window as any).refrescarSelectPersonalizado(sel);
    }
  }

  function mapStoredVigenciaToOption(rawVig?: string | null): string {
    const lower = String(rawVig || 'Vigente').toLowerCase().trim();
    if (lower.includes('derogad') || lower.includes('modificad')) {
      return 'Derogado / Modificado';
    }
    if (lower === 'no_vigente' || lower === 'no vigente' || lower === 'vencido') {
      return 'No Vigente';
    }
    return 'Vigente';
  }

  function setTipoSelectValue(storedTipo?: string | null) {
    if (!tipoSelect) return;
    tipoSelect.querySelectorAll('option[data-legacy-tipo="true"]').forEach((opt) => opt.remove());

    const clean = String(storedTipo || '').trim();
    if (!clean) {
      tipoSelect.value = '';
      syncSelectUi(tipoSelect);
      return;
    }

    const norm = clean
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

    if (norm === 'acuerdo') {
      tipoSelect.value = 'Acuerdo';
    } else if (norm === 'resolucion') {
      tipoSelect.value = 'Resolución';
    } else {
      const legacyOpt = document.createElement('option');
      legacyOpt.value = clean;
      legacyOpt.textContent = `${clean} (registro histórico)`;
      legacyOpt.setAttribute('data-legacy-tipo', 'true');
      tipoSelect.appendChild(legacyOpt);
      tipoSelect.value = clean;
    }
    syncSelectUi(tipoSelect);
  }

  function ensureYearSelectOption(yearVal: string) {
    if (!yearSelect || !yearVal) return;
    const exists = Array.from(yearSelect.options).some((opt) => opt.value === yearVal);
    if (!exists) {
      const opt = document.createElement('option');
      opt.value = yearVal;
      opt.textContent = yearVal;
      yearSelect.appendChild(opt);
    }
    yearSelect.value = yearVal;
  }

  function openCreateModal() {
    form?.reset();
    if (editIdInput) editIdInput.value = '';
    if (modalTitle) modalTitle.textContent = 'Radicar Nuevo Acto / Norma';
    if (submitBtn) submitBtn.textContent = 'Guardar Acto';
    if (organoSelect) organoSelect.value = 'csu';
    ensureYearSelectOption('2026');
    setTipoSelectValue('');
    if (vigenciaFormSelect) vigenciaFormSelect.value = 'Vigente';
    if (fechaFinInput) fechaFinInput.value = '';
    if (observacionesInput) observacionesInput.value = '';
    if (fileLabel) {
      fileLabel.textContent = 'Ningún documento adjunto (opcional)';
      fileLabel.style.color = '#64748B';
      fileLabel.style.fontWeight = 'normal';
    }
    syncSelectUi(organoSelect);
    syncSelectUi(yearSelect);
    syncSelectUi(vigenciaFormSelect);

    if (modal) {
      modal.classList.add('open');
      modal.style.display = 'flex';
    }
  }

  function openEditModal(norma: any) {
    form?.reset();
    if (editIdInput) editIdInput.value = String(norma.id || '');
    if (modalTitle) modalTitle.textContent = `Editar Acto · ${norma.tipo || ''} ${norma.numero || ''}`.trim();
    if (submitBtn) submitBtn.textContent = 'Guardar Cambios';

    if (organoSelect) organoSelect.value = norma.organo_code || 'csu';
    ensureYearSelectOption(String(norma.year || norma.anio || '2026'));
    setTipoSelectValue(norma.tipo || norma.tipo_acto || '');
    if (numeroInput) numeroInput.value = norma.numero || '';
    if (tituloInput) tituloInput.value = norma.titulo || '';
    if (fechaInput) fechaInput.value = norma.fecha ? String(norma.fecha).slice(0, 10) : '';
    if (fechaFinInput) fechaFinInput.value = norma.fecha_fin_vigencia ? String(norma.fecha_fin_vigencia).slice(0, 10) : '';
    if (vigenciaFormSelect) vigenciaFormSelect.value = mapStoredVigenciaToOption(norma.vigencia);
    if (descriptorInput) descriptorInput.value = norma.descriptor || '';
    if (observacionesInput) {
      observacionesInput.value =
        norma.observaciones ||
        (norma.resumen && norma.resumen !== norma.titulo ? norma.resumen : '') ||
        '';
    }

    if (fileLabel) {
      if (norma.archivo_nombre || norma.archivo_url) {
        fileLabel.textContent = `Documento actual: ${norma.archivo_nombre || 'Adjunto registrado'} (seleccione otro para reemplazar)`;
        fileLabel.style.color = '#00594E';
        fileLabel.style.fontWeight = '600';
      } else {
        fileLabel.textContent = 'Ningún documento adjunto (opcional)';
        fileLabel.style.color = '#64748B';
        fileLabel.style.fontWeight = 'normal';
      }
    }

    syncSelectUi(organoSelect);
    syncSelectUi(yearSelect);
    syncSelectUi(vigenciaFormSelect);

    if (modal) {
      modal.classList.add('open');
      modal.style.display = 'flex';
    }
  }

  // Autocalcular año al cambiar la fecha de expedición
  fechaInput?.addEventListener('change', () => {
    if (fechaInput.value && yearSelect) {
      const parts = fechaInput.value.split('-');
      const yearFromDate = parts[0];
      if (yearFromDate) {
        const matchingOpt = Array.from(yearSelect.options).find((opt) => opt.value === yearFromDate);
        if (matchingOpt) {
          yearSelect.value = yearFromDate;
          syncSelectUi(yearSelect);
        }
      }
    }
  });

  browseFileBtn?.addEventListener('click', async (e) => {
    e.preventDefault();
    if (typeof (window as any).abrirModalSubida === 'function') {
      const files = await (window as any).abrirModalSubida({
        titulo: 'Soporte Documental Oficial',
        subtitulo: 'Arrastre el documento oficial (PDF o DOCX) o examine en su equipo',
        accept: '.pdf,.docx',
        multiple: false,
        textoConfirmar: 'Adjuntar Soporte',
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
    if (fileInput.files && fileInput.files[0] && fileLabel) {
      fileLabel.textContent = `Archivo seleccionado: ${fileInput.files[0].name} (${(fileInput.files[0].size / 1024).toFixed(1)} KB)`;
      fileLabel.style.color = '#00594E';
      fileLabel.style.fontWeight = '700';
    } else if (fileLabel && !editIdInput?.value) {
      fileLabel.textContent = 'Ningún documento adjunto (opcional)';
      fileLabel.style.color = '#64748B';
      fileLabel.style.fontWeight = 'normal';
    }
  });

  openBtn?.addEventListener('click', openCreateModal);

  // Botón Editar por fila
  document.querySelectorAll('.btn-norma-edit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id') || '';
      const norma = normasById.get(id);
      if (!norma) {
        (window as any).showToast?.('No se encontró la información del acto seleccionado.', 'error');
        return;
      }
      openEditModal(norma);
    });
  });

  const closeModal = () => {
    if (modal) {
      modal.classList.remove('open');
      modal.style.display = 'none';
    }
  };

  closeBtn?.addEventListener('click', closeModal);
  cancelBtn?.addEventListener('click', closeModal);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  // Carga rápida posterior de PDF/DOCX sin recrear el acto
  let pendingQuickAttachNormaId: string | null = null;
  let pendingQuickAttachTrigger: HTMLButtonElement | null = null;

  async function uploadQuickPdfForNorma(normaId: string, file: File, triggerBtn?: HTMLButtonElement | null) {
    const origHtml = triggerBtn?.innerHTML || '';
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = 'Subiendo...';
    }

    try {
      const fd = new FormData();
      fd.append('id', normaId);
      fd.append('archivo', file);

      const res = await fetch('/api/normas/adjuntar-pdf', {
        method: 'POST',
        credentials: 'same-origin',
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Error subiendo documento soporte.');
      }

      const prev = normasById.get(normaId) || {};
      normasById.set(normaId, {
        ...prev,
        ...(data.norma || {}),
        archivo_url: data.archivo_url,
        archivo_nombre: data.archivo_nombre,
      });

      const actionsBox = document.querySelector(`.norma-doc-actions[data-norma-actions="${CSS.escape(normaId)}"]`);
      if (actionsBox) {
        const editBtn = actionsBox.querySelector('.btn-norma-edit');
        const safeUrl = String(data.archivo_url || '')
          .replace(/&/g, '&amp;')
          .replace(/"/g, '&quot;');
        const safeName = String(data.archivo_nombre || 'Soporte.pdf')
          .replace(/&/g, '&amp;')
          .replace(/"/g, '&quot;');

        actionsBox.innerHTML = `
          <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="btn-norma-download" title="Ver documento: ${safeName}" style="text-decoration: none;">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
            <span>Ver</span>
          </a>
          <a href="${safeUrl}" download="${safeName}" class="btn-norma-download" title="Descargar documento" style="text-decoration: none;">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <span>Descargar</span>
          </a>
        `;
        if (editBtn) {
          actionsBox.appendChild(editBtn);
        }
      }

      (window as any).showToast?.(`Soporte "${data.archivo_nombre}" adjuntado exitosamente.`, 'success');
    } catch (err: any) {
      console.error('Error adjuntando PDF:', err);
      (window as any).showToast?.(err?.message || 'No se pudo adjuntar el documento soporte.', 'error');
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.innerHTML = origHtml;
      }
    }
  }

  document.querySelectorAll<HTMLButtonElement>('.btn-norma-attach-pdf').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id') || '';
      const label = btn.getAttribute('data-label') || 'este acto';
      if (!id) return;

      if (typeof (window as any).abrirModalSubida === 'function') {
        const files = await (window as any).abrirModalSubida({
          titulo: `Adjuntar Soporte · ${label}`,
          subtitulo: 'Arrastre el documento oficial (PDF o DOCX) o examine en su equipo',
          accept: '.pdf,.docx,.doc,.png,.jpg,.jpeg',
          multiple: false,
          textoConfirmar: 'Subir y Asociar',
        });
        if (files && files[0]) {
          await uploadQuickPdfForNorma(id, files[0], btn);
        }
      } else if (quickPdfInput) {
        pendingQuickAttachNormaId = id;
        pendingQuickAttachTrigger = btn;
        quickPdfInput.value = '';
        quickPdfInput.click();
      }
    });
  });

  quickPdfInput?.addEventListener('change', async () => {
    if (pendingQuickAttachNormaId && quickPdfInput.files && quickPdfInput.files[0]) {
      const id = pendingQuickAttachNormaId;
      const btn = pendingQuickAttachTrigger;
      const file = quickPdfInput.files[0];
      pendingQuickAttachNormaId = null;
      pendingQuickAttachTrigger = null;
      await uploadQuickPdfForNorma(id, file, btn);
    }
  });

  // Modal compartido de Importación Excel / CSV
  initExcelImportModal({
    moduleKey: 'cuerpos_colegiados',
    endpoint: '/api/cuerpos-colegiados/importar',
    modalId: 'excel-import-modal',
    openBtnId: 'btn-open-excel-modal',
    reloadAfterImport: true,
    flashStorageKey: 'sgd_normas_import_flash',
  });

  // Guardar nuevo acto o actualización a través de /api/normas/guardar
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const editId = (editIdInput?.value || '').trim();
    const organoCode = organoSelect?.value || 'csu';
    const yearVal = yearSelect?.value || '2026';
    const tipo = (tipoSelect?.value || '').trim();
    const numero = (numeroInput?.value || '').trim();
    const titulo = (tituloInput?.value || '').trim();
    const fecha = (fechaInput?.value || '').trim();
    const fechaFin = (fechaFinInput?.value || '').trim();
    const vigencia = vigenciaFormSelect?.value || 'Vigente';
    const descriptor = (descriptorInput?.value || '').trim();
    const observaciones = (observacionesInput?.value || '').trim();

    if (fechaFin && fecha && fechaFin < fecha) {
      (window as any).showToast?.('La fecha fin de vigencia no puede ser anterior a la fecha de expedición.', 'warning');
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = editId ? 'Guardando cambios...' : 'Guardando Acto...';
    }

    try {
      const formData = new FormData();
      if (editId) formData.append('id', editId);
      formData.append('organo_code', organoCode);
      formData.append('year', yearVal);
      formData.append('tipo', tipo);
      formData.append('numero', numero);
      formData.append('titulo', titulo);
      formData.append('fecha_expedicion', fecha);
      formData.append('fecha_fin_vigencia', fechaFin);
      formData.append('vigencia', vigencia);
      formData.append('descriptor', descriptor);
      formData.append('observaciones', observaciones);

      if (fileInput?.files && fileInput.files[0]) {
        formData.append('archivo', fileInput.files[0]);
      }

      const res = await fetch('/api/normas/guardar', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Error en el servidor al guardar el acto.');
      }

      (window as any).showToast?.(
        editId
          ? `Acto "${tipo} ${numero}" actualizado exitosamente.`
          : `Acto "${tipo} ${numero}" radicado exitosamente.`,
        'success'
      );
      window.location.reload();
    } catch (err: any) {
      console.error('Error guardando norma:', err);
      const errMsg = err?.message || 'Error en el servidor al guardar el acto.';
      (window as any).showToast?.(`Error al guardar acto: ${errMsg}`, 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = editId ? 'Guardar Cambios' : 'Guardar Acto';
      }
    }
  });

  filterNormas(false);
}
