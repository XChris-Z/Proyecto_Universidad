// src/pages/api/juridico/documentos/editar.ts
export const prerender = false;

import type { APIRoute } from 'astro';
import { Buffer } from 'node:buffer';
import { supabase, supabaseAdmin } from '@lib/supabase';
import { logSystemActivity } from '@lib/audit';
import { extractClientIp, resolveSessionActor } from '@lib/request-actor';
import { requireApiPermission } from '@lib/rbac-server';
import { extractText } from 'unpdf';
// @ts-ignore
import mammoth from 'mammoth';

function parseStorageTarget(archivoUrl?: string | null): { bucket: string; path: string } | null {
  if (!archivoUrl) return null;
  const match = String(archivoUrl).match(/\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/);
  if (!match || !match[1] || !match[2]) return null;
  return {
    bucket: decodeURIComponent(match[1]),
    path: decodeURIComponent(match[2].split('?')[0] || ''),
  };
}

export const POST: APIRoute = async ({ request, cookies, clientAddress }) => {
  try {
    const guard = await requireApiPermission(
      cookies,
      [
        { module: 'asuntos_juridicos', action: 'editar' },
        { module: 'asuntos_juridicos', action: 'subir_documentos' },
      ],
      'No cuenta con permisos para editar o adjuntar documentos en Asuntos Jurídicos.'
    );
    if (!guard.ok) return guard.response;

    const dbClient = (supabaseAdmin || supabase) as any;
    const actor = await resolveSessionActor(cookies, null);
    const clientIp = extractClientIp(request, clientAddress);
    const contentType = request.headers.get('content-type') || '';

    let id = '';
    let titulo: string | undefined;
    let tema: string | null | undefined;
    let anio: number | undefined;
    let palabrasClave: string | null | undefined;
    let descripcion: string | null | undefined;
    let removePdf = false;
    let fileEntry: File | null = null;

    if (contentType.includes('multipart/form-data')) {
      const fd = await request.formData();
      id = String(fd.get('id') || '').trim();
      if (fd.has('titulo')) titulo = String(fd.get('titulo') || '').trim();
      if (fd.has('tema')) tema = String(fd.get('tema') || '').trim() || null;
      if (fd.has('anio')) {
        const parsed = parseInt(String(fd.get('anio') || ''), 10);
        if (!Number.isNaN(parsed)) anio = parsed;
      }
      if (fd.has('palabras_clave')) palabrasClave = String(fd.get('palabras_clave') || '').trim() || null;
      if (fd.has('descripcion')) descripcion = String(fd.get('descripcion') || '').trim() || null;

      const rm = String(fd.get('remove_pdf') || fd.get('remove_archivo') || '').toLowerCase();
      removePdf = rm === 'true' || rm === '1';

      const rawFile = fd.get('file') || fd.get('archivo');
      if (rawFile instanceof File && rawFile.size > 0) {
        fileEntry = rawFile;
      }
    } else {
      const body = await request.json().catch(() => ({}));
      id = String(body?.id || '').trim();
      if (body?.titulo !== undefined) titulo = String(body.titulo || '').trim();
      if (body?.tema !== undefined) tema = body.tema ? String(body.tema).trim() : null;
      if (body?.anio !== undefined) {
        const parsed = parseInt(String(body.anio), 10);
        if (!Number.isNaN(parsed)) anio = parsed;
      }
      if (body?.palabras_clave !== undefined) {
        palabrasClave = body.palabras_clave ? String(body.palabras_clave).trim() : null;
      }
      if (body?.descripcion !== undefined) {
        descripcion = body.descripcion ? String(body.descripcion).trim() : null;
      }
      removePdf = body?.remove_pdf === true || body?.remove_archivo === true;
    }

    if (!id) {
      return new Response(JSON.stringify({ error: 'El identificador del documento es obligatorio.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { data: prevDoc, error: prevErr } = await dbClient
      .from('juridico_documentos')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (prevErr || !prevDoc) {
      return new Response(JSON.stringify({ error: 'Documento jurídico no encontrado.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const updatePayload: Record<string, any> = {};
    if (titulo !== undefined && titulo) updatePayload.titulo = titulo;
    if (tema !== undefined) updatePayload.tema = tema;
    if (anio !== undefined) updatePayload.anio = anio;
    if (palabrasClave !== undefined) updatePayload.palabras_clave = palabrasClave;
    if (descripcion !== undefined) updatePayload.descripcion = descripcion;

    if (fileEntry) {
      const fileName = fileEntry.name || 'documento.pdf';
      const cleanFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const mimeType = fileEntry.type || 'application/octet-stream';
      const lowerName = fileName.toLowerCase();

      const rawBuffer = await fileEntry.arrayBuffer();
      const storageBytes = Buffer.from(rawBuffer.slice(0));
      const extractBytes = new Uint8Array(rawBuffer.slice(0));
      const extractNodeBuffer = Buffer.from(extractBytes);

      const catKey = prevDoc.categoria_raiz || 'conceptos_internos';
      const storagePath = `${catKey}/${Date.now()}_${cleanFileName}`;
      let targetBucket = 'juridico';
      let targetPath = storagePath;

      let { error: uploadError } = await dbClient.storage
        .from(targetBucket)
        .upload(targetPath, storageBytes, { contentType: mimeType, upsert: true });

      if (uploadError) {
        targetBucket = 'peticiones';
        targetPath = `juridico/${storagePath}`;
        const fallbackRes = await dbClient.storage
          .from(targetBucket)
          .upload(targetPath, storageBytes, { contentType: mimeType, upsert: true });
        uploadError = fallbackRes.error;
      }

      if (uploadError) {
        return new Response(JSON.stringify({ error: `Error subiendo archivo: ${uploadError.message}` }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (prevDoc.archivo_url) {
        const oldTarget = parseStorageTarget(prevDoc.archivo_url);
        if (oldTarget) {
          await dbClient.storage.from(oldTarget.bucket).remove([oldTarget.path]).catch(() => {});
        }
      }

      const { data: publicData } = dbClient.storage.from(targetBucket).getPublicUrl(targetPath);
      const archivoUrl = publicData?.publicUrl || '';

      let extractedText = '';
      try {
        if (lowerName.endsWith('.pdf') || mimeType.includes('pdf')) {
          const pdfResult = await extractText(extractBytes).catch(() => null);
          if (pdfResult) {
            extractedText = Array.isArray(pdfResult.text)
              ? pdfResult.text.join(' ')
              : String(pdfResult.text || '');
          }
        } else if (lowerName.endsWith('.docx') || mimeType.includes('wordprocessingml')) {
          const docxResult = await mammoth.extractRawText({ buffer: extractNodeBuffer }).catch(() => null);
          if (docxResult?.value) extractedText = String(docxResult.value || '');
        } else if (lowerName.endsWith('.txt') || lowerName.endsWith('.csv') || mimeType.includes('text')) {
          extractedText = extractNodeBuffer.toString('utf-8');
        }
      } catch {
        // Extracción no bloqueante
      }

      updatePayload.archivo_url = archivoUrl;
      updatePayload.archivo_nombre = fileName;
      updatePayload.archivo_tamano = fileEntry.size;
      updatePayload.contenido_extraido = extractedText.replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim().slice(0, 150000);
    } else if (removePdf) {
      if (prevDoc.archivo_url) {
        const oldTarget = parseStorageTarget(prevDoc.archivo_url);
        if (oldTarget) {
          await dbClient.storage.from(oldTarget.bucket).remove([oldTarget.path]).catch(() => {});
        }
      }
      // En juridico_documentos archivo_url y archivo_nombre son NOT NULL en BD
      updatePayload.archivo_url = '';
      updatePayload.archivo_nombre = '';
      updatePayload.archivo_tamano = 0;
      updatePayload.contenido_extraido = '';
    }

    if (Object.keys(updatePayload).length === 0) {
      return new Response(JSON.stringify({ success: true, documento: prevDoc }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { data: updatedDoc, error: updErr } = await dbClient
      .from('juridico_documentos')
      .update(updatePayload)
      .eq('id', id)
      .select('*')
      .single();

    if (updErr) {
      return new Response(JSON.stringify({ error: updErr.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    await logSystemActivity({
      actor,
      ip: clientIp,
      action: removePdf && !fileEntry
        ? `Eliminación de Soporte PDF · Asuntos Jurídicos — ${prevDoc.titulo || id}`
        : `Actualización de Documento · Asuntos Jurídicos — ${updatedDoc?.titulo || prevDoc.titulo || id}`,
      actionType: removePdf && !fileEntry ? 'ELIMINACION' : fileEntry ? 'SUBIDA_ARCHIVO' : 'MODIFICACION',
      entity: 'Asuntos Jurídicos',
      entityId: id,
      before: { titulo: prevDoc.titulo, archivo_nombre: prevDoc.archivo_nombre || null },
      after: { titulo: updatedDoc?.titulo, archivo_nombre: updatedDoc?.archivo_nombre || null },
      details: removePdf && !fileEntry
        ? `Se eliminó el archivo soporte "${prevDoc.archivo_nombre || 'PDF'}" del registro jurídico "${prevDoc.titulo}".`
        : `Se actualizó el registro jurídico "${updatedDoc?.titulo || prevDoc.titulo}"${fileEntry ? ` con archivo "${fileEntry.name}"` : ''}.`,
      severity: removePdf && !fileEntry ? 'WARN' : 'INFO',
      request,
      clientAddress,
      cookies,
    }).catch(() => {});

    return new Response(JSON.stringify({ success: true, documento: updatedDoc }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    console.error('[JURIDICO EDITAR DOC] Error:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Error actualizando documento jurídico.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

export const PATCH = POST;
