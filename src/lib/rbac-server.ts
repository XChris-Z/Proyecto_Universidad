// src/lib/rbac-server.ts
// Resolución y persistencia server-side del modelo RBAC (12 módulos, roles personalizados y permisos por usuario)

import { supabase, supabaseAdmin } from './supabase';
import {
  ALL_PERMISSION_IDS,
  DEFAULT_FUNCIONARIO_PERMISSIONS,
  PERMISSIONS_CATALOG,
  SYSTEM_ROLES,
} from '@data/roles';
import {
  getRoleDisplayName,
  isAdminRoleCode,
  isRootRoleCode,
  normalizePermissionsList,
  tienePermiso,
} from './permissions';
import { SESSION_COOKIE_KEY } from './constants';
import type { RbacConfigState, SystemRole } from './types';

const db: any = supabaseAdmin || supabase;

export interface ResolvedUserRbac {
  authenticated: boolean;
  userId: string;
  email: string;
  fullName: string;
  cargo: string;
  avatarUrl: string | null;
  roleId: string;
  roleName: string;
  isRoot: boolean;
  isAdmin: boolean;
  effectivePermissions: string[];
  hasExplicitUserPermissions: boolean;
  roles: SystemRole[];
}

function buildDefaultState(): RbacConfigState {
  return {
    roles: SYSTEM_ROLES.map((r) => ({ ...r, permissions: [...r.permissions] })),
    userCustomRoles: {},
    userPermissionsOverride: {},
    updatedAt: new Date().toISOString(),
  };
}

export async function ensureCatalogPermissionsInDb(): Promise<void> {
  try {
    const rows = PERMISSIONS_CATALOG.map((p) => ({
      id: p.id,
      category: p.category,
      label: p.label,
      description: p.desc,
    }));
    await db.from('permissions').upsert(rows, { onConflict: 'id' });
  } catch {
    // Continuar con respaldo snapshot si RLS bloquea escritura directa en permissions
  }
}

export async function loadRbacState(): Promise<RbacConfigState> {
  const base = buildDefaultState();
  const rolesMap = new Map<string, SystemRole>();
  for (const r of base.roles) {
    rolesMap.set(r.id, { ...r, permissions: [...r.permissions] });
  }

  try {
    const [rolesRes, rolePermsRes, usersRes, userPermsRes, snapshotRes] = await Promise.all([
      db.from('roles').select('*'),
      db.from('role_permissions').select('*'),
      db.from('users').select('id, email, role_id, role_title, is_active'),
      db.from('user_permissions').select('*'),
      db
        .from('audit_logs')
        .select('after_state, raw_timestamp')
        .eq('entity', 'rbac_state_snapshot')
        .order('raw_timestamp', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const rolePermsByRole: Record<string, string[]> = {};
    if (Array.isArray(rolePermsRes.data)) {
      for (const rp of rolePermsRes.data as any[]) {
        if (!rp?.role_id || !rp?.permission_id) continue;
        if (!rolePermsByRole[rp.role_id]) rolePermsByRole[rp.role_id] = [];
        rolePermsByRole[rp.role_id]!.push(String(rp.permission_id));
      }
    }

    if (Array.isArray(rolesRes.data)) {
      for (const row of rolesRes.data as any[]) {
        if (!row?.id && !row?.code) continue;
        const id = String(row.id || row.code);
        if (isRootRoleCode(id)) {
          rolesMap.set('root', {
            ...SYSTEM_ROLES[0]!,
            id: 'root',
            code: 'root',
            name: 'Superusuario Root',
            isProtected: true,
            permissions: [...ALL_PERMISSION_IDS],
          });
          continue;
        }
        if (isAdminRoleCode(id)) {
          rolesMap.set('admin', {
            ...SYSTEM_ROLES[1]!,
            id: 'admin',
            code: 'admin',
            name: 'Administrador',
            isProtected: true,
            permissions: [...ALL_PERMISSION_IDS],
          });
          continue;
        }
        const existing = rolesMap.get(id);
        const dbRolePerms = rolePermsByRole[id];
        const normalizedPerms =
          dbRolePerms && dbRolePerms.length > 0
            ? normalizePermissionsList(dbRolePerms)
            : existing?.permissions || [...DEFAULT_FUNCIONARIO_PERMISSIONS];

        rolesMap.set(id, {
          id,
          code: String(row.code || id),
          name: id === 'funcionario' ? 'Funcionario' : String(row.name || existing?.name || id),
          level: Number(row.level || existing?.level || 2),
          levelName: id === 'funcionario' ? 'Operativo Dinámico' : String(row.level_name || 'Rol Personalizado'),
          desc: String(row.description || existing?.desc || 'Rol personalizado institucional'),
          color: String(row.color || existing?.color || '#00594E'),
          isProtected: id === 'root' || id === 'admin' || id === 'funcionario' || Boolean(row.is_protected),
          permissions: normalizedPerms,
        });
      }
    }

    const userCustomRoles: Record<string, string> = {};
    const usersEmailById: Record<string, string> = {};
    if (Array.isArray(usersRes.data)) {
      for (const u of usersRes.data as any[]) {
        if (u?.id && u?.email) usersEmailById[u.id] = String(u.email).toLowerCase();
        if (u?.role_id) {
          const rid =
            u.id === 'usr-root' || isRootRoleCode(u.role_id, u.role_title)
              ? 'root'
              : isAdminRoleCode(u.role_id)
                ? 'admin'
                : String(u.role_id);
          if (u.id) userCustomRoles[u.id] = rid;
          if (u.email) userCustomRoles[String(u.email).toLowerCase()] = rid;
        }
      }
    }

    const userPermissionsOverride: Record<string, string[]> = {};
    if (Array.isArray(userPermsRes.data)) {
      for (const up of userPermsRes.data as any[]) {
        if (!up?.user_id || !up?.permission_id || up.is_granted === false) continue;
        const uid = String(up.user_id);
        if (!userPermissionsOverride[uid]) userPermissionsOverride[uid] = [];
        userPermissionsOverride[uid]!.push(String(up.permission_id));
      }
      for (const uid of Object.keys(userPermissionsOverride)) {
        userPermissionsOverride[uid] = normalizePermissionsList(userPermissionsOverride[uid]);
        const email = usersEmailById[uid];
        if (email) userPermissionsOverride[email] = userPermissionsOverride[uid]!;
      }
    }

    // Superponer snapshot autoritativo (soporta roles personalizados + listas [] explícitamente vacías)
    const snap = (snapshotRes.data as any)?.after_state as RbacConfigState | null;
    if (snap && typeof snap === 'object') {
      if (Array.isArray(snap.roles)) {
        // Mantener roles base + roles del snapshot; eliminar roles personalizados borrados del snapshot
        const snapIds = new Set(snap.roles.map((r) => r.id));
        for (const existingKey of Array.from(rolesMap.keys())) {
          if (existingKey !== 'root' && existingKey !== 'admin' && existingKey !== 'funcionario' && !snapIds.has(existingKey)) {
            rolesMap.delete(existingKey);
          }
        }
        for (const sr of snap.roles) {
          if (!sr?.id) continue;
          if (sr.id === 'root' || isRootRoleCode(sr.id)) {
            rolesMap.set('root', {
              ...SYSTEM_ROLES[0]!,
              id: 'root',
              code: 'root',
              name: 'Superusuario Root',
              isProtected: true,
              permissions: [...ALL_PERMISSION_IDS],
            });
          } else if (sr.id === 'admin' || isAdminRoleCode(sr.id)) {
            rolesMap.set('admin', {
              ...SYSTEM_ROLES[1]!,
              id: 'admin',
              code: 'admin',
              name: 'Administrador',
              isProtected: true,
              permissions: [...ALL_PERMISSION_IDS],
            });
          } else {
            rolesMap.set(sr.id, {
              id: sr.id,
              code: sr.code || sr.id,
              name: sr.id === 'funcionario' ? 'Funcionario' : sr.name,
              level: Number(sr.level || 2),
              levelName: sr.id === 'funcionario' ? 'Operativo Dinámico' : sr.levelName || 'Rol Personalizado',
              desc: sr.desc || '',
              color: sr.color || '#00594E',
              isProtected: sr.id === 'funcionario' ? true : Boolean(sr.isProtected),
              permissions: normalizePermissionsList(sr.permissions || []),
            });
          }
        }
      }

      if (snap.userCustomRoles && typeof snap.userCustomRoles === 'object') {
        for (const [k, v] of Object.entries(snap.userCustomRoles)) {
          if (k && v) userCustomRoles[k] = String(v);
        }
      }

      if (snap.userPermissionsOverride && typeof snap.userPermissionsOverride === 'object') {
        for (const [k, v] of Object.entries(snap.userPermissionsOverride)) {
          if (k && Array.isArray(v)) {
            userPermissionsOverride[k] = normalizePermissionsList(v);
          }
        }
      }
    }

    return {
      roles: Array.from(rolesMap.values()),
      userCustomRoles,
      userPermissionsOverride,
      updatedAt: snap?.updatedAt || new Date().toISOString(),
    };
  } catch (err) {
    console.warn('[RBAC] Fallback a configuración base:', err);
    return base;
  }
}

export async function persistRbacSnapshot(
  state: RbacConfigState,
  actor: { id: string; name: string; role: string },
  clientIp?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const payload = {
    roles: state.roles,
    userCustomRoles: state.userCustomRoles,
    userPermissionsOverride: state.userPermissionsOverride,
    updatedAt: new Date().toISOString(),
  };

  const nowIso = new Date().toISOString();
  const buildRow = (actorIdVal: string | null) => ({
    actor_id: actorIdVal,
    actor_name: actor.name || 'Administrador',
    actor_role: 'Administrador',
    action: 'RBAC_STATE_SYNC',
    action_type: 'SEGURIDAD',
    entity: 'rbac_state_snapshot',
    entity_id: 'rbac_config_v2',
    details: 'Sincronización estructural de matriz RBAC (12 módulos y roles).',
    severity: 'INFO',
    ip_address: clientIp || null,
    previous_hash: 'RBAC-SNAPSHOT-ROOT',
    integrity_hash: `RBAC-${Date.now().toString(36)}`,
    after_state: payload as any,
    raw_timestamp: nowIso,
  });

  try {
    let res = await db.from('audit_logs').insert([buildRow(actor.id || 'usr-root')]);
    if (res.error) {
      res = await db.from('audit_logs').insert([buildRow(null)]);
    }
    if (res.error) {
      return { ok: false, error: res.error.message };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Error guardando snapshot RBAC' };
  }
}

export async function resolveUserRbacServer(sessionUserId?: string | null): Promise<ResolvedUserRbac> {
  const cleanSessionId = String(sessionUserId || '').trim();
  if (!cleanSessionId) {
    const base = buildDefaultState();
    return {
      authenticated: false,
      userId: '',
      email: '',
      fullName: '',
      cargo: '',
      avatarUrl: null,
      roleId: 'funcionario',
      roleName: 'Funcionario',
      isRoot: false,
      isAdmin: false,
      effectivePermissions: [],
      hasExplicitUserPermissions: false,
      roles: base.roles,
    };
  }

  const isRootId = cleanSessionId === 'usr-root';
  const [rbacState, profileRes, userRowRes] = await Promise.all([
    loadRbacState(),
    db
      .from('profiles')
      .select('id, full_name, email, role, cargo, avatar_url')
      .or(`id.eq.${cleanSessionId},email.eq.${cleanSessionId}`)
      .maybeSingle(),
    db
      .from('users')
      .select('id, name, email, role_id, role_title, is_active')
      .or(`id.eq.${cleanSessionId},email.eq.${cleanSessionId}`)
      .maybeSingle(),
  ]);

  const profile = profileRes.data as any;
  const userRow = (userRowRes as any)?.data as any;

  if (!profile && !userRow) {
    const base = buildDefaultState();
    return {
      authenticated: false,
      userId: '',
      email: '',
      fullName: '',
      cargo: '',
      avatarUrl: null,
      roleId: 'funcionario',
      roleName: 'Funcionario',
      isRoot: false,
      isAdmin: false,
      effectivePermissions: [],
      hasExplicitUserPermissions: false,
      roles: base.roles,
    };
  }

  if (userRow && userRow.is_active === false) {
    const base = buildDefaultState();
    return {
      authenticated: false,
      userId: '',
      email: '',
      fullName: '',
      cargo: '',
      avatarUrl: null,
      roleId: 'funcionario',
      roleName: 'Funcionario',
      isRoot: false,
      isAdmin: false,
      effectivePermissions: [],
      hasExplicitUserPermissions: false,
      roles: base.roles,
    };
  }

  const userId = profile?.id || userRow?.id || cleanSessionId;
  const email = String(profile?.email || userRow?.email || '').toLowerCase();
  const fullName = profile?.full_name || userRow?.name || 'Funcionario Institucional';
  const cargo = profile?.cargo || userRow?.role_title || 'Dependencia Institucional';
  const avatarUrl = profile?.avatar_url || null;

  const customRoleId =
    rbacState.userCustomRoles[userId] ||
    (email ? rbacState.userCustomRoles[email] : undefined) ||
    rbacState.userCustomRoles[cleanSessionId] ||
    userRow?.role_id;

  const isRoot =
    isRootId ||
    userId === 'usr-root' ||
    isRootRoleCode(customRoleId, userRow?.role_title || profile?.cargo) ||
    isRootRoleCode(userRow?.role_id, userRow?.role_title);

  const isAdmin =
    isRoot ||
    isAdminRoleCode(profile?.role) ||
    isAdminRoleCode(customRoleId);

  const resolvedRoleId = isRoot ? 'root' : isAdmin ? 'admin' : customRoleId || 'funcionario';
  const roleObj =
    rbacState.roles.find((r) => r.id === resolvedRoleId || r.code === resolvedRoleId) ||
    rbacState.roles.find((r) => r.id === (isRoot ? 'root' : isAdmin ? 'admin' : 'funcionario')) ||
    SYSTEM_ROLES[2]!;

  const roleName = isRoot
    ? 'Superusuario Root'
    : isAdmin
      ? 'Administrador'
      : getRoleDisplayName(roleObj.id, rbacState.roles);

  const hasOverrideById = Object.prototype.hasOwnProperty.call(rbacState.userPermissionsOverride, userId);
  const hasOverrideByEmail = Boolean(
    email && Object.prototype.hasOwnProperty.call(rbacState.userPermissionsOverride, email)
  );
  const hasOverrideBySession = Object.prototype.hasOwnProperty.call(
    rbacState.userPermissionsOverride,
    cleanSessionId
  );
  const hasExplicitUserPermissions = hasOverrideById || hasOverrideByEmail || hasOverrideBySession;

  let effectivePermissions: string[];
  if (isAdmin) {
    effectivePermissions = [...ALL_PERMISSION_IDS];
  } else if (hasExplicitUserPermissions) {
    const rawOverride =
      (hasOverrideById ? rbacState.userPermissionsOverride[userId] : undefined) ??
      (hasOverrideByEmail && email ? rbacState.userPermissionsOverride[email] : undefined) ??
      rbacState.userPermissionsOverride[cleanSessionId] ??
      [];
    effectivePermissions = normalizePermissionsList(rawOverride);
  } else {
    effectivePermissions = normalizePermissionsList(
      roleObj.permissions || DEFAULT_FUNCIONARIO_PERMISSIONS
    );
  }

  return {
    authenticated: true,
    userId,
    email,
    fullName,
    cargo,
    avatarUrl,
    roleId: resolvedRoleId,
    roleName,
    isRoot,
    isAdmin,
    effectivePermissions,
    hasExplicitUserPermissions,
    roles: rbacState.roles,
  };
}

export interface ApiPermissionRequirement {
  module: string;
  action?: string;
}

/**
 * Guard unificado Capa 4 para endpoints `/api/*`.
 * Verifica cookie de sesión, cuenta activa y al menos un permiso requerido (o rol Administrador).
 */
export async function requireApiPermission(
  cookies: any,
  requirements: ApiPermissionRequirement | ApiPermissionRequirement[] = [],
  forbiddenMessage = 'No cuenta con permisos suficientes para realizar esta operación.'
): Promise<{ ok: true; rbac: ResolvedUserRbac } | { ok: false; response: Response }> {
  const sessionUserId = cookies?.get?.(SESSION_COOKIE_KEY)?.value;
  if (!sessionUserId) {
    return {
      ok: false,
      response: new Response(JSON.stringify({ success: false, ok: false, error: 'Sesión no autenticada.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    };
  }

  const rbac = await resolveUserRbacServer(sessionUserId);
  if (!rbac.authenticated) {
    return {
      ok: false,
      response: new Response(JSON.stringify({ success: false, ok: false, error: 'Sesión inválida o cuenta inactiva.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    };
  }

  const list = Array.isArray(requirements) ? requirements : [requirements];
  if (rbac.isAdmin || list.length === 0) {
    return { ok: true, rbac };
  }

  const hasAny = list.some((req) => tienePermiso(rbac, req.module, req.action || 'ver'));
  if (!hasAny) {
    return {
      ok: false,
      response: new Response(JSON.stringify({ success: false, ok: false, error: forbiddenMessage }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    };
  }

  return { ok: true, rbac };
}

export async function countActiveRootUsersServer(rbacState?: RbacConfigState): Promise<{
  activeRootIds: Set<string>;
  totalActiveRoots: number;
}> {
  const state = rbacState || (await loadRbacState());
  const [{ data: profs }, { data: usrs }] = await Promise.all([
    db.from('profiles').select('id, email, role, cargo'),
    db.from('users').select('id, email, role_id, role_title, is_active'),
  ]);

  const userMap = new Map<string, any>();
  for (const u of (usrs as any[]) || []) {
    if (u?.id) userMap.set(String(u.id), u);
  }

  const activeRootIds = new Set<string>();
  const allRows = Array.isArray(profs) && profs.length > 0 ? (profs as any[]) : ((usrs as any[]) || []);
  for (const row of allRows) {
    const uid = String(row.id || '').trim();
    if (!uid) continue;
    const email = String(row.email || '').trim().toLowerCase();
    const uRow = userMap.get(uid);
    const isActive = uRow ? uRow.is_active !== false : true;
    if (!isActive) continue;

    const customRole = state.userCustomRoles?.[uid] || (email ? state.userCustomRoles?.[email] : undefined);
    const isRoot =
      uid === 'usr-root' ||
      isRootRoleCode(customRole, uRow?.role_title || row?.cargo) ||
      isRootRoleCode(uRow?.role_id, uRow?.role_title);
    if (isRoot) {
      activeRootIds.add(uid);
    }
  }

  return { activeRootIds, totalActiveRoots: activeRootIds.size };
}

export async function deleteInstitutionalUserServer(params: {
  targetUserId: string;
  targetEmail?: string;
  targetName?: string;
  currentRbac: ResolvedUserRbac;
  cookies: any;
  request: Request;
  clientAddress?: string;
  actor: { id: string; name: string; role: string; email?: string };
  clientIp?: string | null;
  logSystemActivityFn: (args: any) => Promise<any>;
}): Promise<{ ok: true; status: number; body: Record<string, any> } | { ok: false; status: number; body: Record<string, any> }> {
  const targetUserId = String(params.targetUserId || '').trim();
  let targetEmail = String(params.targetEmail || '').trim().toLowerCase();
  let targetName = String(params.targetName || targetEmail || targetUserId).trim();

  if (!targetUserId) {
    return { ok: false, status: 400, body: { success: false, error: 'Identificador de usuario requerido.' } };
  }

  if (!params.currentRbac.isAdmin && !tienePermiso(params.currentRbac, 'usuarios', 'eliminar')) {
    return { ok: false, status: 403, body: { success: false, error: 'No tienes permisos para eliminar usuarios.' } };
  }

  const state = await loadRbacState();
  const [{ data: targetProf }, { data: targetUserRow }] = await Promise.all([
    db.from('profiles').select('id, email, full_name, role, cargo').eq('id', targetUserId).maybeSingle(),
    db.from('users').select('id, email, name, role_id, role_title, is_active').eq('id', targetUserId).maybeSingle(),
  ]);

  if (!targetProf && !targetUserRow) {
    return { ok: false, status: 404, body: { success: false, error: 'El usuario especificado no existe.' } };
  }

  targetEmail = targetEmail || String(targetProf?.email || targetUserRow?.email || '').trim().toLowerCase();
  targetName = String(targetProf?.full_name || targetUserRow?.name || targetName).trim();

  const customRole =
    state.userCustomRoles?.[targetUserId] ||
    (targetEmail ? state.userCustomRoles?.[targetEmail] : undefined) ||
    targetUserRow?.role_id;

  const targetIsRoot =
    targetUserId === 'usr-root' ||
    isRootRoleCode(customRole, targetUserRow?.role_title || targetProf?.cargo) ||
    isRootRoleCode(targetUserRow?.role_id, targetUserRow?.role_title);

  const targetIsAdmin =
    targetIsRoot ||
    isAdminRoleCode(targetProf?.role) ||
    isAdminRoleCode(customRole);

  if (targetIsRoot && !params.currentRbac.isRoot) {
    return {
      ok: false,
      status: 403,
      body: { success: false, error: 'Solo un Superusuario Root puede eliminar otra cuenta Superusuario Root.' },
    };
  }

  if (targetIsAdmin && !params.currentRbac.isAdmin) {
    return {
      ok: false,
      status: 403,
      body: { success: false, error: 'No tienes permitido eliminar a un usuario Administrador.' },
    };
  }

  const targetIsActive = targetUserRow ? targetUserRow.is_active !== false : true;
  if (targetIsRoot && targetIsActive) {
    const { totalActiveRoots } = await countActiveRootUsersServer(state);
    if (totalActiveRoots <= 1) {
      return {
        ok: false,
        status: 400,
        body: {
          success: false,
          error:
            'No puedes eliminar el último Superusuario Root activo. Crea primero otro Superusuario Root antes de eliminar esta cuenta.',
        },
      };
    }
  }

  const isSelfDelete =
    targetUserId === params.currentRbac.userId ||
    Boolean(targetEmail && params.currentRbac.email && targetEmail === params.currentRbac.email);

  // Registrar auditoría con los datos completos antes de limpiar las referencias del usuario
  await params.logSystemActivityFn({
    request: params.request,
    clientAddress: params.clientAddress,
    cookies: params.cookies,
    actor: params.actor,
    action: isSelfDelete
      ? `Auto-eliminación de Superusuario (${targetName})`
      : `Eliminación de Usuario (${targetName})`,
    actionType: 'ELIMINACION',
    entity: 'Control de Usuarios y Roles',
    entityId: targetUserId,
    details: isSelfDelete
      ? `El usuario "${targetName}" (${targetEmail}) ejecutó la auto-eliminación segura de su propia cuenta.`
      : `Se dio de baja y eliminó la cuenta "${targetName}" (${targetEmail}).`,
    severity: 'CRITICAL',
  });

  const { error: delErr } = await db.rpc('admin_delete_user', {
    p_user_id: targetUserId,
  });

  if (delErr) {
    return {
      ok: false,
      status: 500,
      body: { success: false, error: delErr.message || 'No se pudo eliminar el usuario.' },
    };
  }

  delete state.userCustomRoles[targetUserId];
  if (targetEmail) delete state.userCustomRoles[targetEmail];
  delete state.userPermissionsOverride[targetUserId];
  if (targetEmail) delete state.userPermissionsOverride[targetEmail];

  const snapshotActor = isSelfDelete
    ? { id: '', name: params.actor.name || targetName, role: params.actor.role || 'Superusuario Root' }
    : params.actor;
  await persistRbacSnapshot(state, snapshotActor, params.clientIp);

  // Si es auto-eliminación, cerrar sesión inmediatamente limpiando cookies
  if (isSelfDelete && params.cookies?.delete) {
    const cookiesToPurge = [
      SESSION_COOKIE_KEY,
      'sb-access-token',
      'sb-refresh-token',
      'sgd_session_user',
      'sgd_session_email',
      'unitropico_active_user_email',
    ];
    for (const cName of cookiesToPurge) {
      try {
        params.cookies.delete(cName, { path: '/' });
      } catch {}
    }
  }

  return {
    ok: true,
    status: 200,
    body: {
      success: true,
      selfDeleted: isSelfDelete,
      redirectTo: isSelfDelete ? '/login' : undefined,
      message: isSelfDelete
        ? `Tu cuenta (${targetName}) fue eliminada. Cerrando sesión...`
        : `Usuario ${targetName} eliminado correctamente.`,
    },
  };
}

