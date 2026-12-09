// src/scripts/normas.ts
// Lógica de cliente para Cuerpos Colegiados en Supabase (Vista Fichas/Lista, Selección Lote, Edición y Adjuntar PDF)

import { consumeImportFlashToast, initExcelImportModal } from '@scripts/excel-import-modal';

export function initNormas() {
  consumeImportFlashToast('sgd_normas_import_flash');

  const orgTabs = document.querySelectorAll('#normas-module-tabs .module-tab-btn');
  const yearTabsContainer = document.getElementById('normas-year-tabs');
  const searchInput = document.getElementById('normas-search-input') as HTMLInputElement | null;
  const vigenciaSelect = document.getElementById('normas-filter-vigencia') as HTMLSelectElement | null;
  const cardsContainer = document.getElementById('normas-cards-container');
  const cardsGrid = document.getElementById('normas-cards-grid');
  const scrollContainer = document.getElementById('normas-scroll-container');
  const visibleCountEl = document.getElementById('normas-visible-count');
  const totalCountEl = document.getElementById('normas-total-count');
  const cardsFilterEmpty = document.getElementById('normas-cards-filter-empty');
  const filterEmptyRow = document.getElementById('normas-filter-empty-row') as HTMLTableRowElement | null;

  const viewSwitcherBtns = document.querySelectorAll<HTMLButtonElement>('#normas-view-switcher .normas-view-btn');
  const selectModeBtn = document.getElementById('btn-toggle-select-mode') as HTMLButtonElement | null;
  const selectionBar = document.getElementById('normas-selection-bar');
  const selCountEl = document.getElementById('normas-sel-count');
  const selVisibleTotalEl = document.getElementById('normas-sel-visible-total');
  const selBtnCountEl = document.getElementById('normas-sel-btn-count');
  const selectAllVisibleBtn = document.getElementById('btn-select-all-visible');
  const clearSelectionBtn = document.getElementById('btn-clear-selection');
  const deleteSelectedBtn = document.getElementById('btn-delete-selected') as HTMLButtonElement | null;

  // Mapa de registros cargados desde el DOM para edición, KPIs y eliminación en vivo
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
  let currentViewMode: 'fichas' | 'lista' = 'fichas';
  let selectionModeActive = false;
  const selectedIds = new Set<string>();

  function getCards(): HTMLElement[] {
    return Array.from(document.querySelectorAll<HTMLElement>('.norma-card'));
  }

  function getRows(): HTMLElement[] {
    return Array.from(document.querySelectorAll<HTMLElement>('.norma-row'));
  }

  function triggerCrossfade(el: HTMLElement | null) {
    if (!el) return;
    el.classList.remove('normas-crossfade-in');
    void el.offsetWidth;
    el.classList.add('normas-crossfade-in');
  }

  function getVisibleNormaIds(): string[] {
    return getCards()
      .filter((card) => !card.classList.contains('is-hidden-card'))
      .map((card) => card.getAttribute('data-id') || '')
      .filter(Boolean);
  }

  function syncSelectionUI() {
    const selectedCount = selectedIds.size;

    getCards().forEach((card) => {
      const id = card.getAttribute('data-id') || '';
      const checked = selectedIds.has(id);
      card.classList.toggle('is-selected', checked);
      const cb = card.querySelector<HTMLInputElement>('.norma-select-cb');
      if (cb) cb.checked = checked;
    });

    getRows().forEach((row) => {
      const id = row.getAttribute('data-id') || '';
      const checked = selectedIds.has(id);
      row.classList.toggle('is-selected', checked);
      const cb = row.querySelector<HTMLInputElement>('.norma-select-cb');
      if (cb) cb.checked = checked;
    });

    if (selectModeBtn) {
      selectModeBtn.classList.toggle('active', selectionModeActive);
      selectModeBtn.setAttribute('aria-pressed', selectionModeActive ? 'true' : 'false');
    }

    if (selectionBar) {
      const showBar = selectionModeActive || selectedCount > 0;
      selectionBar.style.display = showBar ? 'flex' : 'none';
    }

    if (selCountEl) {
      selCountEl.textContent = `${selectedCount} acto${selectedCount === 1 ? '' : 's'} seleccionado${selectedCount === 1 ? '' : 's'}`;
    }
    if (selBtnCountEl) {
      selBtnCountEl.textContent = String(selectedCount);
    }
    if (deleteSelectedBtn) {
      deleteSelectedBtn.disabled = selectedCount === 0;
    }
  }

  function filterNormas(animate = false) {
    const q = (searchInput?.value || '').toLowerCase().trim();
    const vig = (vigenciaSelect?.value || 'all').toLowerCase().trim();

    let visibleCount = 0;

    getCards().forEach((card) => {
      const org = (card.getAttribute('data-org') || '').toLowerCase().trim();
      const rowVig = (card.getAttribute('data-vigencia') || '').toLowerCase().trim();
      const rowYear = (card.getAttribute('data-year') || '').trim();
      const searchable = (card.getAttribute('data-search') || card.textContent || '').toLowerCase();

      const matchesOrg = currentOrg === 'all' || org === currentOrg;
      const matchesVig = vig === 'all' || rowVig === vig;
      const matchesYear = currentYear === 'all' || rowYear === currentYear;
      const matchesQ = !q || searchable.includes(q);
      const show = matchesOrg && matchesVig && matchesYear && matchesQ;

      card.classList.toggle('is-hidden-card', !show);
      if (show) visibleCount += 1;
    });

    getRows().forEach((row) => {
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
    });

    const totalItems = normasById.size;
    if (visibleCountEl) visibleCountEl.textContent = String(visibleCount);
    if (totalCountEl) totalCountEl.textContent = String(totalItems);
    if (selVisibleTotalEl) selVisibleTotalEl.textContent = String(visibleCount);

    if (cardsFilterEmpty) {
      cardsFilterEmpty.style.display = visibleCount === 0 && totalItems > 0 ? 'block' : 'none';
    }
    if (cardsGrid) {
      cardsGrid.style.display = visibleCount === 0 && totalItems > 0 ? 'none' : 'grid';
    }

    if (filterEmptyRow && totalItems > 0) {
      const showEmpty = visibleCount === 0;
      filterEmptyRow.hidden = !showEmpty;
      filterEmptyRow.classList.toggle('is-hidden-row', !showEmpty);
    }

    if (animate) {
      triggerCrossfade(currentViewMode === 'fichas' ? cardsContainer : scrollContainer);
    }
  }

  function setViewMode(mode: 'fichas' | 'lista') {
    currentViewMode = mode;
    viewSwitcherBtns.forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-view') === mode);
    });
    if (cardsContainer) {
      cardsContainer.style.display = mode === 'fichas' ? '' : 'none';
    }
    if (scrollContainer) {
      scrollContainer.style.display = mode === 'lista' ? '' : 'none';
    }
    filterNormas(true);
  }

  viewSwitcherBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-view') === 'lista' ? 'lista' : 'fichas';
      setViewMode(mode);
    });
  });

  orgTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      orgTabs.forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      currentOrg = (tab.getAttribute('data-org') || 'all').toLowerCase().trim();
      filterNormas(true);
    });
  });

  // Delegación en #normas-year-tabs para soportar reconstrucción dinámica tras borrados
  yearTabsContainer?.addEventListener('click', (e) => {
    const pill = (e.target as HTMLElement | null)?.closest('.normas-year-pill') as HTMLElement | null;
    if (!pill) return;
    yearTabsContainer.querySelectorAll('.normas-year-pill').forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    currentYear = (pill.getAttribute('data-year') || 'all').toLowerCase().trim();
    filterNormas(true);
  });

  searchInput?.addEventListener('input', () => filterNormas(false));
  vigenciaSelect?.addEventListener('change', () => filterNormas(true));
  vigenciaSelect?.addEventListener('input', () => filterNormas(true));

  // Controles de selección múltiple
  selectModeBtn?.addEventListener('click', () => {
    selectionModeActive = !selectionModeActive;
    syncSelectionUI();
  });

  document.addEventListener('change', (e) => {
    const cb = e.target as HTMLInputElement | null;
    if (!cb || !cb.classList.contains('norma-select-cb')) return;
    const id = cb.getAttribute('data-id') || '';
    if (!id) return;
    if (cb.checked) selectedIds.add(id);
    else selectedIds.delete(id);
    syncSelectionUI();
  });

  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.classList.contains('norma-select-cb') || target?.closest('.norma-cb-wrap')) {
      e.stopPropagation();
    }
  });

  selectAllVisibleBtn?.addEventListener('click', () => {
    const visibleIds = getVisibleNormaIds();
    visibleIds.forEach((id) => selectedIds.add(id));
    syncSelectionUI();
  });

  clearSelectionBtn?.addEventListener('click', () => {
    selectedIds.clear();
    selectionModeActive = false;
    syncSelectionUI();
  });

  function refreshDashboardStatsAndYears() {
    const allItems = Array.from(normasById.values());
    const total = allItems.length;
    const csuCount = allItems.filter((n) => String(n.organo_code || '').toLowerCase() === 'csu').length;
    const caCount = allItems.filter((n) => String(n.organo_code || '').toLowerCase() === 'ca').length;
    const recCount = allItems.filter((n) => String(n.organo_code || '').toLowerCase() === 'rectoria').length;
    const vigentesCount = allItems.filter((n) => String(n?.vigStyle?.key || '').toLowerCase() === 'vigente').length;

    const vigentesPct = total > 0 ? Math.round((vigentesCount / total) * 100) : 0;
    const csuPct = total > 0 ? Math.round((csuCount / total) * 100) : 0;
    const caPct = total > 0 ? Math.round((caCount / total) * 100) : 0;
    const recPct = total > 0 ? Math.round((recCount / total) * 100) : 0;

    const setEl = (id: string, text: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    const setBar = (id: string, pct: number) => {
      const el = document.getElementById(id) as HTMLElement | null;
      if (el) el.style.width = `${pct}%`;
    };

    setEl('normas-kpi-total', String(total));
    setEl('normas-kpi-vigentes-text', `${vigentesCount} (${vigentesPct}%)`);
    setBar('normas-kpi-vigentes-bar', vigentesPct);

    setEl('normas-kpi-csu', String(csuCount));
    setEl('normas-kpi-csu-text', `${csuPct}% del compendio`);
    setBar('normas-kpi-csu-bar', csuPct);

    setEl('normas-kpi-ca', String(caCount));
    setEl('normas-kpi-ca-text', `${caPct}% del compendio`);
    setBar('normas-kpi-ca-bar', caPct);

    setEl('normas-kpi-rec', String(recCount));
    setEl('normas-kpi-rec-text', `${recPct}% del compendio`);
    setBar('normas-kpi-rec-bar', recPct);

    setEl('normas-count-all', String(total));
    setEl('normas-count-csu', String(csuCount));
    setEl('normas-count-ca', String(caCount));
    setEl('normas-count-rectoria', String(recCount));

    // Reconstruir píldoras de años preservando baseline 2021..2026 + años activos restantes
    if (yearTabsContainer) {
      const yearsSet = new Set<number>([2026, 2025, 2024, 2023, 2022, 2021]);
      allItems.forEach((n) => {
        const yNum = parseInt(String(n.year || n.anio || ''), 10);
        if (Number.isFinite(yNum) && yNum >= 1950 && yNum <= 2150) {
          yearsSet.add(yNum);
        }
      });
      const sortedYears = Array.from(yearsSet).sort((a, b) => b - a);
      if (currentYear !== 'all' && !yearsSet.has(Number(currentYear))) {
        currentYear = 'all';
      }

      yearTabsContainer.innerHTML = '';
      const labelSpan = document.createElement('span');
      labelSpan.style.cssText =
        'font-size: 0.74rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; margin-right: 2px;';
      labelSpan.textContent = 'Año:';
      yearTabsContainer.appendChild(labelSpan);

      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = `normas-year-pill ${currentYear === 'all' ? 'active' : ''}`;
      allBtn.setAttribute('data-year', 'all');
      allBtn.textContent = 'Todos';
      yearTabsContainer.appendChild(allBtn);

      sortedYears.forEach((yr) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `normas-year-pill ${currentYear === String(yr) ? 'active' : ''}`;
        btn.setAttribute('data-year', String(yr));
        btn.textContent = String(yr);
        yearTabsContainer.appendChild(btn);
      });
    }

    if (total === 0 && cardsContainer) {
      cardsContainer.innerHTML = `
        <div class="normas-empty-state" id="normas-global-empty">
          <div class="normas-empty-icon">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M19 21V5a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"/></svg>
          </div>
          <div class="normas-empty-title">No hay actos ni normas sistematizadas actualmente</div>
          <p class="normas-empty-desc">Utilice el botón superior para radicar el primer acto administrativo oficial.</p>
        </div>
      `;
    }
  }

  // Modal amplio de solo lectura: Ver Detalle del Acto
  const detailModal = document.getElementById('norma-detail-modal');
  const detailCloseBtn = document.getElementById('btn-close-detail-modal');
  const detailFooterCloseBtn = document.getElementById('btn-footer-close-detail-modal');
  const detailNumeroEl = document.getElementById('detail-norma-numero');
  const detailTipoEl = document.getElementById('detail-norma-tipo');
  const detailVigBadgeEl = document.getElementById('detail-norma-vigencia') as HTMLElement | null;
  const detailVigDotEl = document.getElementById('detail-norma-vig-dot') as HTMLElement | null;
  const detailVigLabelEl = document.getElementById('detail-norma-vig-label');
  const detailOrganoEl = document.getElementById('detail-norma-organo');
  const detailTituloEl = document.getElementById('detail-norma-titulo');
  const detailYearEl = document.getElementById('detail-norma-year');
  const detailFechaEl = document.getElementById('detail-norma-fecha');
  const detailFechaFinWrapEl = document.getElementById('detail-norma-fecha-fin-wrap') as HTMLElement | null;
  const detailFechaFinEl = document.getElementById('detail-norma-fecha-fin');
  const detailDescriptorEl = document.getElementById('detail-norma-descriptor');
  const detailSignatarioWrapEl = document.getElementById('detail-norma-signatario-wrap') as HTMLElement | null;
  const detailSignatarioEl = document.getElementById('detail-norma-signatario');
  const detailObsEl = document.getElementById('detail-norma-observaciones');
  const detailDocBoxEl = document.getElementById('detail-norma-doc-box') as HTMLElement | null;
  const detailDocHasEl = document.getElementById('detail-norma-doc-has') as HTMLElement | null;
  const detailDocEmptyEl = document.getElementById('detail-norma-doc-empty') as HTMLElement | null;
  const detailDocFilenameEl = document.getElementById('detail-norma-doc-filename');
  const detailDocViewEl = document.getElementById('detail-norma-doc-view') as HTMLAnchorElement | null;
  const detailDocDownloadEl = document.getElementById('detail-norma-doc-download') as HTMLAnchorElement | null;
  const detailDocAttachBtn = document.getElementById('detail-norma-doc-attach-btn') as HTMLButtonElement | null;
  const detailAttachDefaultHtml = detailDocAttachBtn?.innerHTML || '';
  const tableBodyEl = document.getElementById('normas-table-body');
  let activeDetailNormaId: string | null = null;

  function renderDetailDocSection(norma: any) {
    const hasDoc = Boolean(norma?.archivo_url);
    if (detailDocBoxEl) {
      detailDocBoxEl.classList.toggle('is-has-doc', hasDoc);
    }

    if (hasDoc) {
      const fileName = String(norma.archivo_nombre || `${norma.tipo || 'Acto'}_${norma.numero || ''}.pdf`).trim();
      const safeUrl = String(norma.archivo_url || '');

      if (detailDocFilenameEl) detailDocFilenameEl.textContent = fileName;
      if (detailDocViewEl) detailDocViewEl.href = safeUrl;
      if (detailDocDownloadEl) {
        detailDocDownloadEl.href = safeUrl;
        detailDocDownloadEl.setAttribute('download', fileName);
      }

      if (detailDocHasEl) detailDocHasEl.style.display = 'flex';
      if (detailDocEmptyEl) detailDocEmptyEl.style.display = 'none';
    } else {
      const id = String(norma?.id || '');
      const label = `${norma?.tipo || ''} ${norma?.numero || ''}`.trim();

      if (detailDocAttachBtn) {
        detailDocAttachBtn.disabled = false;
        if (detailAttachDefaultHtml) detailDocAttachBtn.innerHTML = detailAttachDefaultHtml;
        detailDocAttachBtn.setAttribute('data-id', id);
        detailDocAttachBtn.setAttribute('data-label', label);
      }

      if (detailDocHasEl) detailDocHasEl.style.display = 'none';
      if (detailDocEmptyEl) detailDocEmptyEl.style.display = 'flex';
    }
  }

  function openDetailModal(norma: any) {
    if (!detailModal || !norma) return;
    activeDetailNormaId = String(norma.id || '');

    if (detailNumeroEl) detailNumeroEl.textContent = norma.numero || 'Sin consecutivo';
    if (detailTipoEl) detailTipoEl.textContent = norma.tipo || 'Acto';

    if (detailVigBadgeEl && norma.vigStyle) {
      const vigKey = String(norma.vigStyle.key || 'vigente');
      detailVigBadgeEl.setAttribute('data-vig-key', vigKey);
      detailVigBadgeEl.style.background = '';
      detailVigBadgeEl.style.color = '';
      detailVigBadgeEl.style.border = '';
    }
    if (detailVigDotEl) {
      detailVigDotEl.style.background = '';
    }
    if (detailVigLabelEl) {
      detailVigLabelEl.textContent = norma?.vigStyle?.label || norma.vigencia || 'Vigente';
    }

    if (detailOrganoEl) {
      detailOrganoEl.textContent = norma.organo || norma?.organStyle?.label || 'Órgano Colegiado';
    }
    if (detailTituloEl) {
      detailTituloEl.textContent = norma.titulo || 'Sin título oficial registrado';
    }
    if (detailYearEl) detailYearEl.textContent = String(norma.year || norma.anio || '—');
    if (detailFechaEl) detailFechaEl.textContent = norma.fecha || 'Sin fecha registrada';

    const fin = String(norma.fecha_fin_vigencia || '').trim();
    if (detailFechaFinWrapEl && detailFechaFinEl) {
      if (fin) {
        detailFechaFinEl.textContent = fin;
        detailFechaFinWrapEl.style.display = 'flex';
      } else {
        detailFechaFinWrapEl.style.display = 'none';
      }
    }
    if (detailSignatarioWrapEl) {
      detailSignatarioWrapEl.classList.toggle('normas-detail-meta-span', Boolean(fin));
    }

    if (detailDescriptorEl) {
      detailDescriptorEl.textContent = String(norma.descriptor || '').trim() || 'Sin descriptor temático';
    }
    if (detailSignatarioEl) {
      detailSignatarioEl.textContent = String(norma.signatarios || '').trim() || 'Secretaría General / Rectoría';
    }

    const obsText =
      String(norma.observaciones || '').trim() ||
      (norma.resumen && norma.resumen !== norma.titulo ? String(norma.resumen).trim() : '') ||
      'Sin observaciones registradas';
    if (detailObsEl) detailObsEl.textContent = obsText;

    renderDetailDocSection(norma);

    detailModal.classList.add('open');
    detailModal.style.display = 'flex';
  }

  function closeDetailModal() {
    if (!detailModal) return;
    detailModal.classList.remove('open');
    detailModal.style.display = 'none';
    activeDetailNormaId = null;
  }

  detailCloseBtn?.addEventListener('click', closeDetailModal);
  detailFooterCloseBtn?.addEventListener('click', closeDetailModal);
  detailModal?.addEventListener('click', (e) => {
    if (e.target === detailModal) closeDetailModal();
  });

  // Modal unificado Radicar / Editar Acto
  const modal = document.getElementById('new-norma-modal');
  const modalTitle = document.getElementById('norma-modal-title');
  const openBtn = document.getElementById('btn-open-new-norma-modal');
  const closeBtn = document.getElementById('btn-close-new-norma-modal');
  const cancelBtn = document.getElementById('btn-cancel-norma');
  const form = document.getElementById('form-new-norma') as HTMLFormElement | null;
  const submitBtn = document.getElementById('btn-submit-norma') as HTMLButtonElement | null;
  const modalDeleteBtn = document.getElementById('btn-modal-delete-norma') as HTMLButtonElement | null;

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
  const currentDocCard = document.getElementById('norma-current-doc-card') as HTMLElement | null;
  const currentDocNameEl = document.getElementById('norma-current-doc-name');
  const currentDocLink = document.getElementById('norma-current-doc-link') as HTMLAnchorElement | null;
  const deletePdfBtn = document.getElementById('btn-norma-delete-pdf') as HTMLButtonElement | null;
  const uploadDropzoneWrap = document.getElementById('norma-upload-dropzone-wrap') as HTMLElement | null;
  const quickPdfInput = document.getElementById('norma-quick-pdf-input') as HTMLInputElement | null;
  const canAttachNormaPdf = detailModal?.getAttribute('data-can-attach') === 'true';

  function syncModalDocState(norma?: any | null) {
    const hasDoc = Boolean(norma?.archivo_url);
    if (currentDocCard) {
      currentDocCard.style.display = hasDoc ? 'flex' : 'none';
    }
    if (currentDocNameEl) {
      currentDocNameEl.textContent = String(norma?.archivo_nombre || 'Documento_Soporte.pdf');
    }
    if (currentDocLink) {
      currentDocLink.href = hasDoc ? String(norma.archivo_url) : '#';
    }
    if (uploadDropzoneWrap) {
      uploadDropzoneWrap.style.display = hasDoc ? 'none' : 'block';
    }
    if (fileLabel && !fileInput?.files?.length) {
      fileLabel.textContent = 'Ningún documento adjunto (opcional)';
      fileLabel.style.color = '';
      fileLabel.style.fontWeight = 'normal';
    }
  }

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
    if (modalDeleteBtn) modalDeleteBtn.style.display = 'none';
    if (organoSelect) organoSelect.value = 'csu';
    ensureYearSelectOption('2026');
    setTipoSelectValue('');
    if (vigenciaFormSelect) vigenciaFormSelect.value = 'Vigente';
    if (fechaFinInput) fechaFinInput.value = '';
    if (observacionesInput) observacionesInput.value = '';
    syncModalDocState(null);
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
    if (modalTitle) modalTitle.textContent = `Editar Acto · ${norma.numero || norma.tipo || ''}`.trim();
    if (submitBtn) submitBtn.textContent = 'Guardar Cambios';
    if (modalDeleteBtn) modalDeleteBtn.style.display = 'inline-flex';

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

    syncModalDocState(norma);

    syncSelectUi(organoSelect);
    syncSelectUi(yearSelect);
    syncSelectUi(vigenciaFormSelect);

    if (modal) {
      modal.classList.add('open');
      modal.style.display = 'flex';
    }
  }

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

  // Abrir modal de consulta (solo lectura) al hacer clic en cualquier área libre de la ficha o fila
  cardsGrid?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (
      target.closest(
        'a, button, input, label, .norma-cb-wrap, .norma-card-doc-slot, .norma-card-quick-actions'
      )
    ) {
      return;
    }
    const card = target.closest('.norma-card') as HTMLElement | null;
    const id = card?.getAttribute('data-id') || '';
    const norma = id ? normasById.get(id) : null;
    if (norma) {
      openDetailModal(norma);
    }
  });

  cardsGrid?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const target = e.target as HTMLElement | null;
    if (!target || !target.classList.contains('norma-card')) return;
    e.preventDefault();
    const id = target.getAttribute('data-id') || '';
    const norma = id ? normasById.get(id) : null;
    if (norma) openDetailModal(norma);
  });

  tableBodyEl?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (
      target.closest(
        'a, button, input, label, .norma-select-cb, .norma-doc-actions, .norma-col-actions-td'
      )
    ) {
      return;
    }
    const row = target.closest('.norma-row') as HTMLElement | null;
    const id = row?.getAttribute('data-id') || '';
    const norma = id ? normasById.get(id) : null;
    if (norma) {
      openDetailModal(norma);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && detailModal?.classList.contains('open')) {
      closeDetailModal();
    }
  });

  document.addEventListener('click', (e) => {
    const editBtn = (e.target as HTMLElement | null)?.closest('.btn-norma-edit') as HTMLElement | null;
    if (!editBtn) return;
    e.stopPropagation();
    const id = editBtn.getAttribute('data-id') || '';
    const norma = normasById.get(id);
    if (!norma) {
      (window as any).showToast?.('No se encontró la información del acto seleccionado.', 'error');
      return;
    }
    openEditModal(norma);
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

  // Carga rápida posterior de PDF/DOCX sin recrear el acto (sincroniza Ficha + Fila)
  let pendingQuickAttachNormaId: string | null = null;
  let pendingQuickAttachTrigger: HTMLButtonElement | null = null;

  function syncActionSlotsForNorma(normaId: string, normaData: any) {
    if (activeDetailNormaId === normaId && detailModal?.classList.contains('open')) {
      renderDetailDocSection(normaData);
    }

    const hasDoc = Boolean(normaData?.archivo_url);
    const safeUrl = String(normaData?.archivo_url || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;');
    const safeName = String(normaData?.archivo_nombre || 'Soporte.pdf')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;');
    const safeLabel = String(`${normaData?.tipo || ''} ${normaData?.numero || ''}`.trim() || 'este acto')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;');

    document
      .querySelectorAll<HTMLElement>(`[data-norma-actions="${CSS.escape(normaId)}"]`)
      .forEach((slot) => {
        const kind = slot.getAttribute('data-actions-kind');
        if (kind === 'card') {
          if (hasDoc) {
            slot.innerHTML = `
              <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="btn-norma-download btn-norma-view-pdf" title="Ver documento: ${safeName}">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                <span>Ver PDF</span>
              </a>
              <a href="${safeUrl}" download="${safeName}" class="btn-norma-icon-btn" title="Descargar soporte" aria-label="Descargar soporte">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              </a>
            `;
          } else {
            slot.innerHTML = `
              <span class="norma-sin-pdf-badge" title="Pendiente de soporte documental">Sin PDF</span>
              ${
                canAttachNormaPdf
                  ? `
                <button
                  type="button"
                  class="btn-norma-download btn-norma-attach-pdf"
                  data-id="${normaId.replace(/"/g, '&quot;')}"
                  data-label="${safeLabel}"
                  title="Adjuntar documento soporte (PDF / DOCX)"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                  <span>Adjuntar PDF</span>
                </button>
              `
                  : ''
              }
            `;
          }
        } else {
          const editBtn = slot.querySelector('.btn-norma-edit');
          const delBtn = slot.querySelector('.btn-norma-delete');
          if (hasDoc) {
            slot.innerHTML = `
              <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="btn-norma-download" title="Ver documento: ${safeName}" style="text-decoration: none;">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                <span>Ver</span>
              </a>
              <a href="${safeUrl}" download="${safeName}" class="btn-norma-download" title="Descargar documento" style="text-decoration: none;">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                <span>Descargar</span>
              </a>
            `;
          } else {
            slot.innerHTML = `
              <span class="norma-sin-pdf-badge" title="Pendiente de soporte documental">Sin PDF</span>
              ${
                canAttachNormaPdf
                  ? `
                <button
                  type="button"
                  class="btn-norma-download btn-norma-attach-pdf"
                  data-id="${normaId.replace(/"/g, '&quot;')}"
                  data-label="${safeLabel}"
                  title="Adjuntar documento soporte (PDF / DOCX)"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                  <span>Adjuntar PDF</span>
                </button>
              `
                  : ''
              }
            `;
          }
          if (editBtn) slot.appendChild(editBtn);
          if (delBtn) slot.appendChild(delBtn);
        }
      });
  }

  deletePdfBtn?.addEventListener('click', async () => {
    const id = (editIdInput?.value || '').trim();
    if (!id) return;
    const current = normasById.get(id);
    const docName = current?.archivo_nombre || 'el documento adjunto';

    const ok = typeof (window as any).showConfirm === 'function'
      ? await (window as any).showConfirm(`¿Eliminar el documento "${docName}" de este acto?`, 'Eliminar PDF')
      : window.confirm(`¿Eliminar el documento "${docName}" de este acto?`);
    if (!ok) return;

    const origHtml = deletePdfBtn.innerHTML;
    deletePdfBtn.disabled = true;
    deletePdfBtn.textContent = 'Eliminando...';

    try {
      const res = await fetch('/api/normas/adjuntar-pdf', {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Error eliminando el soporte PDF.');
      }

      const updatedNorma = {
        ...(current || {}),
        ...(data.norma || {}),
        archivo_url: null,
        archivo_nombre: null,
      };
      normasById.set(id, updatedNorma);
      if (fileInput) fileInput.value = '';
      syncModalDocState(updatedNorma);
      syncActionSlotsForNorma(id, updatedNorma);

      (window as any).showToast?.('Documento PDF eliminado. Ya puede subir uno nuevo o cerrar.', 'success');
    } catch (err: any) {
      (window as any).showToast?.(err?.message || 'No se pudo eliminar el documento PDF.', 'error');
    } finally {
      deletePdfBtn.disabled = false;
      deletePdfBtn.innerHTML = origHtml;
    }
  });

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
      const updatedNorma = {
        ...prev,
        ...(data.norma || {}),
        archivo_url: data.archivo_url,
        archivo_nombre: data.archivo_nombre,
      };
      normasById.set(normaId, updatedNorma);
      syncActionSlotsForNorma(normaId, updatedNorma);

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

  document.addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement | null)?.closest('.btn-norma-attach-pdf') as HTMLButtonElement | null;
    if (!btn) return;
    e.stopPropagation();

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

  // =========================================================================
  // MODAL PROPIO DE CONFIRMACIÓN DE ELIMINACIÓN (Individual y en Lote)
  // =========================================================================
  const deleteConfirmModal = document.getElementById('norma-delete-confirm-modal');
  const closeDeleteModalBtn = document.getElementById('btn-close-delete-modal');
  const cancelDeleteBtn = document.getElementById('btn-cancel-delete-normas');
  const confirmDeleteBtn = document.getElementById('btn-confirm-delete-normas') as HTMLButtonElement | null;
  const deleteTitleEl = document.getElementById('norma-delete-confirm-title');
  const deleteMsgEl = document.getElementById('norma-delete-confirm-message');
  const deleteSubEl = document.getElementById('norma-delete-confirm-sub');

  let pendingDeleteIds: string[] = [];
  let isDeletingBatch = false;

  function openDeleteConfirmModal(ids: string[]) {
    const cleanIds = Array.from(new Set(ids.map((v) => String(v || '').trim()).filter(Boolean)));
    if (cleanIds.length === 0 || !deleteConfirmModal) return;

    pendingDeleteIds = cleanIds;

    if (cleanIds.length === 1) {
      const norma = normasById.get(cleanIds[0]!);
      const consecutivo = norma?.numero || norma?.tipo || cleanIds[0];
      const rawTitle = String(norma?.titulo || '').trim();
      const shortTitle = rawTitle.length > 110 ? `${rawTitle.slice(0, 107)}...` : rawTitle;

      if (deleteTitleEl) deleteTitleEl.textContent = 'Eliminar acto administrativo';
      if (deleteMsgEl) {
        deleteMsgEl.textContent = shortTitle
          ? `¿Eliminar permanentemente "${consecutivo}" — "${shortTitle}"?`
          : `¿Eliminar permanentemente el acto "${consecutivo}"?`;
      }
      if (deleteSubEl) {
        deleteSubEl.textContent = norma?.archivo_url
          ? 'Se eliminará también su documento soporte adjunto en el almacenamiento institucional.'
          : 'Esta acción no se puede deshacer y quedará registrada en la bitácora de Auditoría.';
      }
    } else {
      if (deleteTitleEl) deleteTitleEl.textContent = 'Eliminar actos en lote';
      if (deleteMsgEl) {
        deleteMsgEl.textContent = `Vas a eliminar ${cleanIds.length} actos administrativos de forma permanente.`;
      }
      if (deleteSubEl) {
        deleteSubEl.textContent =
          'Se eliminarán también sus archivos adjuntos en almacenamiento si los tuvieran. Esta acción quedará registrada en Auditoría.';
      }
    }

    if (confirmDeleteBtn) {
      confirmDeleteBtn.disabled = false;
      confirmDeleteBtn.textContent = `Confirmar eliminación (${cleanIds.length})`;
    }

    deleteConfirmModal.classList.add('open');
    deleteConfirmModal.style.display = 'flex';
  }

  function closeDeleteConfirmModal() {
    if (isDeletingBatch || !deleteConfirmModal) return;
    deleteConfirmModal.classList.remove('open');
    deleteConfirmModal.style.display = 'none';
    pendingDeleteIds = [];
  }

  closeDeleteModalBtn?.addEventListener('click', closeDeleteConfirmModal);
  cancelDeleteBtn?.addEventListener('click', closeDeleteConfirmModal);
  deleteConfirmModal?.addEventListener('click', (e) => {
    if (e.target === deleteConfirmModal) closeDeleteConfirmModal();
  });

  // Disparo individual desde botón papelera (Ficha o Lista)
  document.addEventListener('click', (e) => {
    const delBtn = (e.target as HTMLElement | null)?.closest('.btn-norma-delete') as HTMLElement | null;
    if (!delBtn) return;
    e.stopPropagation();
    const id = delBtn.getAttribute('data-id') || '';
    if (id) openDeleteConfirmModal([id]);
  });

  // Disparo individual desde el pie izquierdo del Modal de Edición
  modalDeleteBtn?.addEventListener('click', () => {
    const id = (editIdInput?.value || '').trim();
    if (id) openDeleteConfirmModal([id]);
  });

  // Disparo masivo desde barra de selección
  deleteSelectedBtn?.addEventListener('click', () => {
    const ids = Array.from(selectedIds);
    if (ids.length > 0) openDeleteConfirmModal(ids);
  });

  confirmDeleteBtn?.addEventListener('click', async () => {
    if (isDeletingBatch || pendingDeleteIds.length === 0) return;

    isDeletingBatch = true;
    const countTarget = pendingDeleteIds.length;
    confirmDeleteBtn.disabled = true;
    confirmDeleteBtn.textContent = 'Eliminando...';

    try {
      const res = await fetch('/api/cuerpos-colegiados/eliminar-lote', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: pendingDeleteIds }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Error eliminando actos en el servidor.');
      }

      const deletedIds: string[] = Array.isArray(data.deletedIds) ? data.deletedIds : pendingDeleteIds;
      const deletedCount = Number(data.deletedCount) || deletedIds.length;

      deletedIds.forEach((delId) => {
        normasById.delete(delId);
        selectedIds.delete(delId);
        document
          .querySelectorAll<HTMLElement>(`.norma-card[data-id="${CSS.escape(delId)}"], .norma-row[data-id="${CSS.escape(delId)}"]`)
          .forEach((el) => el.remove());
      });

      selectionModeActive = false;
      isDeletingBatch = false;
      closeDeleteConfirmModal();

      if (editIdInput?.value && deletedIds.includes(editIdInput.value)) {
        closeModal();
      }

      refreshDashboardStatsAndYears();
      syncSelectionUI();
      filterNormas(false);

      const toastMsg =
        deletedCount === 1
          ? `Se eliminó "${data?.sample?.[0] || 'el acto'}" correctamente.`
          : `Se eliminaron ${deletedCount} actos correctamente.`;
      (window as any).showToast?.(toastMsg, 'success');
    } catch (err: any) {
      console.error('Error eliminando actos:', err);
      (window as any).showToast?.(err?.message || 'Error al eliminar actos.', 'error');
      isDeletingBatch = false;
      confirmDeleteBtn.disabled = false;
      confirmDeleteBtn.textContent = `Confirmar eliminación (${countTarget})`;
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

  syncSelectionUI();
  filterNormas(false);
}
