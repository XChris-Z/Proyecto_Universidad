// src/pages/api/usuarios/editar.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { supabaseAdmin, supabase } from '@lib/supabase';
import { logSystemActivity, computeHumanDiff } from '@lib/audit';
import { extractClientIp, resolveSessionActor } from '@lib/request-actor';
import {
  DEFAULT_FUNCIONARIO_PERMISSIONS,
  filterNonEscalatedPermissions,
  getRoleDisplayName,
  isAdminRoleCode,
  isRootRoleCode,
  normalizePermissionsList,
} from '@lib/permisos';
import {
  countActiveRootUsersServer,
  ensureCatalogPermissionsInDb,
  loadRbacState,
  persistRbacSnapshot,
  requireApiPermission,
} from '@lib/rbac-server';

const db: any = supabaseAdmin || supabase;

export const POST: APIRoute = async ({ request, clientAddress, cookies }) => {
  try {
    // 1. Validar sesión, estado activo y permisos reales RBAC
    const guard = await requireApiPermission(
      cookies,
      { module: 'usuarios', action: 'editar' },
      'No tienes permisos para modificar funcionarios.'
    );
    if (!guard.ok) {
      return guard.response;
    }

    const currentRbac = guard.rbac;
    const callerIsAdmin = currentRbac.isAdmin;
    const actor = await resolveSessionActor(cookies);
    const clientIp = extractClientIp(request, clientAddress);

    const body = await request.json();
    const targetUserId = String(body.userId || '').trim();
    const newName = String(body.name || '').trim();
    const newEmail = String(body.email || body.userEmail || '').trim().toLowerCase();
    const selectedRoleId = String(body.roleId || 'funcionario').trim();
    const newCargo = String(body.cargo || '').trim();
    const newSubtitulo = String(body.subtitulo || '').trim();
    const newEstado = String(body.estado || 'activo').trim().toLowerCase();
    const newPassword = typeof body.password === 'string' ? body.password.trim() : '';
    const applyRolePermissions = body.applyRolePermissions !== false;

    if (!targetUserId || !newName || !newCargo) {
      return new Response(
        JSON.stringify({ success: false, error: 'Nombre completo, ID y dependencia oficial son requeridos.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 2. Consultar perfil y estado actual antes de actualizar
    const [{ data: previousProfile }, { data: previousUserRow }] = await Promise.all([
      db.from('profiles').select('*').eq('id', targetUserId).maybeSingle(),
      db.from('users').select('*').eq('id', targetUserId).maybeSingle(),
    ]);

    const state = await loadRbacState();
    const prevCustomRole =
      state.userCustomRoles?.[targetUserId] ||
      previousUserRow?.role_id ||
      previousProfile?.role ||
      'funcionario';
    const targetIsRoot =
      targetUserId === 'usr-root' ||
      isRootRoleCode(prevCustomRole, previousUserRow?.role_title || previousProfile?.cargo) ||
      isRootRoleCode(previousUserRow?.role_id, previousUserRow?.role_title);

    const targetIsAdmin =
      targetIsRoot ||
      isAdminRoleCode(previousProfile?.role) ||
      isAdminRoleCode(prevCustomRole);

    if (targetIsRoot && !currentRbac.isRoot) {
      return new Response(
        JSON.stringify({ success: false, error: 'Solo un Superusuario Root puede modificar los datos de otro Superusuario Root.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Candado anti-escalamiento: un no-admin no puede modificar a un Administrador
    if (targetIsAdmin && !callerIsAdmin) {
      return new Response(
        JSON.stringify({ success: false, error: 'Solo un Administrador puede modificar los datos de una cuenta Administrador.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const isAssigningRoot = isRootRoleCode(selectedRoleId);
    if (isAssigningRoot && !currentRbac.isRoot) {
      return new Response(
        JSON.stringify({ success: false, error: 'Solo un Superusuario Root puede asignar el rol Superusuario Root.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Candado anti-escalamiento: un no-admin no puede otorgar el rol Administrador
    const isAssigningAdmin = isAssigningRoot || isAdminRoleCode(selectedRoleId);
    if (isAssigningAdmin && !callerIsAdmin) {
      return new Response(
        JSON.stringify({ success: false, error: 'Solo un Administrador puede asignar el rol Administrador.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Candado: impedir degradar o suspender el último Superusuario Root activo
    const willBeRoot = isAssigningRoot;
    const willStayActive = newEstado !== 'inactivo';
    if (targetIsRoot && (!willBeRoot || !willStayActive)) {
      const { totalActiveRoots } = await countActiveRootUsersServer(state);
      if (totalActiveRoots <= 1) {
        return new Response(
          JSON.stringify({
            success: false,
            error:
              'No puedes degradar ni suspender el último Superusuario Root activo. Crea primero otro Superusuario Root.',
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    const willBeAdmin = willBeRoot || isAssigningAdmin;
    const roleObj = state.roles?.find((r: any) => r.id === selectedRoleId || r.code === selectedRoleId);
    const finalRoleName = willBeRoot
      ? 'Superusuario Root'
      : willBeAdmin
        ? 'Administrador'
        : roleObj?.name || getRoleDisplayName(selectedRoleId, state.roles);
    const baseDbRole = willBeAdmin ? 'admin' : 'funcionario';
    const nowIso = new Date().toISOString();

    const updateProfilePayload: Record<string, any> = {
      full_name: newName,
      role: baseDbRole,
      cargo: newSubtitulo ? `${newCargo} · ${newSubtitulo}` : newCargo,
      updated_at: nowIso,
    };

    // 3. Si el correo cambió y el operador es Administrador, sincronizar Auth + DB
    let emailChanged = false;
    const oldEmail = (previousProfile?.email || '').toLowerCase().trim();
    if (callerIsAdmin && newEmail && newEmail !== oldEmail) {
      emailChanged = true;
      updateProfilePayload.email = newEmail;

      if (supabaseAdmin?.auth?.admin) {
        try {
          await supabaseAdmin.auth.admin.updateUserById(targetUserId, { email: newEmail });
        } catch (authErr: any) {
          console.warn('[Auth Admin Email Update Warning]:', authErr?.message);
        }
      }
    }

    // 4. Si se proporcionó una nueva contraseña, actualizar vía Supabase Auth Admin
    let passwordChanged = false;
    if (newPassword) {
      if (newPassword.length < 8) {
        return new Response(
          JSON.stringify({ success: false, error: 'La nueva contraseña debe tener mínimo 8 caracteres.' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (supabaseAdmin?.auth?.admin) {
        try {
          const { error: pwdErr } = await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
            password: newPassword,
          });
          if (pwdErr) {
            return new Response(
              JSON.stringify({ success: false, error: `Error restableciendo contraseña: ${pwdErr.message}` }),
              { status: 500, headers: { 'Content-Type': 'application/json' } }
            );
          }
          passwordChanged = true;
        } catch (authErr: any) {
          console.warn('[Auth Admin Password Update Warning]:', authErr?.message);
        }
      }
    }

    // 5. Actualizar registro en tabla profiles
    const { error: updateErr } = await db
      .from('profiles')
      .update(updateProfilePayload)
      .eq('id', targetUserId);

    if (updateErr) {
      return new Response(
        JSON.stringify({ success: false, error: updateErr.message }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const nextIsActive = newEstado !== 'inactivo';
    const finalRoleId = willBeRoot ? 'root' : willBeAdmin ? 'admin' : (roleObj?.id || selectedRoleId || 'funcionario');

    // Sincronizar tabla users (is_active y rol institucional)
    try {
      await db
        .from('users')
        .update({
          name: newName,
          role_id: finalRoleId,
          role_title: finalRoleName,
          is_active: nextIsActive,
          ...(emailChanged ? { email: newEmail } : {}),
          updated_at: nowIso,
        })
        .eq('id', targetUserId);
    } catch {}

    // 6. Actualizar asignación de rol en snapshot autoritativo RBAC
    if (!state.userCustomRoles) state.userCustomRoles = {};
    state.userCustomRoles[targetUserId] = finalRoleId;
    if (oldEmail) state.userCustomRoles[oldEmail] = finalRoleId;
    if (newEmail) state.userCustomRoles[newEmail] = finalRoleId;

    // Si cambió de rol y se marcó aplicar plantilla de permisos del nuevo rol
    if (applyRolePermissions && !willBeAdmin && roleObj) {
      if (!state.userPermissionsOverride) state.userPermissionsOverride = {};
      const rawRolePerms = roleObj.permissions || DEFAULT_FUNCIONARIO_PERMISSIONS;
      const filteredPerms = filterNonEscalatedPermissions(currentRbac, rawRolePerms);
      const templatePerms = normalizePermissionsList(filteredPerms);
      state.userPermissionsOverride[targetUserId] = templatePerms;
      if (oldEmail) state.userPermissionsOverride[oldEmail] = templatePerms;
      if (newEmail) state.userPermissionsOverride[newEmail] = templatePerms;

      await ensureCatalogPermissionsInDb();
      try {
        await db.from('user_permissions').delete().eq('user_id', targetUserId);
        if (templatePerms.length > 0) {
          await db.from('user_permissions').insert(
            templatePerms.map((pId: string) => ({
              user_id: targetUserId,
              permission_id: pId,
              is_granted: true,
              granted_by: actor.id || 'usr-root',
              created_at: nowIso,
            }))
          );
        }
      } catch {}
    }

    const snapRes = await persistRbacSnapshot(state, actor, clientIp);
    if (!snapRes.ok) {
      return new Response(
        JSON.stringify({ success: false, error: snapRes.error || 'No se pudo persistir estado RBAC.' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 7. Auditoría con Human Diff
    const beforeComparable: Record<string, any> = {
      nombre: previousProfile?.full_name || '',
      correo: oldEmail,
      rol: getRoleDisplayName(prevCustomRole, state.roles),
      dependencia: previousProfile?.cargo || '',
      estado: previousUserRow?.is_active === false ? 'Inactivo / Suspendido' : 'Activo',
    };

    const afterComparable: Record<string, any> = {
      nombre: newName,
      correo: emailChanged ? newEmail : oldEmail,
      rol: finalRoleName,
      dependencia: updateProfilePayload.cargo,
      estado: nextIsActive ? 'Activo' : 'Inactivo / Suspendido',
    };

    const fieldLabels: Record<string, string> = {
      nombre: 'Nombre Completo',
      correo: 'Correo Institucional',
      rol: 'Rol Asignado',
      dependencia: 'Dependencia Oficial',
      estado: 'Estado de la Cuenta',
    };

    const { diffText: baseDiff, changedFieldsCount } = computeHumanDiff(
      beforeComparable,
      afterComparable,
      fieldLabels
    );

    const changesList = baseDiff ? [baseDiff] : [];
    if (passwordChanged) {
      changesList.push("Contraseña: 'Restablecida exitosamente'");
    }

    const fullDiffText = changesList.join(' • ');

    if (changedFieldsCount > 0 || passwordChanged) {
      await logSystemActivity({
        actor,
        action: `Edición de Funcionario (${newName})`,
        actionType: 'MODIFICACION',
        entity: 'Control de Usuarios y Roles',
        entityId: targetUserId,
        details: `Actualización de cuenta para "${newName}" (${newEmail || oldEmail}): ${fullDiffText}`,
        before: beforeComparable,
        after: afterComparable,
        severity: 'INFO',
        request,
        clientAddress,
        cookies,
      }).catch((err) => console.error('[AUDITORIA ERROR] Error registrando auditoría editar usuario:', err));
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Funcionario modificado con éxito.',
        diff: fullDiffText,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('[API Editar Usuario Error]:', err);
    return new Response(
      JSON.stringify({ success: false, error: err?.message || 'Error interno al actualizar usuario.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};
