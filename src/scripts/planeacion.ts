// src/scripts/planeacion.ts
// Lógica de cliente para Planeación y Gestión CSU (con soporte adjunto vía /api/planeacion)

let currentPlanTab = 'financieros';
let informesList: any[] = [];
let planSearchQuery = '';
let selectedFile: File | null = null;
let existingArchivoUrl: string | null = null;
let existingArchivoNombre: string | null = null;
let existingArchivoTamano: number | null = null;
let removeExistingArchivo = false;
let editingPeriodoFallback = '';

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const ALLOWED_EXTS = new Set(['pdf', 'xlsx', 'xls', 'docx', 'doc', 'pptx']);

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
  if (!bytes || bytes <= 0) return 'Adjunto';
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

function parseMoneyDigits(raw?: string | number | null): number {
  const clean = String(raw ?? '').replace(/[^\d]/g, '');
  if (!clean) return 0;
  const parsed = Number(clean);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDigitsWithDots(digits: string): string {
  const normalized = digits.replace(/^0+(?=\d)/, '');
  return normalized.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function formatCopDisplay(raw?: string | number | null): string {
  const str = String(raw ?? '').trim();
  if (!str) return '$ 0';
  const stripped = str.replace(/COP/gi, '').replace(/\$/g, '').trim();
  if (/^[\d.\s,]+$/.test(stripped)) {
    const digits = stripped.replace(/[^\d]/g, '');
    if (!digits) return '$ 0';
    return `$ ${formatDigitsWithDots(digits)}`;
  }
  return str;
}

const MONTHS_ES_FULL = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

function formatDateDmy(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function parsePeriodoRangeToIso(periodo?: string | null): { startIso: string; endIso: string } {
  const matches = Array.from(String(periodo || '').matchAll(/(\d{2})\/(\d{2})\/(\d{4})/g));
  if (matches.length >= 2) {
    const [, sd, sm, sy] = matches[0]!;
    const [, ed, em, ey] = matches[1]!;
    return { startIso: `${sy}-${sm}-${sd}`, endIso: `${ey}-${em}-${ed}` };
  }
  return { startIso: '', endIso: '' };
}

function buildPeriodoLabel(fechaInicio: string, fechaFin: string): string {
  if (!fechaInicio || !fechaFin) return '';
  const startMatch = fechaInicio.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const endMatch = fechaFin.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const startDmy = formatDateDmy(fechaInicio);
  const endDmy = formatDateDmy(fechaFin);

  if (startMatch && endMatch && startMatch[1] === endMatch[1] && startMatch[2] === endMatch[2]) {
    const monthName = MONTHS_ES_FULL[parseInt(startMatch[2]!, 10) - 1] || '';
    if (monthName) {
      return `${monthName} ${startMatch[1]} (${startDmy} - ${endDmy})`;
    }
  }
  return `${startDmy} - ${endDmy}`;
}

export async function initPlaneacion() {
  const boardEl = document.querySelector<HTMLElement>('.planeacion-board');
  const canEdit = boardEl?.getAttribute('data-can-edit') === 'true';
  const canDelete = boardEl?.getAttribute('data-can-delete') === 'true';
  const container = document.getElementById('planeacion-tab-content');
  const tabs = document.querySelectorAll('#planeacion-module-tabs .module-tab-btn');
  const searchInput = document.getElementById('planeacion-search-input') as HTMLInputElement | null;
  const quickDocInput = document.getElementById('plan-quick-doc-input') as HTMLInputElement | null;
  let quickAttachTargetId = '';

  searchInput?.addEventListener('input', () => {
    planSearchQuery = (searchInput.value || '').toLowerCase().trim();
    renderContent();
  });

  async function loadInformes() {
    try {
      const res = await fetch(`/api/planeacion?_ts=${Date.now()}`, { method: 'GET', cache: 'no-store' });
      const payload = await res.json();
      if (res.ok && payload?.success && Array.isArray(payload.informes)) {
        informesList = payload.informes;
      } else {
        throw new Error(payload?.error || 'Error cargando informes.');
      }
    } catch (err: any) {
      console.warn('Error cargando informes de planeación:', err);
      showNotify(err?.message || 'Error consultando informes ante el CSU.', 'error');
    }
    updateCounts();
    renderContent();
  }

  function updateCounts() {
    const fin = informesList.filter((i) => i.tipo === 'financiero').length;
    const rec = informesList.filter((i) => i.tipo === 'rectoral').length;

    const elFin = document.getElementById('plan-count-fin');
    const elRec = document.getElementById('plan-count-rec');
    const kpiFin = document.getElementById('plan-kpi-count-fin');
    const kpiRec = document.getElementById('plan-kpi-count-rec');

    if (elFin) elFin.textContent = String(fin);
    if (elRec) elRec.textContent = String(rec);
    if (kpiFin) kpiFin.textContent = String(fin);
    if (kpiRec) kpiRec.textContent = String(rec);
  }

  async function deleteInforme(id: string, nombre: string) {
    const confirmDelete = window.confirm(
      `¿Está seguro de eliminar formalmente el informe "${nombre}"?\n\nEsta acción eliminará el registro, su documento adjunto y registrará la baja en auditoría.`
    );
    if (!confirmDelete) return;

    try {
      const res = await fetch('/api/planeacion', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const payload = await res.json();
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || 'No se pudo eliminar el informe.');
      }

      showNotify(`Informe "${nombre}" eliminado correctamente.`, 'success');
      await loadInformes();
    } catch (err: any) {
      console.error('Error eliminando informe:', err);
      showNotify(err?.message || 'Error al eliminar el informe.', 'error');
    }
  }

  function renderAttachmentButtons(inf: any): string {
    if (!inf.archivo_url) {
      return `
        <span class="plan-sin-pdf-badge">Sin PDF</span>
        ${
          canEdit
            ? `<button type="button" class="plan-action-btn plan-action-attach btn-plan-quick-attach" data-id="${escapeHtml(inf.id)}" title="Adjuntar documento soporte">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                <span>Adjuntar PDF</span>
              </button>`
            : ''
        }
      `;
    }
    const fileName = inf.archivo_nombre || `Soporte_${inf.radicado_csu || inf.id}`;
    return `
      <a
        href="${escapeHtml(inf.archivo_url)}"
        target="_blank"
        rel="noopener noreferrer"
        class="plan-action-btn plan-action-view"
        title="Ver documento soporte (${escapeHtml(fileName)})"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
        <span>Ver Soporte</span>
      </a>
      <a
        href="${escapeHtml(inf.archivo_url)}"
        download="${escapeHtml(fileName)}"
        target="_blank"
        rel="noopener noreferrer"
        class="plan-action-btn plan-action-dl"
        title="Descargar ${escapeHtml(fileName)}"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
        <span>Descargar</span>
      </a>
    `;
  }

  function renderContent() {
    if (!container) return;
    container.innerHTML = '';
    updateCounts();

    if (currentPlanTab === 'financieros') {
      let finItems = informesList.filter((i) => i.tipo === 'financiero');
      if (planSearchQuery) {
        finItems = finItems.filter(
          (i) =>
            String(i.periodo || '').toLowerCase().includes(planSearchQuery) ||
            String(i.radicado_csu || '').toLowerCase().includes(planSearchQuery) ||
            String(i.observaciones || '').toLowerCase().includes(planSearchQuery) ||
            String(i.archivo_nombre || '').toLowerCase().includes(planSearchQuery)
        );
      }

      if (finItems.length === 0) {
        container.innerHTML = `
          <div style="text-align: center; padding: 48px 16px; color: var(--text-muted); background: var(--bg-surface-elevated); border-radius: var(--radius-md); border: 1px dashed var(--border-color);">
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="color: var(--verde-principal); margin-bottom: 8px;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>
            <div style="font-weight: 700; color: var(--text-main); font-size: 1rem;">No hay informes financieros disponibles actualmente</div>
            <p style="font-size: 0.85rem; margin-top: 4px;">Los informes financieros mensuales radicados ante el Consejo Superior (CSU) se listarán en esta sección.</p>
          </div>
        `;
        return;
      }

      container.innerHTML = `
        <div class="pro-scroll-container table-scroll-wrapper" style="max-height: 520px; overflow-y: auto; overflow-x: auto; border: 1.5px solid var(--border-color); border-radius: 12px; background: var(--bg-surface);">
          <table class="doc-table" style="width: 100%; border-collapse: collapse; font-size: 0.86rem;">
            <thead style="position: sticky; top: 0; z-index: 10;">
              <tr style="background: var(--bg-subtle); border-bottom: 2px solid var(--border-color); text-align: left; font-size: 0.74rem; text-transform: uppercase; letter-spacing: 0.5px; color: var(--text-muted);">
                <th style="padding: 14px 16px; position: sticky; top: 0; z-index: 10; background: var(--bg-subtle); box-shadow: 0 1px 0 var(--border-color); white-space: nowrap;">Periodo / Vigencia</th>
                <th style="padding: 14px 16px; position: sticky; top: 0; z-index: 10; background: var(--bg-subtle); box-shadow: 0 1px 0 var(--border-color); white-space: nowrap;">Radicado ante CSU</th>
                <th style="padding: 14px 16px; position: sticky; top: 0; z-index: 10; background: var(--bg-subtle); box-shadow: 0 1px 0 var(--border-color);">Ingresos Reportados</th>
                <th style="padding: 14px 16px; position: sticky; top: 0; z-index: 10; background: var(--bg-subtle); box-shadow: 0 1px 0 var(--border-color);">Gastos Ejecutados</th>
                <th style="padding: 14px 16px; position: sticky; top: 0; z-index: 10; background: var(--bg-subtle); box-shadow: 0 1px 0 var(--border-color);">% Ejecución</th>
                <th style="padding: 14px 16px; position: sticky; top: 0; z-index: 10; background: var(--bg-subtle); box-shadow: 0 1px 0 var(--border-color);">Estado Aprobación</th>
                <th style="padding: 14px 16px; position: sticky; top: 0; z-index: 10; background: var(--bg-subtle); box-shadow: 0 1px 0 var(--border-color); text-align: right;">Acciones / Soporte</th>
              </tr>
            </thead>
            <tbody>
              ${finItems
                .map(
                  (inf) => `
                <tr style="border-bottom: 1px solid var(--border-color); font-size: 0.84rem;">
                  <td style="padding: 12px 16px; font-weight: 700; color: var(--text-primary);">
                    <div>${escapeHtml(inf.periodo)}</div>
                    ${
                      inf.archivo_nombre
                        ? `<div style="margin-top: 4px;"><span class="plan-doc-chip" title="${escapeHtml(inf.archivo_nombre)}"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg><span>${escapeHtml(inf.archivo_nombre)}</span></span></div>`
                        : ''
                    }
                  </td>
                  <td style="padding: 12px 16px;"><span style="font-family: monospace; font-size: 0.82rem; font-weight: 800; color: var(--brand-primary-text); background: var(--bg-subtle); padding: 2px 8px; border-radius: 6px; border: 1px solid var(--brand-primary-border);">${escapeHtml(inf.radicado_csu || 'N/A')}</span></td>
                  <td style="padding: 12px 16px; white-space: nowrap;"><strong style="color: var(--brand-primary-text);">${escapeHtml(formatCopDisplay(inf.ingresos))}</strong></td>
                  <td style="padding: 12px 16px; color: var(--text-muted); white-space: nowrap;">${escapeHtml(formatCopDisplay(inf.gastos))}</td>
                  <td style="padding: 12px 16px;">
                    <div style="display: flex; align-items: center; gap: 8px;">
                      <div class="dist-progress-bg" style="width: 80px; height: 6px; background: var(--border-color); border-radius: 4px; overflow: hidden;">
                        <div class="dist-progress-fill" style="width: ${Number(inf.ejecucion_pct) || 0}%; background: #00594E; height: 100%;"></div>
                      </div>
                      <span style="font-size: 0.76rem; font-weight: 800; color: var(--brand-primary-text);">${Number(inf.ejecucion_pct) || 0}%</span>
                    </div>
                  </td>
                  <td style="padding: 12px 16px;"><span class="badge" style="font-size: 0.72rem; font-weight: 800; background: var(--badge-green-bg); color: var(--badge-green-text); border: 1px solid var(--badge-green-border); padding: 3px 8px; border-radius: 6px;">${escapeHtml(inf.estado || 'Aprobado CSU')}</span></td>
                  <td style="padding: 12px 16px; text-align: right; white-space: nowrap;">
                    <div class="plan-doc-actions">
                      ${renderAttachmentButtons(inf)}
                      ${
                        canEdit
                          ? `<button type="button" class="plan-action-btn plan-action-edit btn-edit-informe" data-id="${escapeHtml(inf.id)}" title="Editar informe">
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                              <span>Editar</span>
                            </button>`
                          : ''
                      }
                      ${
                        canDelete
                          ? `<button type="button" class="plan-action-btn plan-action-del btn-del-informe" data-id="${escapeHtml(inf.id)}" data-nombre="${escapeHtml(inf.radicado_csu || inf.periodo)}" title="Eliminar informe">
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                            </button>`
                          : ''
                      }
                    </div>
                  </td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    } else if (currentPlanTab === 'rectorales') {
      let recItems = informesList.filter((i) => i.tipo === 'rectoral');
      if (planSearchQuery) {
        recItems = recItems.filter(
          (i) =>
            String(i.periodo || '').toLowerCase().includes(planSearchQuery) ||
            String(i.radicado_csu || '').toLowerCase().includes(planSearchQuery) ||
            String(i.observaciones || '').toLowerCase().includes(planSearchQuery) ||
            String(i.archivo_nombre || '').toLowerCase().includes(planSearchQuery)
        );
      }

      if (recItems.length === 0) {
        container.innerHTML = `
          <div style="text-align: center; padding: 48px 16px; color: var(--text-muted); background: var(--bg-surface-elevated); border-radius: var(--radius-md); border: 1px dashed var(--border-color);">
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="color: var(--verde-principal); margin-bottom: 8px;"><path d="M19 21V5a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"/></svg>
            <div style="font-weight: 700; color: var(--text-main); font-size: 1rem;">No hay informes de gestión rectoral disponibles actualmente</div>
            <p style="font-size: 0.85rem; margin-top: 4px;">Los informes periódicos presentados por la Rectoría ante el Consejo Superior (CSU) se visualizarán aquí una vez formalizados.</p>
          </div>
        `;
        return;
      }

      container.innerHTML = `
        <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(330px, 1fr)); gap: 16px;">
          ${recItems
            .map(
              (inf) => `
            <div style="border: 1.5px solid var(--border-color); border-radius: 12px; padding: 20px; background: var(--bg-surface); display: flex; flex-direction: column; justify-content: space-between; box-shadow: 0 2px 8px rgba(0,0,0,0.03); min-width: 0; overflow-wrap: anywhere;">
              <div>
                <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px; gap: 8px;">
                  <span class="badge" style="background: var(--badge-amber-bg); color: var(--brand-gold-text); border: 1px solid var(--brand-gold-border); font-size: 0.74rem; font-weight: 800; padding: 2px 8px; border-radius: 6px;">${escapeHtml(inf.radicado_csu || 'GESTIÓN RECTORAL')}</span>
                  <span class="badge" style="font-size: 0.72rem; font-weight: 800; background: var(--badge-green-bg); color: var(--badge-green-text); border: 1px solid var(--badge-green-border); padding: 2px 8px; border-radius: 6px;">${escapeHtml(inf.estado || 'Aprobado')}</span>
                </div>
                <h4 style="font-size: 1.05rem; font-weight: 800; color: var(--text-primary); margin: 4px 0 6px 0;">${escapeHtml(inf.periodo)}</h4>
                <p style="font-size: 0.82rem; color: var(--text-muted); line-height: 1.5; margin-bottom: 12px;">
                  ${escapeHtml(inf.observaciones || 'Informe oficial de cumplimiento del Plan de Desarrollo Institucional (PDI Unitrópico).')}
                </p>
                ${
                  inf.archivo_url
                    ? `
                  <div style="margin-bottom: 12px;">
                    <span class="plan-doc-chip" title="${escapeHtml(inf.archivo_nombre || 'Soporte oficial')}">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                      <span>${escapeHtml(inf.archivo_nombre || 'Soporte oficial')}</span>
                    </span>
                  </div>
                `
                    : ''
                }
              </div>
              <div style="border-top: 1px solid var(--border-color); padding-top: 12px; font-size: 0.74rem; color: var(--text-muted); display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                <span>Radicado: <strong>${inf.created_at ? new Date(inf.created_at).toLocaleDateString('es-CO') : ''}</strong></span>
                <div class="plan-doc-actions">
                  ${renderAttachmentButtons(inf)}
                  ${
                    canEdit
                      ? `<button type="button" class="plan-action-btn plan-action-edit btn-edit-informe" data-id="${escapeHtml(inf.id)}" title="Editar informe">
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                          <span>Editar</span>
                        </button>`
                      : ''
                  }
                  ${
                    canDelete
                      ? `<button type="button" class="plan-action-btn plan-action-del btn-del-informe" data-id="${escapeHtml(inf.id)}" data-nombre="${escapeHtml(inf.radicado_csu || inf.periodo)}" title="Eliminar informe">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                        </button>`
                      : ''
                  }
                </div>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      `;
    }

    container.querySelectorAll('.btn-del-informe').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id') || '';
        const nombre = btn.getAttribute('data-nombre') || 'Informe CSU';
        deleteInforme(id, nombre);
      });
    });

    container.querySelectorAll('.btn-edit-informe').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id') || '';
        const inf = informesList.find((x) => x.id === id);
        if (inf) openEditModal(inf);
      });
    });

    container.querySelectorAll<HTMLButtonElement>('.btn-plan-quick-attach').forEach((btn) => {
      btn.addEventListener('click', () => {
        quickAttachTargetId = btn.getAttribute('data-id') || '';
        if (quickDocInput && quickAttachTargetId) {
          quickDocInput.value = '';
          quickDocInput.click();
        }
      });
    });
  }

  quickDocInput?.addEventListener('change', async () => {
    const file = quickDocInput.files?.[0];
    const targetId = quickAttachTargetId;
    quickDocInput.value = '';
    quickAttachTargetId = '';
    if (!targetId || !file) return;

    const ext = getFileExt(file.name);
    if (!ALLOWED_EXTS.has(ext)) {
      showNotify('Formato no permitido. Usa PDF, XLSX, XLS, DOCX, DOC o PPTX.', 'warning');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showNotify('El archivo supera el máximo permitido de 25 MB.', 'warning');
      return;
    }

    const btn = container?.querySelector<HTMLButtonElement>(`.btn-plan-quick-attach[data-id="${CSS.escape(targetId)}"]`);
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Subiendo...';
    }

    try {
      const fd = new FormData();
      fd.append('id', targetId);
      fd.append('archivo', file);

      const res = await fetch('/api/planeacion', {
        method: 'PATCH',
        body: fd,
      });
      const payload = await res.json();
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || 'Error adjuntando documento al informe.');
      }

      showNotify(`Documento "${file.name}" adjuntado exitosamente.`, 'success');
      await loadInformes();
    } catch (err: any) {
      showNotify(err?.message || 'Error al adjuntar documento.', 'error');
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Adjuntar PDF';
      }
    }
  });

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      tabs.forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      currentPlanTab = tab.getAttribute('data-ptab') || 'financieros';
      renderContent();
    });
  });

  // Modal para radicar / editar informe ante CSU
  const modal = document.getElementById('new-planeacion-modal');
  const openBtn = document.getElementById('btn-open-planeacion-modal');
  const closeBtn = document.getElementById('btn-close-plan-modal');
  const cancelBtn = document.getElementById('btn-cancel-plan');
  const form = document.getElementById('form-new-planeacion') as HTMLFormElement | null;
  const submitBtn = document.getElementById('btn-submit-plan') as HTMLButtonElement | null;

  const modalTitleEl = document.getElementById('plan-modal-title');
  const editIdInput = document.getElementById('new-plan-edit-id') as HTMLInputElement | null;
  const tipoSelect = document.getElementById('new-plan-tipo') as HTMLSelectElement | null;
  const radicadoInput = document.getElementById('new-plan-radicado') as HTMLInputElement | null;
  const observacionesInput = document.getElementById('new-plan-observaciones') as HTMLTextAreaElement | null;
  const fechaInicioInput = document.getElementById('new-plan-fecha-inicio') as HTMLInputElement | null;
  const fechaFinInput = document.getElementById('new-plan-fecha-fin') as HTMLInputElement | null;
  const periodoPreviewEl = document.getElementById('new-plan-periodo-preview');
  const ingresosInput = document.getElementById('new-plan-ingresos') as HTMLInputElement | null;
  const gastosInput = document.getElementById('new-plan-gastos') as HTMLInputElement | null;
  const ejecucionInput = document.getElementById('new-plan-ejecucion') as HTMLInputElement | null;
  const ejecucionBadge = document.getElementById('new-plan-ejecucion-badge');
  const ejecucionBar = document.getElementById('new-plan-ejecucion-bar') as HTMLElement | null;

  const currentDocCardEl = document.getElementById('plan-current-doc-card');
  const currentDocNameEl = document.getElementById('plan-current-doc-name');
  const currentDocLinkEl = document.getElementById('plan-current-doc-link') as HTMLAnchorElement | null;
  const deletePdfBtn = document.getElementById('btn-plan-delete-pdf') as HTMLButtonElement | null;
  const uploadBoxWrapEl = document.getElementById('plan-upload-box-wrap');

  const archivoInput = document.getElementById('new-plan-archivo') as HTMLInputElement | null;
  const browseFileBtn = document.getElementById('btn-plan-browse-file');
  const dropzoneEl = document.getElementById('plan-file-dropzone');
  const filePreviewEl = document.getElementById('plan-file-preview');
  const fileNameEl = document.getElementById('plan-file-name');
  const fileSizeEl = document.getElementById('plan-file-size');
  const clearFileBtn = document.getElementById('btn-plan-clear-file');

  function syncFilePreview() {
    const hasCurrentDoc = Boolean(existingArchivoUrl && !removeExistingArchivo);
    if (currentDocCardEl) {
      currentDocCardEl.style.display = hasCurrentDoc ? 'flex' : 'none';
    }
    if (uploadBoxWrapEl) {
      uploadBoxWrapEl.style.display = hasCurrentDoc ? 'none' : 'flex';
    }
    if (hasCurrentDoc) {
      if (currentDocNameEl) {
        currentDocNameEl.textContent = `${existingArchivoNombre || 'Soporte_Oficial'}${existingArchivoTamano ? ` (${formatBytes(existingArchivoTamano)})` : ''}`;
      }
      if (currentDocLinkEl && existingArchivoUrl) {
        currentDocLinkEl.href = existingArchivoUrl;
      }
    }

    if (!filePreviewEl || !fileNameEl || !fileSizeEl) return;
    if (selectedFile) {
      filePreviewEl.style.display = 'flex';
      fileNameEl.textContent = selectedFile.name;
      fileSizeEl.textContent = formatBytes(selectedFile.size);
    } else {
      filePreviewEl.style.display = 'none';
      fileNameEl.textContent = '';
      fileSizeEl.textContent = '';
    }
  }

  deletePdfBtn?.addEventListener('click', async () => {
    const editId = editIdInput?.value.trim() || '';
    if (!editId) return;
    const ok = window.confirm(
      '¿Está seguro de eliminar el documento soporte actual? Podrá adjuntar un archivo nuevo de inmediato o guardar sin soporte.'
    );
    if (!ok) return;

    deletePdfBtn.disabled = true;
    const origText = deletePdfBtn.textContent;
    deletePdfBtn.textContent = 'Eliminando...';

    try {
      const res = await fetch('/api/planeacion', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: editId, remove_archivo: true }),
      });
      const payload = await res.json();
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || 'No se pudo eliminar el soporte.');
      }

      existingArchivoUrl = null;
      existingArchivoNombre = null;
      existingArchivoTamano = null;
      removeExistingArchivo = false;
      syncFilePreview();
      await loadInformes();
      showNotify('Documento soporte eliminado. Ahora puede subir un archivo nuevo si lo desea.', 'success');
    } catch (err: any) {
      showNotify(err?.message || 'Error eliminando documento soporte.', 'error');
    } finally {
      deletePdfBtn.disabled = false;
      if (origText) deletePdfBtn.textContent = origText;
    }
  });

  function handleChosenFile(file?: File | null) {
    if (!file) return;
    const ext = getFileExt(file.name);
    if (!ALLOWED_EXTS.has(ext)) {
      showNotify('Formato no permitido. Usa PDF, XLSX, XLS, DOCX, DOC o PPTX.', 'warning');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showNotify('El archivo supera el máximo permitido de 25 MB.', 'warning');
      return;
    }
    selectedFile = file;
    removeExistingArchivo = false;
    syncFilePreview();
  }

  browseFileBtn?.addEventListener('click', () => archivoInput?.click());
  archivoInput?.addEventListener('change', () => {
    if (archivoInput.files?.[0]) {
      handleChosenFile(archivoInput.files[0]);
      archivoInput.value = '';
    }
  });

  if (dropzoneEl) {
    dropzoneEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzoneEl.classList.add('drag-over');
    });
    dropzoneEl.addEventListener('dragleave', () => {
      dropzoneEl.classList.remove('drag-over');
    });
    dropzoneEl.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzoneEl.classList.remove('drag-over');
      if (e.dataTransfer?.files?.[0]) {
        handleChosenFile(e.dataTransfer.files[0]);
      }
    });
  }

  clearFileBtn?.addEventListener('click', () => {
    selectedFile = null;
    if (existingArchivoNombre) {
      removeExistingArchivo = true;
    }
    if (archivoInput) archivoInput.value = '';
    syncFilePreview();
  });

  function syncEjecucionProgress(rawValue?: number | string) {
    const valNum = Number(rawValue !== undefined ? rawValue : ejecucionInput?.value || 0);
    const clamped = Number.isFinite(valNum) ? Math.max(0, Math.min(100, valNum)) : 0;
    const displayNum = Number.isInteger(clamped) ? String(clamped) : clamped.toFixed(1).replace(/\.0$/, '');
    if (ejecucionBar) ejecucionBar.style.width = `${clamped}%`;
    if (ejecucionBadge) ejecucionBadge.textContent = `${displayNum}% ejecutado`;
  }

  function updatePeriodoPreview() {
    const startVal = fechaInicioInput?.value || '';
    const endVal = fechaFinInput?.value || '';
    if (fechaFinInput && startVal) {
      fechaFinInput.min = startVal;
    } else if (fechaFinInput) {
      fechaFinInput.removeAttribute('min');
    }
    if (!periodoPreviewEl) return;
    if (!startVal && !endVal) {
      periodoPreviewEl.textContent = editingPeriodoFallback || 'Seleccione rango de fechas';
      return;
    }
    if (startVal && endVal) {
      if (endVal < startVal) {
        periodoPreviewEl.textContent = 'La fecha fin debe ser ≥ inicio';
        return;
      }
      periodoPreviewEl.textContent = buildPeriodoLabel(startVal, endVal);
      return;
    }
    periodoPreviewEl.textContent = startVal ? `Desde ${formatDateDmy(startVal)}...` : `Hasta ${formatDateDmy(endVal)}`;
  }

  function formatMoneyInputLive(inputEl: HTMLInputElement | null) {
    if (!inputEl) return;
    const digits = inputEl.value.replace(/[^\d]/g, '');
    if (!digits) {
      inputEl.value = '';
      return;
    }
    inputEl.value = formatDigitsWithDots(digits);
  }

  function suggestEjecucionFromFinancials() {
    const ingresosVal = parseMoneyDigits(ingresosInput?.value);
    const gastosVal = parseMoneyDigits(gastosInput?.value);
    if (ingresosVal > 0 && gastosInput?.value.trim()) {
      const pct = Math.max(0, Math.min(100, Math.round((gastosVal / ingresosVal) * 1000) / 10));
      const cleanPct = Number.isInteger(pct) ? String(pct) : pct.toFixed(1).replace(/\.0$/, '');
      if (ejecucionInput) ejecucionInput.value = cleanPct;
      syncEjecucionProgress(pct);
    }
  }

  fechaInicioInput?.addEventListener('change', updatePeriodoPreview);
  fechaFinInput?.addEventListener('change', updatePeriodoPreview);

  ingresosInput?.addEventListener('input', () => {
    formatMoneyInputLive(ingresosInput);
    suggestEjecucionFromFinancials();
  });

  gastosInput?.addEventListener('input', () => {
    formatMoneyInputLive(gastosInput);
    suggestEjecucionFromFinancials();
  });

  ejecucionInput?.addEventListener('input', () => {
    syncEjecucionProgress(ejecucionInput.value);
  });

  function resetModalState() {
    form?.reset();
    if (editIdInput) editIdInput.value = '';
    if (modalTitleEl) modalTitleEl.textContent = 'Radicar Informe ante el Consejo Superior (CSU)';
    if (submitBtn) submitBtn.textContent = 'Radicar Informe';
    selectedFile = null;
    existingArchivoUrl = null;
    existingArchivoNombre = null;
    existingArchivoTamano = null;
    removeExistingArchivo = false;
    editingPeriodoFallback = '';
    syncFilePreview();
    updatePeriodoPreview();
    syncEjecucionProgress(0);
  }

  function openEditModal(inf: any) {
    resetModalState();
    if (!modal) return;
    if (editIdInput) editIdInput.value = inf.id || '';
    if (modalTitleEl) modalTitleEl.textContent = 'Editar Informe Ante el CSU';
    if (submitBtn) submitBtn.textContent = 'Guardar Cambios';
    if (tipoSelect) tipoSelect.value = inf.tipo === 'rectoral' ? 'rectoral' : 'financiero';
    if (radicadoInput) radicadoInput.value = inf.radicado_csu || '';
    if (observacionesInput) observacionesInput.value = inf.observaciones || '';

    const range = parsePeriodoRangeToIso(inf.periodo);
    if (fechaInicioInput) fechaInicioInput.value = range.startIso;
    if (fechaFinInput) fechaFinInput.value = range.endIso;
    editingPeriodoFallback = inf.periodo || '';

    if (ingresosInput) {
      const ingDigits = String(inf.ingresos || '').replace(/[^\d]/g, '');
      ingresosInput.value = ingDigits ? formatDigitsWithDots(ingDigits) : '';
    }
    if (gastosInput) {
      const gasDigits = String(inf.gastos || '').replace(/[^\d]/g, '');
      gastosInput.value = gasDigits ? formatDigitsWithDots(gasDigits) : '';
    }
    if (ejecucionInput) {
      ejecucionInput.value = String(inf.ejecucion_pct ?? 0);
    }

    existingArchivoUrl = inf.archivo_url || null;
    existingArchivoNombre = inf.archivo_nombre || (inf.archivo_url ? 'Soporte_Oficial' : null);
    existingArchivoTamano = inf.archivo_tamano ?? null;

    syncFilePreview();
    updatePeriodoPreview();
    syncEjecucionProgress(inf.ejecucion_pct ?? 0);

    modal.classList.add('open');
    modal.style.display = 'flex';
  }

  openBtn?.addEventListener('click', () => {
    resetModalState();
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
    resetModalState();
  };

  closeBtn?.addEventListener('click', closeModal);
  cancelBtn?.addEventListener('click', closeModal);

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = editIdInput?.value.trim() || '';
    const tipo = tipoSelect?.value || 'financiero';
    const fechaInicio = fechaInicioInput?.value || '';
    const fechaFin = fechaFinInput?.value || '';
    const radicado = radicadoInput?.value.trim() || '';
    const ejecucion = Math.max(0, Math.min(100, Number(ejecucionInput?.value) || 0));
    const ingresosClean = (ingresosInput?.value || '').replace(/\./g, '').trim();
    const gastosClean = (gastosInput?.value || '').replace(/\./g, '').trim();
    const observaciones = observacionesInput?.value.trim() || '';

    if (fechaInicio && fechaFin && fechaFin < fechaInicio) {
      showNotify('La fecha de corte / fin debe ser igual o posterior a la fecha de inicio.', 'error');
      fechaFinInput?.focus();
      return;
    }

    const periodo =
      fechaInicio && fechaFin
        ? buildPeriodoLabel(fechaInicio, fechaFin)
        : editId && editingPeriodoFallback
          ? editingPeriodoFallback
          : '';

    if (!periodo) {
      showNotify('Debe seleccionar la fecha de inicio y la fecha de corte / fin del período.', 'error');
      (!fechaInicio ? fechaInicioInput : fechaFinInput)?.focus();
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = editId ? 'Guardando...' : 'Radicando...';
    }

    try {
      const fd = new FormData();
      if (editId) fd.append('id', editId);
      fd.append('tipo', tipo);
      fd.append('periodo', periodo);
      fd.append('radicado_csu', radicado);
      fd.append('ejecucion_pct', String(ejecucion));
      fd.append('ingresos', ingresosClean);
      fd.append('gastos', gastosClean);
      fd.append('observaciones', observaciones);
      fd.append('estado', 'Aprobado CSU');
      if (removeExistingArchivo) {
        fd.append('remove_archivo', 'true');
      }
      if (selectedFile) {
        fd.append('archivo', selectedFile);
      }

      const res = await fetch('/api/planeacion', {
        method: 'POST',
        body: fd,
      });
      const payload = await res.json();
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || 'Error guardando el informe ante el CSU.');
      }

      showNotify(
        editId
          ? `Informe (${periodo}) actualizado exitosamente.`
          : `Informe de ${tipo} (${periodo}) radicado exitosamente ante el CSU.`,
        'success'
      );
      closeModal();
      await loadInformes();
    } catch (err: any) {
      console.error('Error guardando informe:', err);
      showNotify(err?.message || 'Error al guardar el informe.', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = editId ? 'Guardar Cambios' : 'Radicar Informe';
      }
    }
  });

  await loadInformes();
}
