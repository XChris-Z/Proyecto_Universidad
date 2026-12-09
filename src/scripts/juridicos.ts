// src/scripts/juridicos.ts
// Lógica de cliente para Asuntos Jurídicos y Normativos en Supabase

import { supabase } from '@lib/supabase';
import { logSystemActivity, getClientAuditActor } from '@lib/audit';

let activeTab = 'brechas';
let casosList: any[] = [];
let jurSearchQuery = '';

export async function initJuridicos() {
  const container = document.getElementById('juridicos-tab-content');
  const tabs = document.querySelectorAll('#juridicos-module-tabs .module-tab-btn');
  const searchInput = document.getElementById('juridicos-search-input') as HTMLInputElement | null;

  searchInput?.addEventListener('input', () => {
    jurSearchQuery = (searchInput.value || '').toLowerCase().trim();
    renderContent();
  });

  // Cargar casos reales desde Supabase
  async function loadCasos() {
    try {
      const { data, error } = await supabase
        .from('juridicos_casos' as any)
        .select('*')
        .order('created_at', { ascending: false });

      if (!error && data) {
        casosList = data;
      }
    } catch (err) {
      console.warn('Error cargando casos jurídicos de Supabase:', err);
    }
    updateCounts();
    renderContent();
  }

  function updateCounts() {
    const elBrechas = document.getElementById('jcount-brechas');
    const elConceptos = document.getElementById('jcount-conceptos');
    const elLitigios = document.getElementById('jcount-litigios');
    const elAuditorias = document.getElementById('jcount-auditorias');
    const elDirectivas = document.getElementById('jcount-directivas');

    if (elBrechas) elBrechas.textContent = String(casosList.filter(c => c.categoria === 'brechas').length);
    if (elConceptos) elConceptos.textContent = String(casosList.filter(c => c.categoria === 'conceptos').length);
    if (elLitigios) elLitigios.textContent = String(casosList.filter(c => c.categoria === 'litigios').length);
    if (elAuditorias) elAuditorias.textContent = String(casosList.filter(c => c.categoria === 'auditorias').length);
    if (elDirectivas) elDirectivas.textContent = String(casosList.filter(c => c.categoria === 'directivas').length);
  }

  function renderEmptyState(label: string) {
    if (!container) return;
    container.innerHTML = `
      <div style="text-align: center; padding: 48px 16px; color: var(--text-muted); background: var(--bg-surface-elevated); border-radius: var(--radius-md); border: 1px dashed var(--border-color);">
        <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" style="color: var(--verde-principal); margin-bottom: 8px; flex-shrink: 0;"><path d="M12 3v18"/><path d="M7 21h10"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/><path d="m2 16 3-9 3 9c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m16 16 3-9 3 9c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/></svg>
        <div style="font-weight: 700; color: var(--text-main); font-size: 1rem;">No hay ${label} registrados actualmente</div>
        <p style="font-size: 0.85rem; margin-top: 4px;">Utilice el botón superior para registrar un nuevo asunto en la Oficina Asesora Jurídica.</p>
      </div>
    `;
  }

  function renderContent() {
    if (!container) return;
    updateCounts();

    let currentItems = casosList.filter(c => c.categoria === activeTab);
    if (jurSearchQuery) {
      currentItems = currentItems.filter(c => 
        String(c.titulo || '').toLowerCase().includes(jurSearchQuery) ||
        String(c.expediente || '').toLowerCase().includes(jurSearchQuery) ||
        String(c.despacho || '').toLowerCase().includes(jurSearchQuery) ||
        String(c.estado || '').toLowerCase().includes(jurSearchQuery) ||
        String(c.observaciones || '').toLowerCase().includes(jurSearchQuery)
      );
    }

    if (currentItems.length === 0) {
      const labels: Record<string, string> = {
        brechas: 'revisiones reglamentarias',
        conceptos: 'conceptos jurídicos',
        litigios: 'litigios o procesos judiciales',
        auditorias: 'auditorías de entes de control',
        directivas: 'directivas ni circulares'
      };
      renderEmptyState(labels[activeTab] || 'expedientes');
      return;
    }

    container.innerHTML = `
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px;">
        ${currentItems.map(c => `
          <div style="background: var(--bg-surface); border: 1.5px solid var(--border-color); border-radius: 12px; padding: 20px; display: flex; flex-direction: column; justify-content: space-between; box-shadow: 0 2px 8px rgba(0,0,0,0.03); min-width: 0; overflow-wrap: anywhere; transition: all 0.2s ease;">
            <div>
              <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px; gap: 8px;">
                <span class="badge" style="background: var(--bg-subtle); color: var(--brand-primary-text); border: 1px solid var(--brand-primary-border); font-size: 0.72rem; font-weight: 800; padding: 2px 8px; border-radius: 6px;">
                  ${c.organo_competente || 'Oficina Jurídica'}
                </span>
                <span style="font-size: 0.70rem; font-weight: 800; color: var(--brand-gold-text); background: var(--badge-amber-bg); border: 1px solid var(--brand-gold-border); padding: 2px 8px; border-radius: 6px;">
                  ${c.estado || 'En Formulación'}
                </span>
              </div>
              <h4 style="font-size: 1.02rem; font-weight: 800; color: var(--text-primary); margin: 4px 0 6px 0; line-height: 1.35;">
                ${c.titulo}
              </h4>
              ${c.mandato_ley ? `
                <div style="font-size: 0.74rem; color: var(--text-muted); margin-bottom: 8px;">
                  Referencia / Radicado: <strong style="color: var(--brand-primary-text);">${c.mandato_ley}</strong>
                </div>
              ` : ''}
              <p style="font-size: 0.82rem; color: var(--text-muted); line-height: 1.45; margin: 0 0 12px 0;">
                ${c.justificacion}
              </p>
            </div>
            <div style="border-top: 1px solid var(--border-color); padding-top: 12px; font-size: 0.74rem; color: var(--text-muted); display: flex; justify-content: space-between; align-items: center;">
              <span>Registrado en Plataforma</span>
              <strong>${new Date(c.created_at).toLocaleDateString('es-CO')}</strong>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      activeTab = tab.getAttribute('data-jtab') || 'brechas';
      renderContent();
    });
  });

  // Modal para registrar asunto jurídico
  const modal = document.getElementById('new-gap-modal');
  const openBtn = document.getElementById('btn-open-gap-modal');
  const closeBtn = document.getElementById('btn-close-gap-modal');
  const cancelBtn = document.getElementById('btn-cancel-gap');
  const form = document.getElementById('form-new-gap') as HTMLFormElement | null;
  const submitBtn = document.getElementById('btn-submit-gap') as HTMLButtonElement | null;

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
  };

  closeBtn?.addEventListener('click', closeModal);
  cancelBtn?.addEventListener('click', closeModal);

  // Envío del formulario
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const categoria = (document.getElementById('new-gap-categoria') as HTMLSelectElement).value;
    const titulo = (document.getElementById('new-gap-titulo') as HTMLInputElement).value.trim();
    const mandato = (document.getElementById('new-gap-mandato') as HTMLInputElement).value.trim();
    const organo = (document.getElementById('new-gap-organo') as HTMLSelectElement).value;
    const justificacion = (document.getElementById('new-gap-justificacion') as HTMLTextAreaElement).value.trim();

    const newId = `jur-${Date.now().toString(36)}`;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Guardando...';
    }

    try {
      const { error } = await supabase.from('juridicos_casos' as any).insert([{
        id: newId,
        categoria,
        titulo,
        mandato_ley: mandato,
        organo_competente: organo,
        justificacion,
        estado: 'En Formulación',
        created_at: new Date().toISOString()
      }] as any);

      if (error) throw error;

      await logSystemActivity({
        actor: getClientAuditActor(),
        action: 'Registro de Asunto Jurídico',
        actionType: 'GESTION',
        entity: 'Oficina Asesora Jurídica',
        entityId: newId,
        details: `Se registró el asunto jurídico "${titulo}" (${categoria}).`,
        severity: 'INFO'
      });

      (window as any).showToast(`Asunto jurídico "${titulo}" registrado exitosamente.`);
      closeModal();
      form.reset();
      await loadCasos();
    } catch (err: any) {
      console.error('Error guardando caso jurídico:', err);
      (window as any).showToast('Error al guardar asunto: ' + (err.message || 'Error en el servidor'));
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Guardar Asunto';
      }
    }
  });

  await loadCasos();
}
