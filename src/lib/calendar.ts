// src/lib/calendar.ts
// Servicio de integración en tiempo real con Google Calendar API y Supabase (fuente exclusiva de Peticiones Radicadas)

import { supabase } from '@lib/supabase';
import {
  isPeticionRespondida,
  isAuditLogOfficialResponse,
  separarRespuestaMeta,
} from '@lib/subcarpetas';
import type { CalendarioEvent, CalendarioEventType, EventUrgency } from '@lib/types';

export type AgendaCategoria = 'completado' | 'critico' | 'proximo' | 'seguro';

export function getTodayBogotaYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/**
 * Obtiene el token de acceso de Google OAuth desde sessionStorage o perfil en Supabase
 */
export async function getGoogleAccessToken(userId?: string): Promise<string | null> {
  if (typeof window === 'undefined') return null;

  let token = sessionStorage.getItem('google_provider_token');
  if (token) return token;

  try {
    const rawUser = localStorage.getItem('sgd_current_user');
    let uid = userId;
    if (!uid && rawUser) {
      try {
        uid = JSON.parse(rawUser).id;
      } catch {}
    }
    uid = uid || 'usr-root';

    const { data: profile } = await supabase
      .from('profiles')
      .select('google_access_token, google_calendar_connected')
      .eq('id', uid)
      .maybeSingle();

    if (profile?.google_calendar_connected && profile.google_access_token) {
      sessionStorage.setItem('google_provider_token', profile.google_access_token);
      return profile.google_access_token;
    }
  } catch (err) {
    console.warn('No se pudo obtener token de Google del perfil:', err);
  }

  return null;
}

/**
 * Normaliza una fecha o timestamp a formato YYYY-MM-DD
 */
export function normalizeCalendarDate(raw?: string | null): string {
  if (!raw) return '';
  const match = String(raw).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] ?? '';
}

/**
 * Calcula los días calendario respecto a hoy (zona horaria America/Bogota)
 */
export function calculateEventUrgency(
  targetDateStr: string,
  hoyYmd?: string
): { diasRestantes: number; urgencia: EventUrgency } {
  const cleanDate = normalizeCalendarDate(targetDateStr);
  if (!cleanDate) {
    return { diasRestantes: 999, urgencia: 'safe' };
  }

  const baseYmd = normalizeCalendarDate(hoyYmd) || getTodayBogotaYmd();
  const targetMs = Date.parse(`${cleanDate}T00:00:00Z`);
  const baseMs = Date.parse(`${baseYmd}T00:00:00Z`);
  const diffDays = Math.round((targetMs - baseMs) / 86_400_000);

  const urgencia: EventUrgency =
    diffDays <= 0 ? 'danger' : diffDays <= 5 ? 'warning' : 'safe';

  return { diasRestantes: diffDays, urgencia };
}

/**
 * FUNCIÓN ÚNICA Y AUTORITATIVA DE CLASIFICACIÓN DE ESTADO EN AGENDA
 * Fuente única de verdad para KPIs superiores, Calendario y Panel Derecho.
 */
export function clasificarEstadoAgenda(
  item: {
    completada?: boolean;
    estado?: string | null;
    urgencia?: EventUrgency;
    diasRestantes?: number;
    fecha?: string;
  },
  hoyYmd?: string
): AgendaCategoria {
  const st = String(item?.estado || '').toLowerCase().trim();
  if (
    item?.completada === true ||
    item?.urgencia === 'completed' ||
    st === 'respondida' ||
    st === 'respondido' ||
    st === 'completada' ||
    st === 'completado' ||
    st === 'cerrada' ||
    st === 'cerrado' ||
    st === 'resuelta' ||
    st === 'finalizada'
  ) {
    return 'completado';
  }

  const dias =
    typeof item?.diasRestantes === 'number' && Number.isFinite(item.diasRestantes)
      ? item.diasRestantes
      : calculateEventUrgency(item?.fecha || '', hoyYmd).diasRestantes;

  if (dias <= 0) return 'critico';
  if (dias <= 5) return 'proximo';
  return 'seguro';
}

export function categoriaToUrgency(cat: AgendaCategoria): EventUrgency {
  if (cat === 'completado') return 'completed';
  if (cat === 'critico') return 'danger';
  if (cat === 'proximo') return 'warning';
  return 'safe';
}

/**
 * Clasifica la categoría institucional de un evento manual de Google Calendar
 */
export function categorizeEvent(title: string = '', desc: string = ''): CalendarioEventType {
  const text = `${title} ${desc}`.toLowerCase();

  if (text.includes('peticion') || text.includes('pqrs') || text.includes('radicado') || text.includes('tutela')) {
    return 'peticion';
  }
  if (text.includes('consejo') || text.includes('csu') || text.includes('colegiado') || text.includes('acta') || text.includes('academico')) {
    return 'colegiado';
  }
  if (text.includes('reporte') || text.includes('men') || text.includes('saces') || text.includes('snies') || text.includes('spadies') || text.includes('contraloria') || text.includes('control')) {
    return 'reporte';
  }
  if (text.includes('financier') || text.includes('pago') || text.includes('presupuest') || text.includes('dian') || text.includes('contab')) {
    return 'financiero';
  }
  return 'academica';
}

/**
 * Consulta compromisos creados en Google Calendar (si está vinculado)
 */
export async function fetchGoogleCalendarEvents(
  timeMin?: string,
  timeMax?: string
): Promise<{ events: CalendarioEvent[]; connected: boolean; error?: string }> {
  const token = await getGoogleAccessToken();

  if (!token) {
    return { events: [], connected: false };
  }

  try {
    const params = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '250',
    });

    if (timeMin) params.append('timeMin', timeMin);
    if (timeMax) params.append('timeMax', timeMax);

    const response = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      }
    );

    if (response.status === 401 || response.status === 403) {
      sessionStorage.removeItem('google_provider_token');
      return { events: [], connected: false, error: 'Token de Google expirado o sin alcance de calendario' };
    }

    if (!response.ok) {
      return { events: [], connected: true, error: `Error Google Calendar (${response.status})` };
    }

    const data = await response.json();
    const items = data.items || [];
    const hoyYmd = getTodayBogotaYmd();

    const mappedEvents: CalendarioEvent[] = items.map((item: any) => {
      const dateStr = item.start?.dateTime
        ? item.start.dateTime.slice(0, 10)
        : item.start?.date || '';

      const { diasRestantes } = calculateEventUrgency(dateStr, hoyYmd);
      const categoria = clasificarEstadoAgenda({ fecha: dateStr, diasRestantes, completada: false }, hoyYmd);
      const urgencia = categoriaToUrgency(categoria);
      const tipo = categorizeEvent(item.summary, item.description);

      const hora = item.start?.dateTime
        ? new Date(item.start.dateTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : 'Todo el día';

      return {
        id: `gcal-${item.id}`,
        titulo: item.summary || 'Compromiso sin título',
        tipo,
        fecha: dateStr,
        destino: item.location || 'Google Calendar Institucional',
        responsable: item.organizer?.displayName || item.organizer?.email || 'Institucional',
        urgencia,
        diasRestantes,
        completada: false,
        descripcion: item.description || '',
        link: item.htmlLink,
        hora,
      };
    });

    return { events: mappedEvents, connected: true };
  } catch (err: any) {
    console.error('Error consultando Google Calendar API:', err);
    return { events: [], connected: false, error: err.message };
  }
}

/**
 * Consulta EXCLUSIVAMENTE fechas límites de Peticiones Radicadas (`public.peticiones`).
 * Sin auto-importación de otros módulos (colegiados_normas, convenios, miembros_consejo, etc.).
 */
export async function fetchSupabaseDeadlines(): Promise<CalendarioEvent[]> {
  const events: CalendarioEvent[] = [];
  const hoyYmd = getTodayBogotaYmd();

  try {
    const [petRes, anexosRes, auditRes, respRes] = await Promise.all([
      (supabase
        .from('peticiones' as any)
        .select('*')
        .order('fecha_limite_entrega', { ascending: true }) as any),
      (supabase
        .from('peticion_anexos' as any)
        .select('id, peticion_id, nombre_archivo, es_anexo_oficina') as any),
      (supabase
        .from('audit_logs' as any)
        .select('action, action_type, entity_id, details')
        .limit(450) as any),
      (supabase
        .from('peticion_responsables' as any)
        .select('peticion_id') as any),
    ]);

    const peticiones = petRes?.data || [];
    const petError = petRes?.error;
    const anexosByPet = new Map<string, any[]>();
    ((anexosRes?.data || []) as any[]).forEach((ax) => {
      if (!ax?.peticion_id) return;
      const list = anexosByPet.get(ax.peticion_id) || [];
      list.push(ax);
      anexosByPet.set(ax.peticion_id, list);
    });

    const respCountByPet = new Map<string, number>();
    ((respRes?.data || []) as any[]).forEach((rp) => {
      if (!rp?.peticion_id) return;
      respCountByPet.set(rp.peticion_id, (respCountByPet.get(rp.peticion_id) || 0) + 1);
    });

    const auditRespLogs = ((auditRes?.data || []) as any[]).filter((l) => {
      const t = String(l?.action_type || '').toUpperCase();
      return t === 'RESPUESTA' || t === 'GESTION' || String(l?.action || '').includes('EXPEDIENTE_COMPLETO');
    });

    if (Array.isArray(peticiones) && peticiones.length > 0) {
      peticiones.forEach((pet: any) => {
        const auditMatch = auditRespLogs.some((log: any) =>
          isAuditLogOfficialResponse(log, pet)
        );
        const petAnexos = anexosByPet.get(pet.id) || [];
        const completada = isPeticionRespondida({
          ...pet,
          peticion_anexos: petAnexos,
          tiene_respuesta_audit: auditMatch,
        });

        const { respuestaMeta } = separarRespuestaMeta(pet.instrucciones_anexos || '');
        const prorrogasList = Array.isArray((respuestaMeta as any)?.prorrogas)
          ? (respuestaMeta as any).prorrogas
          : [];
        const ultimaProrroga = prorrogasList.length > 0 ? prorrogasList[prorrogasList.length - 1] : null;

        const entregaFecha =
          normalizeCalendarDate(pet.fecha_limite_entrega) ||
          normalizeCalendarDate(ultimaProrroga?.nueva_fecha_entrega) ||
          normalizeCalendarDate(pet.created_at);
        const radicadoUrl = pet.numero_radicado
          ? `/archivos?radicado=${encodeURIComponent(pet.numero_radicado)}`
          : '/archivos';
        const depCount = respCountByPet.get(pet.id) || 0;
        const destinoTxt = depCount > 0 ? `${depCount} dependencia(s) asignadas` : 'Expediente Institucional';

        if (entregaFecha) {
          const { diasRestantes } = calculateEventUrgency(entregaFecha, hoyYmd);
          const categoria = clasificarEstadoAgenda(
            { completada, estado: pet.estado, diasRestantes, fecha: entregaFecha },
            hoyYmd
          );
          const urgencia = categoriaToUrgency(categoria);
          const isDone = categoria === 'completado';

          // En Agenda únicamente permanecen visibles peticiones activas (incluyendo vencidas); las completadas desaparecen
          if (!isDone) {
            events.push({
              id: `pet-${pet.id}`,
              titulo: `Vence Radicado ${pet.numero_radicado}: ${pet.asunto}`,
              tipo: 'peticion',
              fecha: entregaFecha,
              destino: destinoTxt,
              responsable: pet.solicitante_nombre || 'SGD Unitrópico',
              urgencia,
              diasRestantes,
              completada: false,
              descripcion: `Petición oficial con plazo de entrega hasta el ${entregaFecha}.`,
              link: radicadoUrl,
              hora: '17:00 (Cierre de Despacho)',
            });
          }
        }

        const depFecha =
          normalizeCalendarDate(pet.fecha_limite_responsable) ||
          normalizeCalendarDate(ultimaProrroga?.nueva_fecha_responsable);

        if (!completada && depFecha && depFecha !== entregaFecha) {
          const { diasRestantes } = calculateEventUrgency(depFecha, hoyYmd);
          const categoria = clasificarEstadoAgenda(
            { completada, estado: pet.estado, diasRestantes, fecha: depFecha },
            hoyYmd
          );
          if (categoria === 'completado') return;
          const urgencia = categoriaToUrgency(categoria);

          events.push({
            id: `pet-dep-${pet.id}`,
            titulo: `Límite Dependencias ${pet.numero_radicado}: ${pet.asunto}`,
            tipo: 'peticion',
            fecha: depFecha,
            destino: destinoTxt,
            responsable: pet.solicitante_nombre || 'SGD Unitrópico',
            urgencia,
            diasRestantes,
            completada: false,
            descripcion: `Fecha límite configurada para aportes de dependencias en ${pet.numero_radicado}.`,
            link: radicadoUrl,
            hora: '17:00 (Cierre Dependencias)',
          });
        }
      });
    } else if (petError) {
      console.warn('Aviso consultando peticiones para agenda:', petError.message);
    }
  } catch (err) {
    console.warn('Error cargando fechas de Peticiones desde Supabase:', err);
  }

  // Fallback / mezcla segura con datos SSR incrustados (solo eventos de peticiones)
  if (typeof document !== 'undefined') {
    const ssrEl = document.getElementById('calendario-ssr-events');
    if (ssrEl?.textContent) {
      try {
        const ssrList = JSON.parse(ssrEl.textContent) as CalendarioEvent[];
        if (Array.isArray(ssrList) && ssrList.length > 0) {
          const existingIds = new Set(events.map((e) => e.id));
          ssrList.forEach((ev) => {
            if (
              ev?.id &&
              ev.tipo === 'peticion' &&
              clasificarEstadoAgenda(ev, hoyYmd) !== 'completado' &&
              !existingIds.has(ev.id)
            ) {
              events.push(ev);
              existingIds.add(ev.id);
            }
          });
        }
      } catch {}
    }
  }

  return events;
}

/**
 * Calcula los 4 contadores directamente sobre el arreglo clasificado mostrado en Calendario y Panel Derecho,
 * garantizando coincidencia 100% exacta entre tarjetas KPI, calendario y "Vencimientos y Entregas".
 */
export function computeActivePeticionSlaCounts(events: CalendarioEvent[]): {
  critCount: number;
  warnCount: number;
  safeCount: number;
  completedCount: number;
} {
  const hoyYmd = getTodayBogotaYmd();
  let critCount = 0;
  let warnCount = 0;
  let safeCount = 0;
  let completedCount = 0;

  (events || []).forEach((ev) => {
    if (!ev) return;
    const cat = clasificarEstadoAgenda(ev, hoyYmd);
    if (cat === 'completado') completedCount++;
    else if (cat === 'critico') critCount++;
    else if (cat === 'proximo') warnCount++;
    else safeCount++;
  });

  return { critCount, warnCount, safeCount, completedCount };
}

export async function getUnifiedCalendarEvents(
  timeMin?: string,
  timeMax?: string
): Promise<{
  events: CalendarioEvent[];
  isGoogleConnected: boolean;
  critCount: number;
  warnCount: number;
  safeCount: number;
  completedCount: number;
  error?: string;
}> {
  const [googleRes, supabaseEvents] = await Promise.all([
    fetchGoogleCalendarEvents(timeMin, timeMax),
    fetchSupabaseDeadlines(),
  ]);

  const hoyYmd = getTodayBogotaYmd();
  const allEvents = [...googleRes.events, ...supabaseEvents]
    .map((ev) => {
      const cat = clasificarEstadoAgenda(ev, hoyYmd);
      return {
        ...ev,
        completada: cat === 'completado',
        urgencia: categoriaToUrgency(cat),
      };
    })
    .filter((ev) => !ev.completada && ev.urgencia !== 'completed');

  allEvents.sort((a, b) => a.fecha.localeCompare(b.fecha));

  const { critCount, warnCount, safeCount, completedCount } = computeActivePeticionSlaCounts(allEvents);

  return {
    events: allEvents,
    isGoogleConnected: googleRes.connected,
    critCount,
    warnCount,
    safeCount,
    completedCount,
    error: googleRes.error,
  };
}

/**
 * Agendar un nuevo evento manual en Google Calendar si está autenticado
 */
export async function createGoogleCalendarEvent(eventData: {
  titulo: string;
  tipo: CalendarioEventType;
  fecha: string;
  destino?: string;
  responsable?: string;
  descripcion?: string;
}): Promise<{ success: boolean; eventId?: string; error?: string }> {
  const token = await getGoogleAccessToken();

  if (!token) {
    return { success: false, error: 'No hay sesión conectada con Google Calendar' };
  }

  try {
    const body = {
      summary: eventData.titulo,
      description: `${eventData.descripcion || ''}\n\n[SGD Unitrópico]\nTipo: ${eventData.tipo.toUpperCase()}\nDestino: ${eventData.destino || 'Institucional'}\nResponsable: ${eventData.responsable || 'General'}`,
      start: { date: eventData.fecha },
      end: { date: eventData.fecha },
    };

    const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      return { success: false, error: errData.error?.message || `Error Google (${res.status})` };
    }

    const created = await res.json();
    return { success: true, eventId: created.id };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Inicia el flujo controlado de conexión con Google Calendar para el usuario actual
 */
export async function connectGoogleCalendar(userId?: string): Promise<void> {
  const rawUser = localStorage.getItem('sgd_current_user');
  let uid = userId;
  if (!uid && rawUser) {
    try {
      uid = JSON.parse(rawUser).id;
    } catch {}
  }
  uid = uid || 'usr-root';

  window.location.href = `/api/auth/google-calendar/connect?userId=${encodeURIComponent(uid)}`;
}

/**
 * Desvincula la cuenta de Google Calendar del usuario de forma segura
 */
export async function disconnectGoogleCalendar(userId?: string): Promise<boolean> {
  const rawUser = localStorage.getItem('sgd_current_user');
  let uid = userId;
  if (!uid && rawUser) {
    try {
      uid = JSON.parse(rawUser).id;
    } catch {}
  }
  uid = uid || 'usr-root';

  try {
    sessionStorage.removeItem('google_provider_token');
    const res = await fetch('/api/auth/google-calendar/disconnect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: uid }),
    });
    const data = await res.json().catch(() => ({}));
    return !!data.success;
  } catch (err) {
    console.error('Error al desvincular Google Calendar:', err);
    return false;
  }
}
