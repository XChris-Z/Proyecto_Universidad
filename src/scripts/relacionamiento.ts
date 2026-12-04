// src/scripts/relacionamiento.ts
// Lógica de cliente para Relacionamiento Institucional y Convenios con Supabase

import { supabase } from '@lib/supabase';
import { logSystemActivity, getClientAuditActor } from '@lib/audit';
import { consumeImportFlashToast, initExcelImportModal } from '@scripts/excel-import-modal';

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
  const modal = document.getElementById('new-convenio-modal');
  const openBtn = document.getElementById('btn-open-convenio-modal');
  const closeBtn = document.getElementById('btn-close-new-conv-modal');
  const cancelBtn = document.getElementById('btn-cancel-new-conv');
  const form = document.getElementById('new-convenio-form') as HTMLFormElement | null;
  const submitBtn = document.getElementById('btn-submit-convenio') as HTMLButtonElement | null;

  function openModal() {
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
  }

  openBtn?.addEventListener('click', openModal);
  closeBtn?.addEventListener('click', closeModal);
  cancelBtn?.addEventListener('click', closeModal);

  // Filtrado de pestañas y buscador en tiempo real
  const tabButtons = document.querySelectorAll('#convenios-module-tabs .module-tab-btn');
  const cards = document.querySelectorAll('.convenio-card') as NodeListOf<HTMLElement>;
  const searchInput = document.getElementById('convenios-search-input') as HTMLInputElement | null;
  let currentFilter = 'all';

  function filterConvenios() {
    const q = (searchInput?.value || '').toLowerCase().trim();
    cards.forEach(card => {
      const tipo = card.getAttribute('data-tipo');
      const text = card.textContent?.toLowerCase() || '';
      const matchesTab = currentFilter === 'all' || tipo === currentFilter;
      const matchesQ = !q || text.includes(q);

      card.style.display = (matchesTab && matchesQ) ? '' : 'none';
    });
  }

  tabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      tabButtons.forEach(b => b.classList.remove('active'));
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

  const cuantiaInput = document.getElementById('input-conv-cuantia') as HTMLInputElement | null;
  const inicioInput = document.getElementById('input-conv-inicio') as HTMLInputElement | null;
  const finInput = document.getElementById('input-conv-fin') as HTMLInputElement | null;

  cuantiaInput?.addEventListener('blur', () => {
    const formatted = formatCuantiaInputValue(cuantiaInput.value);
    if (formatted) cuantiaInput.value = formatted;
  });

  inicioInput?.addEventListener('change', () => {
    if (finInput && inicioInput.value) {
      finInput.min = inicioInput.value;
    }
  });

  // Guardar convenio en Supabase
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const tipo = (document.getElementById('select-conv-tipo') as HTMLSelectElement).value;
    const numero = (document.getElementById('input-conv-numero') as HTMLInputElement).value.trim();
    const entidad = (document.getElementById('input-conv-entidad') as HTMLInputElement).value.trim();
    const objeto = (document.getElementById('input-conv-objeto') as HTMLTextAreaElement).value.trim();
    const inicio = inicioInput?.value || '';
    const fin = finInput?.value || '';
    const supervisor = (document.getElementById('input-conv-supervisor') as HTMLInputElement).value.trim() || 'Secretaría General';
    const rawCuantia = cuantiaInput?.value.trim() || '';
    const cuantia = rawCuantia ? formatCuantiaInputValue(rawCuantia) : 'Sin cuantía';

    if (inicio && fin && fin < inicio) {
      (window as any).showToast?.('La fecha de terminación debe ser igual o posterior a la fecha de inicio.', 'error');
      finInput?.focus();
      return;
    }

    let tipoLabel = 'Cooperación Nacional';
    if (tipo === 'gubernamental') tipoLabel = 'Ente Gubernamental';
    else if (tipo === 'internacional') tipoLabel = 'Cooperación Internacional';

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Guardando Convenio...';
    }

    try {
      const { error } = await supabase
        .from('convenios')
        .insert({
          id: 'conv-' + Date.now(),
          tipo,
          tipo_label: tipoLabel,
          numero,
          entidad,
          objeto,
          inicio,
          fin,
          cuantia,
          supervisor,
          estado: 'Activo / En Ejecución',
          archivo_minuta: `${numero.replace(/\s+/g, '_')}.pdf`
        } as any);

      if (error) {
        (window as any).showToast('Error al guardar convenio: ' + error.message);
        return;
      }

      await logSystemActivity({
        actor: getClientAuditActor(),
        action: 'Registro de Convenio Institucional',
        actionType: 'GESTION',
        entity: 'Convenios y Cooperación',
        entityId: numero,
        details: `Se registró el convenio ${numero} con ${entidad} (${tipoLabel}).`,
        severity: 'INFO'
      });

      (window as any).showToast(`Convenio "${numero}" registrado exitosamente.`);
      closeModal();
      window.location.reload();
    } catch (err: any) {
      (window as any).showToast('Error de conexión al servidor: ' + err.message);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Guardar Convenio';
      }
    }
  });
}
