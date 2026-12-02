// src/pages/api/peticiones/crear.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { supabase, supabaseAdmin } from '@lib/supabase';
import {
  sendPeticionAssignmentEmail,
  resolvePublicBaseUrl,
  limpiarTextoRequerimiento,
} from '@lib/email';
import { separarRespuestaMeta } from '@lib/subcarpetas';
import { logSystemActivity } from '@lib/audit';
import { generatePin6 } from '@lib/security';
import { resolveSessionActor } from '@lib/request-actor';
import { requireApiPermission } from '@lib/rbac-server';
import {
  isGoogleDriveConfigured,
  inicializarEstructuraExpedienteDrive,
} from '@lib/google-drive';

export interface SubcarpetaInput {
  nombre: string;
  descripcion?: string;
  oficina_ids: string[];
  dependencia_ids?: number[];
  dependencias?: Array<{ id: number; nombre: string; correo?: string | null }>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isNumericDepId(val: unknown): number | null {
  if (typeof val === 'number' && Number.isInteger(val) && val > 0) return val;
  const s = String(val ?? '').trim();
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  return null;
}

async function resolveSelectedOfficesFromDependencias(
  rawSubcarpetas: SubcarpetaInput[],
  rawTopOficinas: string[]
): Promise<{
  subcarpetas: SubcarpetaInput[];
  allUniqueOfficeIds: string[];
  oficinasData: any[];
  depResolvedOficinaIds: Set<string>;
}> {
  const db = (supabaseAdmin || supabase) as any;

  // Extraer todos los dependencia_id numéricos desde subcarpetas o lista raíz
  const depIdsSet = new Set<number>();
  for (const sub of rawSubcarpetas) {
    if (Array.isArray(sub.dependencia_ids)) {
      for (const did of sub.dependencia_ids) {
        const parsed = isNumericDepId(did);
        if (parsed) depIdsSet.add(parsed);
      }
    }
    if (Array.isArray(sub.dependencias)) {
      for (const d of sub.dependencias) {
        const parsed = isNumericDepId(d?.id);
        if (parsed) depIdsSet.add(parsed);
      }
    }
    for (const oid of sub.oficina_ids || []) {
      const parsed = isNumericDepId(oid);
      if (parsed) depIdsSet.add(parsed);
    }
  }
  for (const oid of rawTopOficinas || []) {
    const parsed = isNumericDepId(oid);
    if (parsed) depIdsSet.add(parsed);
  }

  const depIdToOficinaUuid = new Map<number, string>();
  const depResolvedOficinaIds = new Set<string>();
  const oficinasById = new Map<string, any>();

  if (depIdsSet.size > 0) {
    const depIdsArr = Array.from(depIdsSet);
    const { data: depsData, error: depsErr } = await db
      .from('dependencias')
      .select('id, macro_unidad, subgrupo, nombre, correo, correo_bloqueado')
      .in('id', depIdsArr);

    if (depsErr) {
      throw new Error(`Error consultando catálogo de dependencias: ${depsErr.message}`);
    }

    const { data: existingOficinas } = await db
      .from('oficinas')
      .select('id, codigo, nombre, email_institucional, titular_cargo, activo');

    const oficinasPool: any[] = Array.isArray(existingOficinas) ? existingOficinas : [];

    for (const dep of Array.isArray(depsData) ? depsData : []) {
      const targetCodigo = `DEP-${dep.id}`;
      const cleanNombre = String(dep.nombre || '').trim();
      const targetCorreo = dep.correo ? String(dep.correo).trim().toLowerCase() : null;

      let matched =
        oficinasPool.find((o) => String(o.codigo || '').toUpperCase() === targetCodigo) ||
        oficinasPool.find(
          (o) => String(o.nombre || '').trim().toLowerCase() === cleanNombre.toLowerCase()
        );

      if (matched) {
        if (targetCorreo && matched.email_institucional !== targetCorreo) {
          await db
            .from('oficinas')
            .update({ email_institucional: targetCorreo, activo: true })
            .eq('id', matched.id)
            .catch(() => {});
          matched.email_institucional = targetCorreo;
        }
        depIdToOficinaUuid.set(dep.id, matched.id);
        depResolvedOficinaIds.add(matched.id);
        oficinasById.set(matched.id, matched);
      } else {
        const insertRow = {
          codigo: targetCodigo,
          nombre: cleanNombre,
          email_institucional: targetCorreo || 'pendiente@unitropico.edu.co',
          titular_cargo: dep.subgrupo || dep.macro_unidad || null,
          activo: true,
        };
        const { data: createdOfi, error: createOfiErr } = await db
          .from('oficinas')
          .insert(insertRow)
          .select('id, codigo, nombre, email_institucional')
          .single();

        if (createOfiErr || !createdOfi) {
          throw new Error(
            `No se pudo sincronizar la dependencia "${cleanNombre}" en oficinas: ${createOfiErr?.message || 'Error desconocido'}`
          );
        }
        oficinasPool.push(createdOfi);
        depIdToOficinaUuid.set(dep.id, createdOfi.id);
        depResolvedOficinaIds.add(createdOfi.id);
        oficinasById.set(createdOfi.id, createdOfi);
      }
    }
  }

  // Normalizar oficina_ids en cada subcarpeta a UUIDs reales de public.oficinas
  const uuidToCollect = new Set<string>();
  const normalizedSubcarpetas = rawSubcarpetas.map((sub) => {
    const resolvedSet = new Set<string>();

    for (const oid of sub.oficina_ids || []) {
      const s = String(oid || '').trim();
      const depId = isNumericDepId(s);
      if (depId && depIdToOficinaUuid.has(depId)) {
        const u = depIdToOficinaUuid.get(depId)!;
        resolvedSet.add(u);
        uuidToCollect.add(u);
      } else if (UUID_REGEX.test(s)) {
        resolvedSet.add(s);
        uuidToCollect.add(s);
      }
    }

    for (const did of sub.dependencia_ids || []) {
      const depId = isNumericDepId(did);
      if (depId && depIdToOficinaUuid.has(depId)) {
        const u = depIdToOficinaUuid.get(depId)!;
        resolvedSet.add(u);
        uuidToCollect.add(u);
      }
    }

    for (const d of sub.dependencias || []) {
      const depId = isNumericDepId(d?.id);
      if (depId && depIdToOficinaUuid.has(depId)) {
        const u = depIdToOficinaUuid.get(depId)!;
        resolvedSet.add(u);
        uuidToCollect.add(u);
      }
    }

    return {
      ...sub,
      oficina_ids: Array.from(resolvedSet),
    };
  });

  // Cargar oficinas UUID heredadas si existieran
  const missingUuids = Array.from(uuidToCollect).filter((id) => !oficinasById.has(id));
  if (missingUuids.length > 0) {
    const { data: legacyOfis } = await db
      .from('oficinas')
      .select('id, codigo, nombre, email_institucional')
      .in('id', missingUuids);
    for (const o of Array.isArray(legacyOfis) ? legacyOfis : []) {
      oficinasById.set(o.id, o);
    }
  }

  return {
    subcarpetas: normalizedSubcarpetas,
    allUniqueOfficeIds: Array.from(uuidToCollect),
    oficinasData: Array.from(oficinasById.values()),
    depResolvedOficinaIds,
  };
}

export const POST: APIRoute = async ({ request, url, clientAddress, cookies }) => {
  try {
    const guard = await requireApiPermission(
      cookies,
      [
        { module: 'subir_peticion', action: 'crear' },
        { module: 'peticiones', action: 'editar' },
      ],
      'No cuenta con permisos para radicar nuevas peticiones.'
    );
    if (!guard.ok) return guard.response;

    const contentType = request.headers.get('content-type') || '';
    
    let asunto = '';
    let descripcion = '';
    let instrucciones_anexos = '';
    let solicitante_nombre = '';
    let solicitante_email = '';
    let solicitante_tipo = 'Ciudadano';
    let categoria = 'Petición General';
    let prioridad = 'Alta';
    let fecha_limite_entrega = '';
    let fecha_limite_responsable = '';
    let oficina_ids: string[] = [];
    let subcarpetas: SubcarpetaInput[] = [];
    let primaryFile: File | null = null;
    let directStoragePath: string | null = null;
    let directFileSize: number = 0;
    let directFileName: string = '';
    let directFileMime: string = 'application/pdf';

    let rawBase64File: { buffer: Buffer; name: string; mime: string } | null = null;
    let funcionario_id = '';
    let funcionario_nombre = '';
    let funcionario_email = '';
    let funcionario_rol = '';
    let numero_radicado = '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      numero_radicado = (formData.get('numero_radicado') as string) || '';
      asunto = (formData.get('asunto') as string) || '';
      descripcion = (formData.get('descripcion') as string) || '';
      instrucciones_anexos = (formData.get('instrucciones_anexos') as string) || '';
      solicitante_nombre = (formData.get('solicitante_nombre') as string) || '';
      solicitante_email = (formData.get('solicitante_email') as string) || '';
      solicitante_tipo = (formData.get('solicitante_tipo') as string) || 'Ciudadano';
      categoria = (formData.get('categoria') as string) || 'Petición General';
      prioridad = (formData.get('prioridad') as string) || 'Alta';
      fecha_limite_entrega = (formData.get('fecha_limite_entrega') as string) || '';
      fecha_limite_responsable = (formData.get('fecha_limite_responsable') as string) || '';
      
      const rawSubcarpetasJson = formData.get('subcarpetas_json') as string;
      if (rawSubcarpetasJson) {
        try { subcarpetas = JSON.parse(rawSubcarpetasJson); } catch (e) {}
      }

      const rawOficinas = formData.getAll('oficina_ids');
      if (rawOficinas.length > 0) {
        oficina_ids = rawOficinas.map(o => String(o));
      } else {
        const rawJsonOficinas = formData.get('oficinas_json') as string;
        if (rawJsonOficinas) {
          try { oficina_ids = JSON.parse(rawJsonOficinas); } catch (e) {}
        }
      }

      primaryFile = formData.get('archivo_peticion') as File | null;
      if (primaryFile && (typeof primaryFile === 'string' || !primaryFile.size || primaryFile.size === 0)) {
        primaryFile = null;
      }
      funcionario_id = (formData.get('funcionario_id') as string) || '';
      funcionario_nombre = (formData.get('funcionario_nombre') as string) || '';
      funcionario_email = (formData.get('funcionario_email') as string) || '';
      funcionario_rol = (formData.get('funcionario_rol') as string) || '';
    } else {
      const body = await request.json().catch(() => ({}));
      numero_radicado = body.numero_radicado || '';
      asunto = body.asunto;
      descripcion = body.descripcion || '';
      instrucciones_anexos = body.instrucciones_anexos || body.descripcion || '';
      solicitante_nombre = body.solicitante_nombre;
      solicitante_email = body.solicitante_email;
      solicitante_tipo = body.solicitante_tipo || 'Ciudadano';
      categoria = body.categoria || 'Petición General';
      prioridad = body.prioridad || 'Alta';
      fecha_limite_entrega = body.fecha_limite_entrega;
      fecha_limite_responsable = body.fecha_limite_responsable || '';
      oficina_ids = body.oficina_ids || [];
      if (Array.isArray(body.subcarpetas)) {
        subcarpetas = body.subcarpetas;
      }
      funcionario_id = body.funcionario_id || '';
      funcionario_nombre = body.funcionario_nombre || '';
      funcionario_email = body.funcionario_email || '';
      funcionario_rol = body.funcionario_rol || '';

      directStoragePath = body.archivo_storage_path || null;
      directFileSize = Number(body.archivo_tamano) || 0;
      if (body.archivo_nombre) directFileName = body.archivo_nombre;
      if (body.archivo_mime) directFileMime = body.archivo_mime;

      if (body.archivo_base64 && body.archivo_nombre) {
        try {
          rawBase64File = {
            buffer: Buffer.from(body.archivo_base64, 'base64'),
            name: body.archivo_nombre,
            mime: body.archivo_mime || 'application/pdf',
          };
        } catch (b64Err) {
          console.warn('Error decodificando archivo base64:', b64Err);
        }
      }
    }

    if (!asunto || !solicitante_nombre || !fecha_limite_entrega) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Campos obligatorios faltantes: asunto, solicitante_nombre o fecha_limite_entrega.',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Normalizar Subcarpetas y Oficinas Responsables (incluye catálogo public.dependencias)
    if (!subcarpetas || subcarpetas.length === 0) {
      if (Array.isArray(oficina_ids) && oficina_ids.length > 0) {
        subcarpetas = [{
          nombre: 'Subcarpeta 1',
          descripcion: instrucciones_anexos || descripcion || 'Anexos requeridos para el radicado oficial.',
          oficina_ids: oficina_ids,
        }];
      } else {
        return new Response(
          JSON.stringify({
            success: false,
            error: 'Debe configurar al menos una subcarpeta con dependencias responsables asignadas.',
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    const {
      subcarpetas: resolvedSubcarpetas,
      allUniqueOfficeIds,
      oficinasData,
      depResolvedOficinaIds,
    } = await resolveSelectedOfficesFromDependencias(subcarpetas, oficina_ids);

    subcarpetas = resolvedSubcarpetas;

    if (allUniqueOfficeIds.length === 0) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Debe asignar al menos una dependencia responsable a las subcarpetas del expediente.',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Convertir archivo principal a Buffer para storage y adjunto en correo
    let fileBuffer: Buffer | null = null;
    let fileName = '';
    let fileMime = 'application/pdf';
    if (primaryFile && typeof primaryFile !== 'string' && typeof primaryFile.arrayBuffer === 'function' && primaryFile.size > 0) {
      const arrayBuf = await primaryFile.arrayBuffer();
      fileBuffer = Buffer.from(arrayBuf);
      fileName = primaryFile.name || 'documento_radicado.pdf';
      fileMime = primaryFile.type || 'application/pdf';
    } else if (rawBase64File && rawBase64File.buffer.length > 0) {
      fileBuffer = rawBase64File.buffer;
      fileName = rawBase64File.name;
      fileMime = rawBase64File.mime;
    } else if (directFileName) {
      fileName = directFileName;
      fileMime = directFileMime;
    }

    // 1. Sanitización de radicado y validación anti-duplicados obligatoria
    const cleanRadicado = String(numero_radicado || '')
      .replace(/[\/\\:*?"<>|]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (cleanRadicado) {
      const { data: existingRad } = await (supabase
        .from('peticiones' as any)
        .select('id, numero_radicado')
        .ilike('numero_radicado', cleanRadicado)
        .maybeSingle() as any);

      if (existingRad) {
        return new Response(
          JSON.stringify({
            success: false,
            code: 'DUPLICATE_RADICADO',
            error: `Ya existe un expediente registrado con el radicado '${cleanRadicado}'. Verifique el número o agregue un sufijo diferenciador (ej. -B).`,
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }

    // 1.1 Insertar Petición en Base de Datos con su PIN de 6 dígitos oficial
    const finalInstrucciones = instrucciones_anexos || descripcion || null;
    const pinAcceso = generatePin6();
    const cleanFechaResp = /^\d{4}-\d{2}-\d{2}$/.test(String(fecha_limite_responsable || '').trim())
      ? String(fecha_limite_responsable).trim()
      : '';

    // Intentar insertar primero con la columna pin_acceso, radicado manual y fecha_limite_responsable si fueron suministrados
    const payloadWithPin: any = {
      asunto,
      descripcion: finalInstrucciones,
      instrucciones_anexos: finalInstrucciones,
      solicitante_nombre,
      solicitante_email,
      solicitante_tipo,
      categoria,
      prioridad,
      fecha_limite_entrega,
      ...(cleanFechaResp ? { fecha_limite_responsable: cleanFechaResp } : {}),
      ...(cleanRadicado ? { numero_radicado: cleanRadicado } : {}),
      pin_acceso: pinAcceso,
    };

    let peticionData: any = null;
    let peticionError: any = null;

    const firstInsert = await (supabase
      .from('peticiones' as any)
      .insert(payloadWithPin as any)
      .select()
      .single() as any);

    if (
      firstInsert.error &&
      (String(firstInsert.error.message || '').includes('pin_acceso') ||
       firstInsert.error.code === '42703' ||
       firstInsert.error.code === 'PGRST204')
    ) {
      console.warn('Aviso: Columna pin_acceso no encontrada en schema cache al insertar. Reintentando sin pin_acceso...');
      delete payloadWithPin.pin_acceso;
      const retryInsert = await (supabase
        .from('peticiones' as any)
        .insert(payloadWithPin as any)
        .select()
        .single() as any);
      peticionData = retryInsert.data;
      peticionError = retryInsert.error;
    } else {
      peticionData = firstInsert.data;
      peticionError = firstInsert.error;
    }

    if (peticionError || !peticionData) {
      console.error('Error insertando petición:', peticionError);
      return new Response(
        JSON.stringify({ success: false, error: peticionError?.message || 'Error guardando petición en base de datos.' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Si se suministró un radicado personalizado y la base de datos no lo reflejó por trigger o default, sincronizarlo
    if (cleanRadicado && peticionData.numero_radicado !== cleanRadicado) {
      try {
        await (supabase
          .from('peticiones' as any)
          .update({ numero_radicado: cleanRadicado } as any)
          .eq('id', peticionData.id) as any);
        peticionData.numero_radicado = cleanRadicado;
      } catch (radUpdateErr) {
        console.warn('Aviso sincronizando numero_radicado manual:', radUpdateErr);
      }
    }

    // Si PostgreSQL ya generó un PIN válido mediante trigger o columna, sincronizar con él; de lo contrario usar el generado
    const finalPinAcceso = (peticionData.pin_acceso && /^\d{6}$/.test(String(peticionData.pin_acceso).trim()))
      ? String(peticionData.pin_acceso).trim()
      : pinAcceso;

    peticionData.pin_acceso = finalPinAcceso;

    // Sincronizar pin_acceso y fecha_limite_responsable manual (en caso de trigger en DB)
    try {
      const postUpdate: Record<string, any> = { pin_acceso: finalPinAcceso };
      if (cleanFechaResp) {
        postUpdate.fecha_limite_responsable = cleanFechaResp;
        peticionData.fecha_limite_responsable = cleanFechaResp;
      }
      await (supabase
        .from('peticiones' as any)
        .update(postUpdate as any)
        .eq('id', peticionData.id) as any);
    } catch (pinUpdateErr) {
      // Silencioso si la columna física aún no existe en el schema cache
    }

    // 2. Subir o mover Archivo Principal al Storage y registrar en peticion_anexos (Carpeta del Radicado)
    let savedPrimaryFile = null;
    if (fileName && (directStoragePath || fileBuffer)) {
      const cleanFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
      // Versión URL-safe (slug) del radicado para la ruta interna del bucket de Supabase Storage
      const cleanRadicadoSlug = String(peticionData.numero_radicado || 'radicado')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .replace(/_+/g, '_')
        .trim();

      const storageRelativePath = `${cleanRadicadoSlug}/${cleanFileName}`;
      let finalStoragePath = storageRelativePath;
      let finalBytes = directFileSize || (fileBuffer ? fileBuffer.length : 0);

      peticionData.storage_folder_path = cleanRadicadoSlug;
      try {
        await (supabase
          .from('peticiones' as any)
          .update({ storage_folder_path: cleanRadicadoSlug } as any)
          .eq('id', peticionData.id) as any);
      } catch (pathUpdateErr) {
        // Silencioso si la columna física aún no existe en el schema cache
      }

      try {
        if (directStoragePath) {
          // El archivo ya fue subido directamente al Storage desde el navegador para evitar 413 Payload Too Large
          const { error: moveErr } = await supabase.storage
            .from('peticiones')
            .move(directStoragePath, storageRelativePath);

          if (moveErr) {
            console.warn('Aviso moviendo archivo temporal (intentando copy):', moveErr.message);
            const { error: copyErr } = await supabase.storage
              .from('peticiones')
              .copy(directStoragePath, storageRelativePath);

            if (!copyErr) {
              await supabase.storage.from('peticiones').remove([directStoragePath]).catch(() => {});
            } else {
              // Si no se puede mover ni copiar, conservar la ruta temporal donde ya quedó
              finalStoragePath = directStoragePath;
            }
          }
        } else if (fileBuffer) {
          const { error: uploadErr } = await supabase.storage
            .from('peticiones')
            .upload(storageRelativePath, bufferOrFallback(fileBuffer), {
              contentType: fileMime,
              upsert: true,
            });

          if (uploadErr) {
            console.warn('Advertencia subiendo archivo principal al storage:', uploadErr.message);
          }
          finalBytes = fileBuffer.length;
        }

        // Registrar en peticion_anexos como documento raíz inicial del radicado
        const { data: anexoPrincipal, error: anexoErr } = await (supabase
          .from('peticion_anexos' as any)
          .insert({
            peticion_id: peticionData.id,
            nombre_archivo: fileName,
            storage_path: finalStoragePath,
            tamano_bytes: finalBytes,
            mime_type: fileMime,
            subido_por_email: solicitante_email || 'radicacion@unitropico.edu.co',
            es_anexo_oficina: false,
          } as any)
          .select()
          .single() as any);

        if (anexoErr) {
          console.warn('Advertencia registrando anexo principal:', anexoErr.message);
        }

        savedPrimaryFile = anexoPrincipal || {
          nombre_archivo: fileName,
          storage_path: finalStoragePath,
          tamano_bytes: finalBytes,
        };
      } catch (uploadException: any) {
        console.error('Excepción al procesar archivo principal:', uploadException.message);
      }
    }

    // 3. Crear Subcarpetas en public.peticion_subcarpetas
    const createdSubcarpetasMap: Record<number, string> = {}; // índice -> subcarpeta.id
    const createdSubcarpetasInfo: Array<{ id: string; nombre: string; descripcion?: string | null }> = [];

    for (let i = 0; i < subcarpetas.length; i++) {
      const sub = subcarpetas[i]!;
      const cleanSubName = (sub.nombre || `Subcarpeta ${i + 1}`).trim();
      const cleanSubDesc = (sub.descripcion || '').trim();

      try {
        const { data: subData, error: subErr } = await (supabase
          .from('peticion_subcarpetas' as any)
          .insert({
            peticion_id: peticionData.id,
            nombre: cleanSubName,
            descripcion: cleanSubDesc || null,
          } as any)
          .select()
          .single() as any);

        if (!subErr && subData?.id) {
          createdSubcarpetasMap[i] = subData.id;
          createdSubcarpetasInfo.push({ id: subData.id, nombre: cleanSubName, descripcion: cleanSubDesc });
        }
      } catch (subException: any) {
        console.warn('Aviso insertando peticion_subcarpetas (tabla posiblemente no migrada aún):', subException.message);
      }

      if (!createdSubcarpetasMap[i]) {
        const fallbackId = `sub-local-${i + 1}`;
        createdSubcarpetasMap[i] = fallbackId;
        createdSubcarpetasInfo.push({ id: fallbackId, nombre: cleanSubName, descripcion: cleanSubDesc });
      }
    }

    // 4. Verificación de oficinas resueltas desde catálogo oficial / dependencias
    if (!oficinasData || oficinasData.length === 0) {
      return new Response(
        JSON.stringify({ success: false, error: 'No se encontraron las dependencias seleccionadas en el catálogo oficial.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 5. Crear asignaciones en peticion_responsables vinculando la subcarpeta
    // 5.1 Detectar si la columna subcarpeta_id existe en el schema cache de peticion_responsables
    let hasSubcarpetaCol = true;
    try {
      const probeRes = await (supabase
        .from('peticion_responsables' as any)
        .select('id, subcarpeta_id')
        .limit(1) as any);
      if (
        probeRes.error &&
        (String(probeRes.error.message || '').includes('subcarpeta_id') ||
         probeRes.error.code === '42703' ||
         probeRes.error.code === 'PGRST204')
      ) {
        hasSubcarpetaCol = false;
      }
    } catch {
      hasSubcarpetaCol = false;
    }

    const asignacionesToInsert: any[] = [];
    for (let i = 0; i < subcarpetas.length; i++) {
      const sub = subcarpetas[i]!;
      const subId = createdSubcarpetasMap[i];
      const validSubUuid = (hasSubcarpetaCol && subId && !subId.startsWith('sub-local-')) ? subId : null;

      for (const ofiId of sub.oficina_ids || []) {
        const item: any = {
          peticion_id: peticionData.id,
          oficina_id: ofiId,
          estado_entrega: 'Pendiente',
          observaciones_entrega: `PIN:${finalPinAcceso} | [${sub.nombre}]`,
        };
        if (hasSubcarpetaCol && validSubUuid) {
          item.subcarpeta_id = validSubUuid;
        }
        asignacionesToInsert.push(item);
      }
    }

    let responsablesData: any = null;
    let respError: any = null;

    // Helper con reintentos inteligentes contra errores de schema cache (subcarpeta_id)
    const tryInsertSafe = async (list: any[]) => {
      let res = await (supabase
        .from('peticion_responsables' as any)
        .insert(list as any)
        .select('id, oficina_id, codigo_acceso, fecha_expiracion_codigo, storage_subfolder_path, estado_entrega') as any);

      if (
        res.error &&
        (String(res.error.message || '').includes('subcarpeta_id') ||
         String(res.error.message || '').includes('schema cache') ||
         res.error.code === '42703' ||
         res.error.code === 'PGRST204')
      ) {
        hasSubcarpetaCol = false;
        console.warn('Aviso: Columna subcarpeta_id no encontrada en schema cache. Reintentando inserción sin subcarpeta_id...');
        const withoutSub = list.map((item) => {
          const c = { ...item };
          delete c.subcarpeta_id;
          return c;
        });
        res = await (supabase
          .from('peticion_responsables' as any)
          .insert(withoutSub as any)
          .select('id, oficina_id, codigo_acceso, fecha_expiracion_codigo, storage_subfolder_path, estado_entrega') as any);
      }
      return res;
    };

    // Intento 1: Inserción directa (asignaciones individuales por subcarpeta)
    let insertAttempt = await tryInsertSafe(asignacionesToInsert);

    // Si falla por restricción única (unique_peticion_oficina o código 23505 duplicate key):
    if (
      insertAttempt.error &&
      (insertAttempt.error.code === '23505' ||
       String(insertAttempt.error.message || '').includes('unique_peticion_oficina') ||
       String(insertAttempt.error.message || '').includes('duplicate key') ||
       String(insertAttempt.error.message || '').includes('peticion_responsables_peticion_id_oficina_id_key'))
    ) {
      console.warn('Restricción única unique_peticion_oficina detectada en PostgreSQL. Consolidando dependencias asignadas a múltiples subcarpetas...');
      const uniqueOfficeMap: Record<string, any> = {};

      for (const ofiId of allUniqueOfficeIds) {
        const matchingSubs = subcarpetas.filter((s) => s.oficina_ids?.includes(ofiId));
        const subNotes = matchingSubs
          .map((s) => `[${s.nombre}]`)
          .join(' | ');

        let singleSubUuid: string | null = null;
        if (hasSubcarpetaCol && matchingSubs.length === 1) {
          const subIdx = subcarpetas.indexOf(matchingSubs[0]!);
          const sId = createdSubcarpetasMap[subIdx];
          if (sId && !sId.startsWith('sub-local-')) singleSubUuid = sId;
        }

        const consolidatedItem: any = {
          peticion_id: peticionData.id,
          oficina_id: ofiId,
          estado_entrega: 'Pendiente',
          observaciones_entrega: `PIN:${finalPinAcceso} | ${subNotes}`,
        };
        if (hasSubcarpetaCol && singleSubUuid) {
          consolidatedItem.subcarpeta_id = singleSubUuid;
        }

        uniqueOfficeMap[ofiId] = consolidatedItem;
      }

      insertAttempt = await tryInsertSafe(Object.values(uniqueOfficeMap));
    }

    responsablesData = insertAttempt.data;
    respError = insertAttempt.error;

    if (respError || !responsablesData) {
      console.error('Error asignando responsables:', respError);
      return new Response(
        JSON.stringify({ success: false, error: respError?.message || 'Error asignando oficinas responsables a las subcarpetas.' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Respetar fecha_limite_responsable manual en expiración de accesos externos
    if (cleanFechaResp) {
      try {
        await (supabase
          .from('peticion_responsables' as any)
          .update({ fecha_expiracion_codigo: `${cleanFechaResp}T23:59:59-05:00` } as any)
          .eq('peticion_id', peticionData.id) as any);
      } catch {}
    }

    // 6. Política de cero adjuntos físicos por correo: el memorial original se consulta y descarga en el portal

    // 7. Enviar Notificación SMTP Inteligente y Consolidada por Dependencia
    // Si una oficina está asignada a 2 o más subcarpetas, recibe UN SOLO CORREO con el desglose de todas sus subcarpetas
    const baseUrl = resolvePublicBaseUrl(request, url);
    const { textoLimpio: rawInstCrear } = separarRespuestaMeta(peticionData.instrucciones_anexos || peticionData.descripcion || '');
    const cleanFallbackInst = limpiarTextoRequerimiento(rawInstCrear);
    const emailNotifications = [];

    for (const oficina of oficinasData) {
      const isTestOffice = oficina.codigo?.toUpperCase().includes('PRUEBA') || oficina.nombre?.toLowerCase().includes('prueba');
      const isCatalogDep = depResolvedOficinaIds.has(oficina.id) || String(oficina.codigo || '').startsWith('DEP-');
      const rawEmail = String(oficina.email_institucional || '').trim();
      const hasValidRealEmail = Boolean(
        rawEmail &&
        rawEmail !== 'pendiente@unitropico.edu.co' &&
        rawEmail !== 'sin-correo@unitropico.edu.co' &&
        (isTestOffice || isCatalogDep)
      );
      const targetEmail = hasValidRealEmail ? rawEmail : null;

      if (targetEmail) {
        // Encontrar asignación representativa para el código de acceso
        const repAssignment = responsablesData.find((r: any) => r.oficina_id === oficina.id);
        const accessCode = repAssignment?.codigo_acceso || 'UPQ';

        // Obtener la lista de subcarpetas asignadas a esta oficina específica
        const assignedSubcarpetas = subcarpetas
          .filter((s) => s.oficina_ids.includes(oficina.id))
          .map((s) => ({
            nombre: s.nombre,
            descripcion: limpiarTextoRequerimiento(s.descripcion || 'Entrega de anexos oficiales para esta subcarpeta.'),
          }));

        const portalUrl = `${baseUrl}/portal-responsable?radicado=${encodeURIComponent(peticionData.numero_radicado)}&codigo=${encodeURIComponent(accessCode)}&email=${encodeURIComponent(targetEmail)}&pin=${encodeURIComponent(finalPinAcceso)}`;

        const emailPromise = sendPeticionAssignmentEmail({
          toEmail: targetEmail,
          oficinaNombre: oficina.nombre,
          numeroRadicado: peticionData.numero_radicado,
          asunto: peticionData.asunto,
          categoria: peticionData.categoria,
          prioridad: peticionData.prioridad,
          fechaRadicacion: peticionData.fecha_radicacion || peticionData.created_at || null,
          subcarpetas: assignedSubcarpetas,
          instruccionesAnexos: cleanFallbackInst,
          fechaLimiteEntrega: peticionData.fecha_limite_entrega,
          fechaLimiteResponsable: peticionData.fecha_limite_responsable,
          codigoAcceso: accessCode,
          pinAcceso: finalPinAcceso,
          portalUrl,
        }).catch((err: any) => {
          console.warn(`[EMAIL ERROR NO FATAL] Fallo correo a ${targetEmail}:`, err.message);
          return { success: false, error: err.message };
        });

        emailNotifications.push(emailPromise);
      }
    }

    await Promise.allSettled(emailNotifications);
    console.log(`[PETICIÓN CREADA] Radicado: ${peticionData.numero_radicado} - Subcarpetas: ${(subcarpetas || []).length} - Dependencias únicas: ${(oficinasData || []).length} - Notificaciones a oficinas: ${emailNotifications.length}`);

    // Registrar en auditoría con el funcionario autenticado (nunca asignar admin fijo por defecto)
    const fallbackName = funcionario_nombre && !/an[oó]nimo/i.test(funcionario_nombre)
      ? funcionario_nombre.trim()
      : '';
    const fallbackId = funcionario_id || '';
    const fallbackRole = funcionario_rol || 'Funcionario';

    const actor = await resolveSessionActor(cookies, {
      id: fallbackId,
      name: fallbackName,
      role: fallbackRole,
    });

    const solicitanteLabel = solicitante_nombre && solicitante_nombre.trim()
      ? solicitante_nombre.trim()
      : 'Confidencial / Reserva';

    await logSystemActivity({
      actor,
      action: `Radicación de expediente ${peticionData.numero_radicado}`,
      actionType: 'SUBIDA_ARCHIVO',
      entity: 'Peticiones Radicadas',
      entityId: peticionData.numero_radicado,
      details: `Radicó el expediente ${peticionData.numero_radicado} en el sistema (Solicitante registrado: ${solicitanteLabel}).`,
      severity: 'INFO',
      request,
      clientAddress,
      cookies,
    }).catch((auditErr) => console.error('[AUDITORIA ERROR] Error registrando auditoría de radicación:', auditErr));

    // Sincronización automática inicial en Google Drive (no bloqueante)
    let driveUrl: string | null = null;
    let driveSynced = false;
    let driveFolderId: string | null = null;
    if (isGoogleDriveConfigured()) {
      try {
        const driveRes = await inicializarEstructuraExpedienteDrive(peticionData.id);
        driveSynced = Boolean(driveRes.synced);
        driveUrl = driveRes.webViewLink || null;
        driveFolderId = driveRes.folderId || null;
        if (driveRes.folderId) {
          const client = (supabaseAdmin || supabase) as any;
          const finalFolderUrl = driveUrl || `https://drive.google.com/drive/folders/${driveRes.folderId}`;
          await client
            .from('peticiones')
            .update({
              drive_folder_id: driveRes.folderId,
              drive_folder_url: finalFolderUrl,
              respuesta_drive_url: driveUrl,
            })
            .eq('id', peticionData.id)
            .then(() => {})
            .catch((e: any) => console.warn('[CREAR PETICION] Aviso actualizando columnas drive en DB:', e?.message));
        }
      } catch (driveErr: any) {
        console.warn('[CREAR PETICIÓN] Aviso sincronizando carpeta inicial en Drive (no fatal):', driveErr?.message);
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        driveSynced,
        driveUrl,
        peticion: {
          id: peticionData.id,
          numero_radicado: peticionData.numero_radicado,
          asunto: peticionData.asunto,
          instrucciones_anexos: peticionData.instrucciones_anexos,
          fecha_limite_entrega: peticionData.fecha_limite_entrega,
          fecha_limite_responsable: peticionData.fecha_limite_responsable,
          storage_folder_path: peticionData.storage_folder_path,
          respuesta_drive_url: driveUrl,
          drive_folder_id: driveFolderId,
          drive_folder_url: driveUrl || (driveFolderId ? `https://drive.google.com/drive/folders/${driveFolderId}` : null),
          pin_acceso: finalPinAcceso,
          archivo_principal: savedPrimaryFile,
        },
        subcarpetas: createdSubcarpetasInfo,
        responsables: responsablesData.map((r: any) => {
          const ofi = oficinasData.find((o: any) => o.id === r.oficina_id);
          const isTestOffice = ofi?.codigo?.toUpperCase().includes('PRUEBA') || ofi?.nombre?.toLowerCase().includes('prueba');
          const isCatalogDep = depResolvedOficinaIds.has(r.oficina_id) || String(ofi?.codigo || '').startsWith('DEP-');
          const rawEmail = String(ofi?.email_institucional || '').trim();
          const notified = Boolean(
            rawEmail &&
            rawEmail !== 'pendiente@unitropico.edu.co' &&
            rawEmail !== 'sin-correo@unitropico.edu.co' &&
            (isTestOffice || isCatalogDep)
          );
          return {
            id: r.id,
            oficina_nombre: ofi?.nombre,
            subcarpeta_id: r.subcarpeta_id,
            notified,
            codigo_acceso: r.codigo_acceso,
            storage_subfolder_path: r.storage_subfolder_path,
          };
        }),
      }),
      { status: 201, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('Error procesando creación de petición:', err);
    return new Response(
      JSON.stringify({ success: false, error: err.message || 'Error interno del servidor al procesar radicación.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};

function bufferOrFallback(buf: Buffer) {
  return buf;
}
