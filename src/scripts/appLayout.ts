// src/scripts/appLayout.ts
// Lógica compartida de la shell institucional (Sidebar, Topbar, Modales globales, Sesión, Avatares y Notificaciones)

import { INSTITUTIONAL_USERS } from '@data/users';
import { SYSTEM_ROLES } from '@data/roles';
import { SESSION_STORAGE_KEY, SESSION_COOKIE_KEY } from '@lib/constants';
import type { InstitutionalUser, SystemRole } from '@lib/types';
import { supabase } from '@lib/supabase';
import {
  getFirstAllowedPath,
  getModuleByPath,
  getRoleDisplayName,
  hasModulePermission,
  isAdminRoleCode,
} from '@lib/permissions';
import { initGlobalToast, type ToastFunction } from '@scripts/toast';

interface ClientRbacUserState {
  id: string;
  email: string;
  fullName: string;
  cargo: string;
  avatarUrl?: string | null;
  roleId: string;
  roleName: string;
  isAdmin: boolean;
  effectivePermissions: string[];
}

// Extender Window para tipado de utilidades globales
declare global {
  interface Window {
    showToast: ToastFunction;
    mostrarNotificacion?: ToastFunction;
    mostrarToast?: ToastFunction;
    showAlert: (message: string, type?: 'success' | 'error' | 'warning' | 'info', title?: string) => Promise<void>;
    showConfirm: (message: string, title?: string) => Promise<boolean>;
    currentLoggedUser: InstitutionalUser;
    updateUserProfileUI: () => void;
    sgdRbacState?: { user: ClientRbacUserState; roles: SystemRole[] };
    abrirModalSubida?: (opciones?: any) => Promise<File[] | null>;
    cerrarModalSubida?: () => void;
    inicializarDisparadoresSubida?: () => void;
    inicializarSelectsPersonalizados?: () => void;
    refrescarSelectPersonalizado?: (selectEl: HTMLElement) => void;
    openFolderDetail?: (radicadoOrId: string) => void;
  }
}

export function initAppLayout() {
  const ssrUserCard = document.querySelector<HTMLElement>('.sidebar-user-card');
  const ssrUserId = (ssrUserCard?.getAttribute('data-user-id') || '').trim();
  const ssrUserEmail = (ssrUserCard?.getAttribute('data-user-email') || '').trim().toLowerCase();

  // Purgar siempre claves globales heredadas sin user_id
  localStorage.removeItem('unitropico_user_avatar');
  localStorage.removeItem('sgd_user_avatar');
  localStorage.removeItem('unitropico_user_name');

  // 1. Resolver usuario activo desde storage validando coincidencia estricta con la sesión SSR
  let activeUser: InstitutionalUser = {
    id: ssrUserId || '',
    name: 'Usuario no registrado',
    email: ssrUserEmail || '',
    role: 'Funcionario',
    roleId: 'funcionario',
    initials: 'NR',
    avatarColor: '#64748B',
    avatar_url: null,
    avatarUrl: null,
    password: ''
  };
  try {
    const rawUser = localStorage.getItem('sgd_current_user');
    if (rawUser) {
      const parsed = JSON.parse(rawUser);
      const sameUser =
        !ssrUserId ||
        (parsed && (parsed.id === ssrUserId || (ssrUserEmail && String(parsed.email || '').toLowerCase() === ssrUserEmail)));

      if (parsed && parsed.name && sameUser) {
        const normalizedRoleId = parsed.roleId || (isAdminRoleCode(parsed.role) ? 'admin' : 'funcionario');
        const resolvedId = parsed.id || ssrUserId || '';
        const perUserAvatar = resolvedId ? localStorage.getItem(`sgd_avatar_${resolvedId}`) : null;
        const resolvedAvatar = parsed.avatar_url || parsed.avatarUrl || perUserAvatar || null;
        activeUser = {
          id: resolvedId,
          name: parsed.name,
          email: parsed.email || ssrUserEmail || '',
          role: getRoleDisplayName(normalizedRoleId),
          roleId: normalizedRoleId,
          initials: parsed.initials || 'US',
          avatarColor: parsed.avatarColor || (isAdminRoleCode(normalizedRoleId) ? '#00594E' : '#B5A160'),
          avatar_url: resolvedAvatar,
          avatarUrl: resolvedAvatar,
          password: ''
        };
      } else if (!sameUser) {
        localStorage.removeItem('sgd_current_user');
        localStorage.removeItem(SESSION_STORAGE_KEY);
      }
    }
  } catch (err) {
    console.error('Error al recuperar sesión:', err);
  }

  window.currentLoggedUser = activeUser;

  // 2. Sistema Global Unificado de Notificaciones (Isla Dinámica Superior)
  initGlobalToast();

  // Diálogo modal institucional (sustituye alert y confirm del navegador)
  window.showAlert = function (message: string, type: 'success' | 'error' | 'warning' | 'info' = 'info', title?: string): Promise<void> {
    return new Promise((resolve) => {
      const modal = document.getElementById('sgd-system-dialog');
      if (!modal) {
        window.showToast(message, type, title);
        resolve();
        return;
      }

      const titleEl = document.getElementById('sgd-dialog-title');
      const msgEl = document.getElementById('sgd-dialog-message');
      const iconWrap = document.getElementById('sgd-dialog-icon-wrap');
      const btnOk = document.getElementById('sgd-dialog-btn-ok');
      const btnCancel = document.getElementById('sgd-dialog-btn-cancel');

      if (titleEl) titleEl.textContent = title || (type === 'error' ? 'Atención Requerida' : type === 'warning' ? 'Aviso del Sistema' : 'Notificación Institucional');
      if (msgEl) msgEl.textContent = message;
      if (btnCancel) btnCancel.style.display = 'none';

      if (iconWrap) {
        if (type === 'error') {
          iconWrap.style.background = '#FEE2E2';
          iconWrap.style.color = '#DC2626';
          iconWrap.innerHTML = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`;
        } else if (type === 'warning') {
          iconWrap.style.background = '#FEF3C7';
          iconWrap.style.color = '#D97706';
          iconWrap.innerHTML = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
        } else {
          iconWrap.style.background = 'var(--verde-suave-bg)';
          iconWrap.style.color = 'var(--verde-principal)';
          iconWrap.innerHTML = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`;
        }
      }

      modal.style.display = 'flex';

      const handleOk = () => {
        modal.style.display = 'none';
        btnOk?.removeEventListener('click', handleOk);
        resolve();
      };

      btnOk?.addEventListener('click', handleOk);
    });
  };

  window.showConfirm = function (message: string, title?: string): Promise<boolean> {
    return new Promise((resolve) => {
      let modal = document.getElementById('sgd-system-dialog');
      if (!modal) {
        const div = document.createElement('div');
        div.id = 'sgd-system-dialog';
        div.className = 'modal-backdrop';
        div.style.cssText = 'display: none; z-index: 100000;';
        div.innerHTML = `
          <div class="modal-card" style="max-width: 440px; border-radius: 16px; border-top: 5px solid var(--verde-principal); box-shadow: 0 20px 40px rgba(0,0,0,0.2); text-align: center; padding: 28px 24px; background: var(--bg-surface);">
            <div id="sgd-dialog-icon-wrap" style="width: 56px; height: 56px; border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 16px auto; background: var(--verde-suave-bg); color: var(--verde-principal);">
              <svg id="sgd-dialog-icon" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>
              </svg>
            </div>
            <h3 id="sgd-dialog-title" style="font-size: 1.2rem; font-weight: 800; color: var(--text-main); margin: 0 0 8px 0;">
              Confirmación Requerida
            </h3>
            <p id="sgd-dialog-message" style="font-size: 0.9rem; color: var(--text-muted); line-height: 1.5; margin: 0 0 22px 0; word-break: break-word;">
            </p>
            <div id="sgd-dialog-actions" style="display: flex; gap: 10px; justify-content: center;">
              <button type="button" class="btn btn-primary" id="sgd-dialog-btn-ok" style="min-width: 120px; font-weight: 700;">
                Aceptar
              </button>
              <button type="button" class="btn btn-ghost" id="sgd-dialog-btn-cancel" style="min-width: 100px;">
                Cancelar
              </button>
            </div>
          </div>
        `;
        document.body.appendChild(div);
        modal = div;
      }

      const titleEl = document.getElementById('sgd-dialog-title');
      const msgEl = document.getElementById('sgd-dialog-message');
      const iconWrap = document.getElementById('sgd-dialog-icon-wrap');
      const btnOk = document.getElementById('sgd-dialog-btn-ok') as HTMLButtonElement | null;
      const btnCancel = document.getElementById('sgd-dialog-btn-cancel') as HTMLButtonElement | null;

      const isDelete = (title || '').toLowerCase().includes('eliminar') || message.toLowerCase().includes('eliminar');

      if (titleEl) titleEl.textContent = title || (isDelete ? 'Confirmar Eliminación' : 'Confirmación Requerida');
      if (msgEl) msgEl.textContent = message;
      if (btnCancel) btnCancel.style.display = 'inline-flex';

      if (iconWrap) {
        if (isDelete) {
          iconWrap.style.background = '#FEE2E2';
          iconWrap.style.color = '#DC2626';
          iconWrap.innerHTML = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M3 6h18m-2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>`;
        } else {
          iconWrap.style.background = 'var(--dorado-suave-bg)';
          iconWrap.style.color = 'var(--dorado-oscuro)';
          iconWrap.innerHTML = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`;
        }
      }

      if (btnOk) {
        if (isDelete) {
          btnOk.style.background = '#DC2626';
          btnOk.style.color = '#ffffff';
          btnOk.style.borderColor = '#DC2626';
          btnOk.textContent = 'Eliminar';
        } else {
          btnOk.style.background = 'var(--verde-principal)';
          btnOk.style.color = '#ffffff';
          btnOk.style.borderColor = 'var(--verde-principal)';
          btnOk.textContent = 'Aceptar';
        }
      }

      modal.style.display = 'flex';

      const handleOk = () => {
        cleanup();
        resolve(true);
      };
      const handleCancel = () => {
        cleanup();
        resolve(false);
      };
      function cleanup() {
        modal!.style.display = 'none';
        if (btnOk) {
          btnOk.style.background = '';
          btnOk.style.color = '';
          btnOk.style.borderColor = '';
          btnOk.textContent = 'Aceptar';
        }
        btnOk?.removeEventListener('click', handleOk);
        btnCancel?.removeEventListener('click', handleCancel);
      }

      btnOk?.addEventListener('click', handleOk);
      btnCancel?.addEventListener('click', handleCancel);
    });
  };

  // Reemplazar window.alert y window.confirm globales para que NUNCA salga el diálogo nativo del navegador
  window.alert = function (message: any) {
    const str = String(message ?? '');
    const lower = str.toLowerCase();
    let type: 'success' | 'error' | 'warning' | 'info' = 'info';
    let title = 'Notificación Institucional';

    if (lower.includes('exitos') || lower.includes('éxito') || lower.includes('correctamente') || lower.includes('copiad')) {
      type = 'success';
      title = 'Operación Exitosa';
    } else if (lower.includes('error') || lower.includes('no se pudo') || lower.includes('fall')) {
      type = 'error';
      title = 'Error del Sistema';
    } else if (lower.includes('aviso') || lower.includes('atención') || lower.includes('criterio') || lower.includes('coincide') || lower.includes('advertencia')) {
      type = 'warning';
      title = 'Aviso del Sistema';
    }

    // Si el mensaje es largo o contiene saltos de línea, mostrar el modal institucional para lectura cómoda
    if ((str.length > 140 || str.includes('\n')) && typeof window.showAlert === 'function') {
      window.showAlert(str, type, title);
    } else {
      window.showToast(str, type, title);
    }
  };

  window.confirm = function (message?: string) {
    if (typeof window.showConfirm === 'function') {
      window.showConfirm(String(message || '¿Desea confirmar esta acción institucional?'));
    }
    return true;
  };

  // 3. Actualizar perfil y foto en el Sidebar y Topbar
  window.updateUserProfileUI = function () {
    const u = window.currentLoggedUser;
    const avatarEl = document.getElementById('avatar-initials');
    const sidebarAvatarText = document.getElementById('sidebar-avatar-text');
    const sidebarAvatarImg = document.getElementById('sidebar-avatar-img') as HTMLImageElement;
    const nameEl = document.getElementById('user-display-name');
    const roleBadgeEl = document.getElementById('user-role-badge');

    const topbarAvatarText = document.getElementById('topbar-avatar-text');
    const topbarAvatarImg = document.getElementById('topbar-avatar-img') as HTMLImageElement;
    const topbarUserName = document.getElementById('topbar-user-name');

    const avatarUrl =
      u.avatar_url ||
      (u as any).avatarUrl ||
      (u.id ? localStorage.getItem(`sgd_avatar_${u.id}`) : null) ||
      null;

    // Renderizado en el Sidebar
    if (avatarUrl) {
      if (sidebarAvatarImg && sidebarAvatarText) {
        sidebarAvatarImg.src = avatarUrl;
        sidebarAvatarImg.style.display = 'block';
        sidebarAvatarText.style.display = 'none';
      } else if (avatarEl) {
        avatarEl.innerHTML = `<img src="${avatarUrl}" alt="Avatar" class="global-user-avatar-img" data-user-avatar style="width:100%; height:100%; border-radius:50%; object-fit:cover;" />`;
      }
      document.querySelectorAll<HTMLImageElement>('img[data-user-avatar], .global-user-avatar-img').forEach((img) => {
        if (img !== sidebarAvatarImg) {
          img.src = avatarUrl;
          img.style.display = 'block';
        }
      });
    } else {
      if (sidebarAvatarText) {
        sidebarAvatarText.textContent = u.initials;
        sidebarAvatarText.style.display = 'inline';
      }
      if (sidebarAvatarImg) {
        sidebarAvatarImg.removeAttribute('src');
        sidebarAvatarImg.style.display = 'none';
      }
      document.querySelectorAll<HTMLImageElement>('img[data-user-avatar], .global-user-avatar-img').forEach((img) => {
        img.removeAttribute('src');
        img.style.display = 'none';
      });
      if (avatarEl) {
        avatarEl.style.backgroundColor = u.avatarColor;
        if (!sidebarAvatarText) avatarEl.textContent = u.initials;
      }
    }

    // Renderizado en el Topbar
    if (avatarUrl) {
      if (topbarAvatarImg && topbarAvatarText) {
        topbarAvatarImg.src = avatarUrl;
        topbarAvatarImg.style.display = 'block';
        topbarAvatarText.style.display = 'none';
      }
    } else {
      if (topbarAvatarText) {
        topbarAvatarText.textContent = u.initials;
        topbarAvatarText.style.display = 'inline';
      }
      if (topbarAvatarImg) topbarAvatarImg.style.display = 'none';
    }

    if (nameEl) nameEl.textContent = u.name;
    if (topbarUserName) {
      const firstName = u.name.split(' ')[0] || u.name;
      topbarUserName.textContent = firstName;
    }

    if (roleBadgeEl) {
      const rolesList = window.sgdRbacState?.roles || SYSTEM_ROLES;
      const roleName = getRoleDisplayName(u.roleId || u.role, rolesList).toUpperCase();
      const isUserAdmin = isAdminRoleCode(u.roleId) || isAdminRoleCode(u.role);
      roleBadgeEl.className = `role-badge ${isUserAdmin ? 'admin' : 'funcionario'}`;
      roleBadgeEl.innerHTML = `
        <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z"/></svg>
        <span>${roleName}</span>
      `;
    }

    // Visibilidad exclusiva de administración de Usuarios para Administrador
    const isAdmin = isAdminRoleCode(u.roleId) || isAdminRoleCode(u.role);
    const navUsuarios = document.getElementById('nav-usuarios');
    if (navUsuarios) {
      navUsuarios.style.display = isAdmin ? 'flex' : 'none';
    }
  };

  window.updateUserProfileUI();

  // 3.1 Aviso automático tras redirección por falta de permisos (?denied=1)
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('denied') === '1') {
      params.delete('denied');
      const cleanQuery = params.toString();
      const nextUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
      setTimeout(() => {
        window.showToast(
          'Acceso restringido: tu rol actual no cuenta con permisos de visualización para ese módulo.',
          'warning',
          'Control de Acceso RBAC'
        );
      }, 150);
    }
  } catch {}

  // 3.2 Control RBAC dinámico (sincronización de Sidebar, roles personalizados y Modo Solo Lectura)
  function cleanupSidebarDividers() {
    const nav = document.getElementById('sidebar-nav-menu');
    if (!nav) return;
    const children = Array.from(nav.children) as HTMLElement[];
    let seenVisibleLinkBeforeDivider = false;
    let lastVisibleDivider: HTMLElement | null = null;

    children.forEach((child) => {
      if (child.classList.contains('nav-divider')) {
        if (seenVisibleLinkBeforeDivider) {
          child.style.display = '';
          lastVisibleDivider = child;
          seenVisibleLinkBeforeDivider = false;
        } else {
          child.style.display = 'none';
        }
      } else if (child.style.display !== 'none') {
        seenVisibleLinkBeforeDivider = true;
        lastVisibleDivider = null;
      }
    });

    if (lastVisibleDivider) {
      (lastVisibleDivider as HTMLElement).style.display = 'none';
    }
  }

  function isSafeReadOnlyControl(el: HTMLElement): boolean {
    const tag = el.tagName.toLowerCase();
    const id = (el.id || '').toLowerCase();
    const cls = (typeof el.className === 'string' ? el.className : '').toLowerCase();
    const text = (el.textContent || '').trim().toLowerCase();
    const typeAttr = (el.getAttribute('type') || '').toLowerCase();

    if (tag === 'a' && !cls.includes('btn-delete') && !cls.includes('btn-remove')) {
      return true;
    }

    // Botones explícitos de mutación nunca son seguros en modo solo lectura
    const mutatingTokens = [
      'create', 'new', 'nuevo', 'nueva', 'add', 'agregar', 'registrar',
      'edit', 'editar', 'update', 'actualizar', 'save', 'guardar',
      'delete', 'eliminar', 'borrar', 'remove', 'anular',
      'upload', 'subir', 'cargar', 'send', 'enviar', 'reenviar', 'recordatorio',
      'approve', 'aprobar', 'reject', 'rechazar', 'prorroga', 'completar',
      'export', 'drive', 'respald', 'sync', 'sincronizar', 'config', 'smtp',
      'manage-perms', 'manage-roles', 'submit'
    ];

    const haystack = `${id} ${cls} ${text}`;
    const looksMutating =
      typeAttr === 'submit' ||
      mutatingTokens.some((tok) => haystack.includes(tok));

    if (!looksMutating) {
      return true;
    }

    // Excepciones explícitas de lectura/UI (cerrar modal, filtros, búsqueda, ver detalles)
    const safeReadTokens = ['close', 'cerrar', 'cancel', 'cancelar', 'filter', 'tab', 'search', 'buscar', 'view-detail', 'ver-detalle', 'prev', 'next'];
    if (safeReadTokens.some((tok) => id.includes(tok) || cls.includes(tok))) {
      return true;
    }

    return false;
  }

  function applyClientRbacReadonlyMode(rbacUser: ClientRbacUserState) {
    const currentPath = window.location.pathname;
    const mod = getModuleByPath(currentPath);
    if (!mod || rbacUser.isAdmin) return;

    if (!hasModulePermission(rbacUser.effectivePermissions, mod.id, 'ver', false)) {
      const target = getFirstAllowedPath(rbacUser.effectivePermissions, false);
      if (target !== currentPath.replace(/\/+$/, '')) {
        window.location.replace(`${target}?denied=1`);
      }
      return;
    }

    const hasGranularWrite = Array.isArray(mod.acciones)
      ? mod.acciones.some(
          (act) => act.id !== 'ver' && hasModulePermission(rbacUser.effectivePermissions, mod.id, act.id, false)
        )
      : false;
    const canManage =
      hasGranularWrite || hasModulePermission(rbacUser.effectivePermissions, mod.id, 'gestionar', false);
    if (canManage) {
      document.body.removeAttribute('data-sgd-readonly');
      return;
    }

    document.body.dataset.sgdReadonly = 'true';

    if (!document.getElementById('sgd-rbac-readonly-style')) {
      const styleEl = document.createElement('style');
      styleEl.id = 'sgd-rbac-readonly-style';
      styleEl.textContent = `
        body[data-sgd-readonly="true"] [data-rbac-locked="true"] {
          opacity: 0.45 !important;
          cursor: not-allowed !important;
        }
        .sgd-rbac-readonly-banner {
          display: flex;
          align-items: center;
          gap: 10px;
          background: var(--badge-amber-bg);
          border: 1px solid var(--brand-gold-border);
          border-left: 4px solid #B5A160;
          color: var(--brand-gold-text);
          padding: 10px 14px;
          border-radius: 10px;
          font-size: 0.80rem;
          font-weight: 700;
          margin-bottom: 16px;
        }
      `;
      document.head.appendChild(styleEl);
    }

    const contentBody = document.querySelector('.content-body');
    if (contentBody && !document.getElementById('sgd-readonly-banner')) {
      const banner = document.createElement('div');
      banner.id = 'sgd-readonly-banner';
      banner.className = 'sgd-rbac-readonly-banner';
      banner.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="flex-shrink: 0;">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
        </svg>
        <span>Modo Solo Lectura: tu rol (${rbacUser.roleName}) permite consultar ${mod.label}, pero las acciones de modificación están restringidas.</span>
      `;
      contentBody.insertAdjacentElement('afterbegin', banner);
    }

    const lockMutatingControls = () => {
      const root = document.querySelector('.content-body');
      if (!root) return;
      root.querySelectorAll<HTMLElement>('button, input[type="submit"], input[type="file"]').forEach((el) => {
        if (isSafeReadOnlyControl(el) && el.tagName.toLowerCase() !== 'input') return;
        if (el.tagName.toLowerCase() === 'input' && (el as HTMLInputElement).type === 'file') {
          el.setAttribute('data-rbac-locked', 'true');
          (el as HTMLInputElement).disabled = true;
          el.title = 'Modo Solo Lectura: carga deshabilitada';
          return;
        }
        el.setAttribute('data-rbac-locked', 'true');
        el.setAttribute('aria-disabled', 'true');
        if (!el.title) el.title = 'Modo Solo Lectura: acción restringida por permisos RBAC';
      });
    };

    lockMutatingControls();

    const mainContainer = document.querySelector('.content-body') || document.body;
    let rafPending = false;
    const observer = new MutationObserver(() => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        lockMutatingControls();
      });
    });
    observer.observe(mainContainer, { childList: true, subtree: true });

    const blockMutationHandler = (e: Event) => {
      const rawTarget = e.target as HTMLElement | null;
      if (!rawTarget) return;
      if (rawTarget.closest('#app-sidebar, .topbar, #sgd-system-dialog')) return;

      if (e.type === 'submit') {
        const form = rawTarget as HTMLFormElement;
        const formId = (form.id || '').toLowerCase();
        if (!formId.includes('search') && !formId.includes('filter')) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          window.showToast(
            'Modo Solo Lectura: no tienes permiso de interacción/gestión en este módulo.',
            'warning',
            'Acción Restringida'
          );
        }
        return;
      }

      const btn = rawTarget.closest('button, input[type="submit"], input[type="file"], label[for]') as HTMLElement | null;
      if (!btn) return;
      const isLocked = btn.getAttribute('data-rbac-locked') === 'true' || !isSafeReadOnlyControl(btn);
      if (isLocked) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        window.showToast(
          'Modo Solo Lectura: no tienes permiso de interacción/gestión en este módulo.',
          'warning',
          'Acción Restringida'
        );
      }
    };

    document.addEventListener('click', blockMutationHandler, true);
    document.addEventListener('submit', blockMutationHandler, true);
  }

  // 4. Sincronizar perfil, fotografía y permisos RBAC efectivos en background
  (async () => {
    try {
      const rbacRes = await fetch('/api/admin/rbac?mode=me', { credentials: 'same-origin' });
      if (rbacRes.ok) {
        const rbacData = await rbacRes.json();
        if (rbacData?.success && rbacData.user) {
          window.sgdRbacState = {
            user: rbacData.user,
            roles: Array.isArray(rbacData.roles) ? rbacData.roles : SYSTEM_ROLES,
          };

          const serverUser = rbacData.user as ClientRbacUserState;
          const serverName = serverUser.fullName || activeUser.name;
          const serverInitials =
            serverName
              .split(' ')
              .filter(Boolean)
              .map((n: string) => n[0])
              .join('')
              .substring(0, 2)
              .toUpperCase() || activeUser.initials;
          const serverAvatar = serverUser.avatarUrl ? String(serverUser.avatarUrl) : null;

          if (!serverAvatar && serverUser.id) {
            localStorage.removeItem(`sgd_avatar_${serverUser.id}`);
          } else if (serverAvatar && serverUser.id) {
            localStorage.setItem(`sgd_avatar_${serverUser.id}`, serverAvatar);
          }

          activeUser = {
            ...activeUser,
            id: serverUser.id || activeUser.id,
            name: serverName,
            email: serverUser.email || activeUser.email,
            initials: serverInitials,
            avatar_url: serverAvatar,
            avatarUrl: serverAvatar,
            role: serverUser.roleName || getRoleDisplayName(serverUser.roleId, window.sgdRbacState.roles),
            roleId: serverUser.roleId || activeUser.roleId,
            avatarColor: serverUser.isAdmin ? '#00594E' : '#B5A160',
          };
          localStorage.setItem('sgd_current_user', JSON.stringify({
            id: activeUser.id,
            name: activeUser.name,
            email: activeUser.email,
            role: activeUser.role,
            roleId: activeUser.roleId,
            initials: activeUser.initials,
            avatarColor: activeUser.avatarColor,
            avatar_url: activeUser.avatar_url,
            avatarUrl: activeUser.avatarUrl,
          }));
          window.currentLoggedUser = activeUser;
          window.updateUserProfileUI();

          // Sincronizar enlaces del Sidebar con permisos reales
          document.querySelectorAll<HTMLElement>('#sidebar-nav-menu a[data-module-id]').forEach((link) => {
            const modId = link.getAttribute('data-module-id');
            if (!modId) return;
            const visible = hasModulePermission(serverUser.effectivePermissions, modId, 'ver', serverUser.isAdmin);
            link.style.display = visible ? '' : 'none';
          });
          cleanupSidebarDividers();
          applyClientRbacReadonlyMode(serverUser);
        }
      }

      // Solo consultar si hay un ID o email real — NUNCA usar un email fijo como fallback
      if (!activeUser.id && !activeUser.email) return;
      const userEmail = activeUser.email;
      const filterParts: string[] = [];
      if (activeUser.id) filterParts.push(`id.eq.${activeUser.id}`);
      if (userEmail) filterParts.push(`email.eq.${userEmail}`);
      const userFilter = filterParts.join(',');
      const { data: profile } = await supabase
        .from('profiles')
        .select('avatar_url, full_name, role')
        .or(userFilter)
        .maybeSingle();

      if (profile) {
        const dbAvatar = profile.avatar_url ? String(profile.avatar_url) : null;
        if (dbAvatar !== activeUser.avatar_url) {
          activeUser.avatar_url = dbAvatar;
          activeUser.avatarUrl = dbAvatar;
          window.currentLoggedUser = activeUser;

          const raw = localStorage.getItem('sgd_current_user');
          let obj = raw ? JSON.parse(raw) : {};
          obj.avatar_url = dbAvatar;
          obj.avatarUrl = dbAvatar;
          localStorage.setItem('sgd_current_user', JSON.stringify(obj));

          if (dbAvatar && activeUser.id) {
            localStorage.setItem(`sgd_avatar_${activeUser.id}`, dbAvatar);
          } else if (activeUser.id) {
            localStorage.removeItem(`sgd_avatar_${activeUser.id}`);
          }

          window.updateUserProfileUI();
        }
      }
    } catch (err) {
      console.warn('Sincronización de perfil y RBAC en background completada:', err);
    }
  })();

  // 5. Escuchar evento de actualización de usuario en tiempo real
  function handleProfileUpdatedGlobal(e: any) {
    const detail = e.detail || {};
    if (detail.userId && window.currentLoggedUser.id && detail.userId !== window.currentLoggedUser.id) {
      return;
    }
    const hasAvatarProp =
      Object.prototype.hasOwnProperty.call(detail, 'avatarUrl') ||
      Object.prototype.hasOwnProperty.call(detail, 'avatar_url');
    const newAvatar = detail.avatarUrl !== undefined ? detail.avatarUrl : detail.avatar_url;

    if (hasAvatarProp) {
      window.currentLoggedUser.avatar_url = newAvatar || null;
      (window.currentLoggedUser as any).avatarUrl = newAvatar || null;
      if (window.currentLoggedUser.id) {
        if (newAvatar) {
          localStorage.setItem(`sgd_avatar_${window.currentLoggedUser.id}`, newAvatar);
        } else {
          localStorage.removeItem(`sgd_avatar_${window.currentLoggedUser.id}`);
        }
      }
    }
    if (detail.nombre) {
      window.currentLoggedUser.name = detail.nombre;
      window.currentLoggedUser.initials =
        String(detail.nombre)
          .split(' ')
          .filter(Boolean)
          .map((n: string) => n[0])
          .join('')
          .substring(0, 2)
          .toUpperCase() || window.currentLoggedUser.initials;
      document.querySelectorAll<HTMLElement>('[data-user-display-name], #user-display-name').forEach((el) => {
        el.textContent = detail.nombre;
      });
    }
    window.updateUserProfileUI();
  }

  window.addEventListener('sgd-user-updated', handleProfileUpdatedGlobal);
  window.addEventListener('unitropico:profile-updated', handleProfileUpdatedGlobal);

  // 6. Fecha del Topbar en zona horaria America/Bogota (formato compacto < 640px)
  const dateBadge = document.getElementById('topbar-date-badge');
  const dateWeekdayEl = document.getElementById('current-date-weekday');
  const dateMainEl = document.getElementById('current-date-main');
  const dateText = document.getElementById('current-date-text');
  const mqCompactDate = window.matchMedia('(max-width: 639px)');
  const MONTHS_SHORT_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const MONTHS_LONG_ES = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
  ];

  const updateTopbarDate = () => {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);

    const yearNum = Number(parts.find((p) => p.type === 'year')?.value || now.getFullYear());
    const monthIdx = Math.max(0, Math.min(11, Number(parts.find((p) => p.type === 'month')?.value || 1) - 1));
    const dayNum = Number(parts.find((p) => p.type === 'day')?.value || now.getDate());
    const dayPadded = String(dayNum).padStart(2, '0');

    const wShortRaw = new Intl.DateTimeFormat('es-CO', {
      timeZone: 'America/Bogota',
      weekday: 'short',
    })
      .format(now)
      .replace(/\./g, '')
      .trim();
    const wShort = wShortRaw ? wShortRaw.charAt(0).toUpperCase() + wShortRaw.slice(1) : '';

    const wLongRaw = new Intl.DateTimeFormat('es-CO', {
      timeZone: 'America/Bogota',
      weekday: 'long',
    }).format(now);
    const wLong = wLongRaw ? wLongRaw.charAt(0).toUpperCase() + wLongRaw.slice(1) : '';

    const fullTitle = `${wLong}, ${dayNum} de ${MONTHS_LONG_ES[monthIdx]} de ${yearNum}`;
    const desktopStr = `${dayNum} ${MONTHS_SHORT_ES[monthIdx]} ${yearNum}`;
    const mobileStr = `${dayPadded} ${MONTHS_SHORT_ES[monthIdx]}`;

    if (dateBadge) {
      dateBadge.setAttribute('title', fullTitle);
    }
    if (dateWeekdayEl) {
      dateWeekdayEl.textContent = wShort;
    }
    if (dateMainEl) {
      dateMainEl.textContent = mqCompactDate.matches ? mobileStr : desktopStr;
    } else if (dateText) {
      dateText.textContent = mqCompactDate.matches ? mobileStr : `${wShort} · ${desktopStr}`;
    }
  };
  updateTopbarDate();
  if (typeof mqCompactDate.addEventListener === 'function') {
    mqCompactDate.addEventListener('change', updateTopbarDate);
  }

  // 7. Menú móvil / tablet (Drawer deslizante + bloqueo temporal de scroll)
  const btnMenuToggle = document.getElementById('btn-mobile-menu-toggle');
  const btnMenuClose = document.getElementById('btn-mobile-sidebar-close');
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');
  const sidebarEl = document.querySelector('.sidebar');
  const sidebarNavEl = document.getElementById('sidebar-nav-menu');
  const mqDesktopShell = window.matchMedia('(min-width: 1025px)');

  function openSidebar() {
    if (!sidebarEl) return;
    sidebarEl.classList.add('mobile-open');
    sidebarBackdrop?.classList.add('active');
    document.body.classList.add('drawer-scroll-locked');
    btnMenuToggle?.setAttribute('aria-expanded', 'true');
  }

  function closeSidebar() {
    sidebarEl?.classList.remove('mobile-open');
    sidebarBackdrop?.classList.remove('active');
    document.body.classList.remove('drawer-scroll-locked');
    btnMenuToggle?.setAttribute('aria-expanded', 'false');
  }

  btnMenuToggle?.addEventListener('click', () => {
    if (sidebarEl?.classList.contains('mobile-open')) {
      closeSidebar();
    } else {
      openSidebar();
    }
  });
  btnMenuClose?.addEventListener('click', closeSidebar);
  sidebarBackdrop?.addEventListener('click', closeSidebar);

  // Cerrar drawer automáticamente al pulsar cualquier enlace o tecla Escape
  sidebarNavEl?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('a') && !mqDesktopShell.matches) {
      closeSidebar();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sidebarEl?.classList.contains('mobile-open')) {
      closeSidebar();
    }
  });

  // Garantizar que al volver a escritorio nunca quede el scroll bloqueado ni el drawer abierto
  if (typeof mqDesktopShell.addEventListener === 'function') {
    mqDesktopShell.addEventListener('change', (ev) => {
      if (ev.matches) closeSidebar();
    });
  }

  // 7.1 Barra lateral plegable a Mini-Rail con tooltip flotante sin recorte
  const btnCollapseSidebar = document.getElementById('btn-collapse-sidebar');

  const miniTooltip = document.createElement('div');
  miniTooltip.id = 'sidebar-mini-tooltip';
  miniTooltip.className = 'sidebar-mini-tooltip';
  miniTooltip.setAttribute('role', 'tooltip');
  miniTooltip.setAttribute('aria-hidden', 'true');
  document.body.appendChild(miniTooltip);

  function hideMiniTooltip() {
    miniTooltip.classList.remove('is-visible');
    miniTooltip.setAttribute('aria-hidden', 'true');
  }

  function showMiniTooltipFor(target: HTMLElement) {
    if (window.innerWidth < 1025 || !document.body.classList.contains('sidebar-collapsed')) return;
    const text = target.getAttribute('data-tooltip');
    if (!text) return;
    const rect = target.getBoundingClientRect();
    const centerY = Math.max(20, Math.min(window.innerHeight - 20, rect.top + rect.height / 2));
    miniTooltip.textContent = text;
    miniTooltip.style.top = `${centerY}px`;
    miniTooltip.style.left = `${rect.right + 12}px`;
    miniTooltip.setAttribute('aria-hidden', 'false');
    miniTooltip.classList.add('is-visible');
  }

  function setSidebarCollapsed(collapsed: boolean) {
    hideMiniTooltip();
    document.documentElement.classList.add('sidebar-user-toggled');
    if (collapsed) {
      document.body.classList.add('sidebar-collapsed');
      document.documentElement.classList.add('sidebar-is-collapsed');
      document.documentElement.setAttribute('data-sidebar-collapsed', 'true');
      localStorage.setItem('sgd_sidebar_collapsed', 'true');
      localStorage.setItem('unitropico_sidebar_collapsed', 'true');
      btnCollapseSidebar?.setAttribute('aria-expanded', 'false');
    } else {
      document.body.classList.remove('sidebar-collapsed');
      document.documentElement.classList.remove('sidebar-is-collapsed');
      document.documentElement.removeAttribute('data-sidebar-collapsed');
      localStorage.setItem('sgd_sidebar_collapsed', 'false');
      localStorage.setItem('unitropico_sidebar_collapsed', 'false');
      btnCollapseSidebar?.setAttribute('aria-expanded', 'true');
    }
  }

  // Inicializar estado guardado en navegador en escritorio
  const isInitiallyCollapsed = window.innerWidth >= 1025 && (
    localStorage.getItem('sgd_sidebar_collapsed') === 'true' ||
    localStorage.getItem('unitropico_sidebar_collapsed') === 'true' ||
    localStorage.getItem('sidebar_collapsed') === 'true' ||
    localStorage.getItem('sidebarCollapsed') === 'true'
  );
  if (isInitiallyCollapsed) {
    document.body.classList.add('sidebar-collapsed');
    document.documentElement.classList.add('sidebar-is-collapsed');
    document.documentElement.setAttribute('data-sidebar-collapsed', 'true');
    btnCollapseSidebar?.setAttribute('aria-expanded', 'false');
  } else {
    document.body.classList.remove('sidebar-collapsed');
    document.documentElement.classList.remove('sidebar-is-collapsed');
    document.documentElement.removeAttribute('data-sidebar-collapsed');
    btnCollapseSidebar?.setAttribute('aria-expanded', 'true');
  }

  btnCollapseSidebar?.addEventListener('click', () => {
    document.documentElement.classList.add('sidebar-user-toggled');
    const isCurrentlyCollapsed = document.body.classList.contains('sidebar-collapsed');
    setSidebarCollapsed(!isCurrentlyCollapsed);
  });

  document.querySelectorAll('#app-sidebar [data-tooltip]').forEach((el) => {
    const htmlEl = el as HTMLElement;
    htmlEl.addEventListener('mouseenter', () => showMiniTooltipFor(htmlEl));
    htmlEl.addEventListener('focusin', () => showMiniTooltipFor(htmlEl));
    htmlEl.addEventListener('mouseleave', hideMiniTooltip);
    htmlEl.addEventListener('focusout', hideMiniTooltip);
  });

  document.getElementById('sidebar-nav-menu')?.addEventListener('scroll', hideMiniTooltip, { passive: true });
  window.addEventListener('resize', () => {
    hideMiniTooltip();
    if (window.innerWidth < 1025) {
      document.body.classList.remove('sidebar-collapsed');
    } else if (localStorage.getItem('sgd_sidebar_collapsed') === 'true') {
      document.body.classList.add('sidebar-collapsed');
    }
  });

  // Atajo de teclado (Ctrl + B) para conmutar barra lateral
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'b' || e.key === 'B')) {
      e.preventDefault();
      if (window.innerWidth < 1025) return;
      const isNowCollapsed = document.body.classList.contains('sidebar-collapsed');
      setSidebarCollapsed(!isNowCollapsed);
    }
  });

  // 7.2 Persistencia de Scroll y Estado Activo en la Barra Lateral
  const sidebarNavMenu = document.getElementById('sidebar-nav-menu');
  const appSidebar = document.getElementById('app-sidebar');

  function restoreSidebarScrollPos() {
    try {
      const saved = sessionStorage.getItem('sidebar_scroll_pos');
      if (saved !== null) {
        const pos = parseInt(saved, 10);
        if (sidebarNavMenu && !isNaN(pos)) {
          sidebarNavMenu.scrollTop = pos;
        }
        if (appSidebar && !isNaN(pos)) {
          appSidebar.scrollTop = pos;
        }
      }
    } catch (e) { }
  }

  // Guardar en evento scroll pasivo
  sidebarNavMenu?.addEventListener('scroll', () => {
    sessionStorage.setItem('sidebar_scroll_pos', String(sidebarNavMenu.scrollTop));
  }, { passive: true });

  appSidebar?.addEventListener('scroll', () => {
    sessionStorage.setItem('sidebar_scroll_pos', String(appSidebar.scrollTop));
  }, { passive: true });

  // Guardar inmediatamente antes de navegar al hacer clic en un enlace
  document.querySelectorAll('#sidebar-nav-menu a, .sidebar a').forEach((link) => {
    link.addEventListener('click', () => {
      if (sidebarNavMenu) {
        sessionStorage.setItem('sidebar_scroll_pos', String(sidebarNavMenu.scrollTop));
      } else if (appSidebar) {
        sessionStorage.setItem('sidebar_scroll_pos', String(appSidebar.scrollTop));
      }
    });
  });

  // Restaurar de forma inmediata
  restoreSidebarScrollPos();

  // Asegurar clase .active en el enlace del módulo actual
  try {
    const currentPath = window.location.pathname.replace(/\/$/, '') || '/';
    const navLinks = document.querySelectorAll('#sidebar-nav-menu .nav-item');
    navLinks.forEach((link) => {
      const href = (link.getAttribute('href') || '').replace(/\/$/, '');
      if (href && (currentPath === href || (href !== '/dashboard' && href !== '' && currentPath.startsWith(href)))) {
        navLinks.forEach((l) => l.classList.remove('active'));
        link.classList.add('active');
      }
    });
  } catch (e) { }

  // 8. Cierre de sesión definitivo y purga integral de almacenamiento y cookies
  function purgeClientSessionCache() {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    localStorage.removeItem('sgd_current_user');
    localStorage.removeItem('unitropico_user_avatar');
    localStorage.removeItem('sgd_user_avatar');
    localStorage.removeItem('unitropico_active_user_email');
    localStorage.removeItem('unitropico_user_name');
    localStorage.removeItem('unitropico_user_id');
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith('sgd_avatar_')) {
        localStorage.removeItem(k);
      }
    }
    sessionStorage.clear();

    const cookiesToPurge = [
      SESSION_COOKIE_KEY,
      'sb-access-token',
      'sb-refresh-token',
      'sgd_session_user',
      'sgd_session_email',
      'unitropico_active_user_email'
    ];
    cookiesToPurge.forEach(name => {
      document.cookie = `${name}=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT;`;
    });
  }

  (window as any).purgeSgdClientSession = purgeClientSessionCache;

  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } catch {}
    try {
      await supabase.auth.signOut();
    } catch (e) {
      console.warn('Aviso cerrando sesión en Supabase:', e);
    }

    purgeClientSessionCache();

    window.showToast('Sesión finalizada. Redirigiendo...', 'info');
    setTimeout(() => {
      window.location.replace('/login');
    }, 300);
  });

  // Prevenir que el botón "Atrás" del navegador muestre vistas protegidas en caché (bfcache)
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      const hasLocalUser = localStorage.getItem('sgd_current_user') || localStorage.getItem(SESSION_STORAGE_KEY);
      const hasCookie = document.cookie.includes(SESSION_COOKIE_KEY);
      if (!hasLocalUser && !hasCookie) {
        window.location.replace('/login');
      }
    }
  });

  // 9. Conmutador de Perfiles (Simulador RBAC)
  const switchUserModal = document.getElementById('switch-user-modal');
  const btnToggleRole = document.getElementById('btn-toggle-role');
  const btnCloseSwitchUser = document.getElementById('btn-close-switch-user-modal');
  const btnCloseSwitchFooter = document.getElementById('btn-close-switch-modal-footer');
  const userSwitcherContainer = document.getElementById('user-switcher-container');

  function renderUserSwitcher() {
    if (!userSwitcherContainer) return;
    userSwitcherContainer.innerHTML = '';

    INSTITUTIONAL_USERS.forEach((u) => {
      const isCurrent = u.id === window.currentLoggedUser.id;
      const role = SYSTEM_ROLES.find(r => r.id === u.roleId);
      const card = document.createElement('div');
      card.className = `user-switch-card ${isCurrent ? 'active' : ''}`;
      card.style.cssText = `
        display: flex; align-items: center; justify-content: space-between;
        padding: 12px 16px; border: 1px solid ${isCurrent ? 'var(--primary)' : 'var(--border-color)'};
        border-radius: 8px; margin-bottom: 8px; cursor: pointer;
        background: ${isCurrent ? 'var(--primary-subtle)' : 'var(--bg-surface)'};
        transition: all 0.2s;
      `;
      card.innerHTML = `
        <div style="display: flex; align-items: center; gap: 12px;">
          <div style="width: 36px; height: 36px; border-radius: 50%; background: ${u.avatarColor}; color: #fff; font-weight: 700; display: flex; align-items: center; justify-content: center; font-size: 0.85rem; overflow: hidden;">
            ${u.avatar_url ? `<img src="${u.avatar_url}" style="width:100%; height:100%; object-fit:cover;" />` : u.initials}
          </div>
          <div>
            <div style="font-weight: 700; font-size: 0.9rem; color: var(--text-main);">${u.name}</div>
            <div style="font-size: 0.78rem; color: var(--text-muted);">${u.role} &bull; ${u.email}</div>
          </div>
        </div>
        <div style="display: flex; align-items: center; gap: 8px;">
          <span class="role-badge" style="background: ${role?.color || '#0284c7'}; color: #fff; font-size: 0.7rem; padding: 3px 8px; border-radius: 4px;">
            ${role?.name || u.role}
          </span>
          ${isCurrent ? '<span style="color: var(--primary); font-weight: 800; font-size: 0.85rem;">(Activo)</span>' : ''}
        </div>
      `;

      card.addEventListener('click', () => {
        window.currentLoggedUser = u;
        const payload = { userId: u.id, email: u.email, loggedAt: new Date().toISOString() };
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
        document.cookie = `${SESSION_COOKIE_KEY}=${u.id}; path=/; max-age=${7 * 24 * 3600}; SameSite=Lax`;
        if (u.email) {
          localStorage.setItem('unitropico_active_user_email', u.email.toLowerCase());
          document.cookie = `sgd_session_email=${encodeURIComponent(u.email)}; path=/; max-age=${7 * 24 * 3600}; SameSite=Lax`;
          document.cookie = `unitropico_active_user_email=${encodeURIComponent(u.email.toLowerCase())}; path=/; max-age=${7 * 24 * 3600}; SameSite=Lax`;
        }
        window.updateUserProfileUI();
        if (switchUserModal) switchUserModal.style.display = 'none';
        window.showToast(`Perfil conmutado a: ${u.name} (${u.role})`, 'info');
        renderUserSwitcher();
      });

      userSwitcherContainer.appendChild(card);
    });
  }

  btnToggleRole?.addEventListener('click', () => {
    renderUserSwitcher();
    if (switchUserModal) switchUserModal.style.display = 'flex';
  });

  btnCloseSwitchUser?.addEventListener('click', () => {
    if (switchUserModal) switchUserModal.style.display = 'none';
  });

  btnCloseSwitchFooter?.addEventListener('click', () => {
    if (switchUserModal) switchUserModal.style.display = 'none';
  });

  // Inicializar motor global de desplegables personalizados institucionales
  initCustomSelects();
}

/**
 * Motor Reutilizable de Desplegables Personalizados Institucionales (Custom Selects)
 */
export function initCustomSelects() {
  function closeAllMenus() {
    document.querySelectorAll('.u-select-menu.is-open').forEach((menu) => {
      menu.classList.remove('is-open');
    });
    document.querySelectorAll('.u-select-trigger[aria-expanded="true"]').forEach((trig) => {
      trig.setAttribute('aria-expanded', 'false');
    });
  }

  // Refrescar un select personalizado específico
  window.refrescarSelectPersonalizado = function (selectEl: HTMLElement) {
    if (!(selectEl instanceof HTMLSelectElement)) return;
    const wrapper = (selectEl as any).__wrapper || selectEl.closest('.u-select-wrapper');
    if (!wrapper) return;
    const trigger = wrapper.querySelector('.u-select-trigger') as HTMLButtonElement | null;
    const valueContainer = wrapper.querySelector('.u-select-value') as HTMLSpanElement | null;
    const menu = (wrapper as any).__menu as HTMLDivElement | null;
    if (!trigger || !valueContainer || !menu) return;

    trigger.disabled = selectEl.disabled;

    // Buscar opción seleccionada o primera
    const selectedOption =
      selectEl.selectedOptions && selectEl.selectedOptions[0]
        ? selectEl.selectedOptions[0]
        : selectEl.options[selectEl.selectedIndex] || selectEl.options[0];

    const selectedVal = selectedOption ? selectedOption.value : '';
    const selectedText = selectedOption ? selectedOption.text : '';
    const selectedColor = selectedOption?.getAttribute('data-color') || '';

    // Renderizar valor actual en el botón trigger
    let triggerHtml = '';
    if (selectedColor) {
      triggerHtml += `<span class="u-select-dot" style="background-color: ${selectedColor};"></span>`;
    }
    triggerHtml += `<span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${selectedText || 'Seleccione una opción'}</span>`;
    valueContainer.innerHTML = triggerHtml;

    // Reconstruir lista de opciones dentro del menú flotante
    menu.innerHTML = '';
    Array.from(selectEl.options).forEach((opt) => {
      const isSelected = opt.value === selectedVal;
      const optColor = opt.getAttribute('data-color') || '';
      const optBtn = document.createElement('button');
      optBtn.type = 'button';
      optBtn.className = `u-select-option ${isSelected ? 'is-selected' : ''}`;
      optBtn.setAttribute('data-value', opt.value);
      optBtn.setAttribute('role', 'option');
      optBtn.setAttribute('aria-selected', isSelected ? 'true' : 'false');

      let optContent = `<div style="display:flex; align-items:center; gap:8px; min-width:0; flex:1;">`;
      if (optColor) {
        optContent += `<span class="u-select-dot" style="background-color: ${optColor};"></span>`;
      }
      optContent += `<span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${opt.text}</span></div>`;
      if (isSelected) {
        optContent += `<svg class="u-select-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>`;
      }
      optBtn.innerHTML = optContent;

      optBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (selectEl.value !== opt.value) {
          selectEl.value = opt.value;
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
          selectEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        window.refrescarSelectPersonalizado?.(selectEl);
        closeAllMenus();
        trigger.focus();
      });

      menu.appendChild(optBtn);
    });
  };

  // Inicializar todos los selects aptos en la página
  window.inicializarSelectsPersonalizados = function () {
    const selects = document.querySelectorAll<HTMLSelectElement>(
      'select:not([data-native-select="true"]):not([multiple])'
    );

    selects.forEach((sel) => {
      if ((sel as any).__wrapper || sel.closest('.u-select-wrapper')) {
        window.refrescarSelectPersonalizado?.(sel);
        return;
      }

      // Ocultar select nativo manteniéndolo funcional para FormData y eventos
      sel.classList.add('sr-only');
      sel.style.position = 'absolute';
      sel.style.width = '1px';
      sel.style.height = '1px';
      sel.style.padding = '0';
      sel.style.margin = '-1px';
      sel.style.overflow = 'hidden';
      sel.style.clip = 'rect(0, 0, 0, 0)';
      sel.style.border = '0';
      sel.style.pointerEvents = 'none';

      // Crear contenedor wrapper
      const wrapper = document.createElement('div');
      wrapper.className = 'u-select-wrapper';
      sel.parentNode?.insertBefore(wrapper, sel);
      wrapper.appendChild(sel);

      // Crear botón disparador (trigger)
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'u-select-trigger';
      trigger.setAttribute('aria-haspopup', 'listbox');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.disabled = sel.disabled;

      const valueContainer = document.createElement('span');
      valueContainer.className = 'u-select-value';
      trigger.appendChild(valueContainer);

      const chevron = document.createElement('span');
      chevron.className = 'u-select-chevron';
      chevron.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 9l6 6 6-6"/></svg>`;
      trigger.appendChild(chevron);
      wrapper.appendChild(trigger);

      // Crear menú flotante fijo al body para evitar cualquier recorte por overflow
      const menu = document.createElement('div');
      menu.className = 'u-select-menu';
      menu.setAttribute('role', 'listbox');
      document.body.appendChild(menu);

      // Vincular referencias cruzadas
      (wrapper as any).__menu = menu;
      (sel as any).__wrapper = wrapper;
      (sel as any).__menu = menu;

      function positionMenu() {
        const rect = trigger.getBoundingClientRect();
        menu.style.width = `${Math.max(rect.width, 160)}px`;
        menu.style.left = `${rect.left}px`;

        const spaceBelow = window.innerHeight - rect.bottom;
        const menuHeight = Math.min(menu.scrollHeight || 180, 240);

        if (spaceBelow < 220 && rect.top > 220) {
          // Abrir hacia arriba
          menu.style.top = 'auto';
          menu.style.bottom = `${window.innerHeight - rect.top + 4}px`;
        } else {
          // Abrir hacia abajo
          menu.style.bottom = 'auto';
          menu.style.top = `${rect.bottom + 4}px`;
        }
      }

      trigger.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (sel.disabled) return;

        const isOpen = menu.classList.contains('is-open');
        closeAllMenus();
        if (!isOpen) {
          positionMenu();
          menu.classList.add('is-open');
          trigger.setAttribute('aria-expanded', 'true');
        }
      });

      // Observador de mutaciones para opciones añadidas/editadas dinámicamente
      const observer = new MutationObserver(() => {
        trigger.disabled = sel.disabled;
        window.refrescarSelectPersonalizado?.(sel);
      });
      observer.observe(sel, { attributes: true, childList: true, subtree: true });

      // Sincronizar valor inicial
      window.refrescarSelectPersonalizado?.(sel);
    });
  };

  // Listeners globales de cierre y posición
  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (!target.closest('.u-select-wrapper') && !target.closest('.u-select-menu')) {
      closeAllMenus();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const openMenus = document.querySelectorAll('.u-select-menu.is-open');
      if (openMenus.length > 0) {
        e.stopPropagation();
        closeAllMenus();
      }
    }
  });

  window.addEventListener('scroll', () => closeAllMenus(), { passive: true });
  window.addEventListener('resize', () => closeAllMenus(), { passive: true });

  // Ejecución inicial
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      window.inicializarSelectsPersonalizados?.();
    });
  } else {
    window.inicializarSelectsPersonalizados?.();
  }
}
