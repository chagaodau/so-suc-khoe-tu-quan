import type { AppData } from '../types';
import { daysUntil, upcomingAppointments } from './dates';

const CLIENT_ID = '884167849252-m3fcgrtsu06h0cuhunnss020bveq705u.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
const API = 'https://www.googleapis.com/calendar/v3';
export const GOOGLE_CALENDAR_NAME = 'Sổ Sức Khỏe Tự Quản';

type Appointment = ReturnType<typeof upcomingAppointments>[number];

export function googleCalendarEvent(data: AppData, item: Appointment, hideDetails = true) {
  const member = data.members.find((entry) => entry.id === item.memberId)?.name ?? 'Gia đình';
  const manual = (data.reminders ?? []).find((entry) => entry.id === item.id);
  const remind = manual?.remindBeforeMinutes;
  const start = item.time
    ? { dateTime: `${item.date}T${item.time}:00`, timeZone: 'Asia/Saigon' }
    : { date: item.date };
  let end: { dateTime: string; timeZone: string } | { date: string };
  if (item.time) {
    const [hour, minute] = item.time.split(':').map(Number);
    const endDate = new Date(`${item.date}T${item.time}:00`);
    endDate.setMinutes(endDate.getMinutes() + 60);
    const pad = (value: number) => String(value).padStart(2, '0');
    end = {
      dateTime: `${endDate.getFullYear()}-${pad(endDate.getMonth() + 1)}-${pad(endDate.getDate())}T${pad(endDate.getHours())}:${pad(endDate.getMinutes())}:00`,
      timeZone: 'Asia/Saigon',
    };
    void hour; void minute;
  } else {
    const next = new Date(`${item.date}T00:00:00`);
    next.setDate(next.getDate() + 1);
    const pad = (value: number) => String(value).padStart(2, '0');
    end = { date: `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}` };
  }
  return {
    summary: hideDetails ? 'Lịch hẹn gia đình' : `${item.title} · ${member}`,
    ...(!hideDetails && item.detail ? { location: item.detail } : {}),
    start,
    end,
    reminders: remind
      ? { useDefault: false, overrides: [{ method: 'popup', minutes: remind }] }
      : { useDefault: true },
    extendedProperties: { private: { sskAppointmentId: item.id, sskSource: 'so-suc-khoe-tu-quan' } },
  };
}

let token: { value: string; expires: number } | null = null;
let tokenClient: { requestAccessToken: (options?: { prompt?: string; hint?: string }) => void } | null = null;
let tokenResolve: (() => void) | null = null;
let tokenReject: ((reason: Error) => void) | null = null;

declare global {
  interface Window {
    google?: { accounts?: { oauth2?: {
      initTokenClient: (config: object) => typeof tokenClient;
      revoke: (token: string, callback: () => void) => void;
    } } };
  }
}

function loadGIS(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-google-identity]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Không tải được Google Identity Services.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.googleIdentity = 'true';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Không tải được Google Identity Services.'));
    document.head.append(script);
  });
}

export function clearCalendarToken(): void {
  const old = token?.value;
  token = null; tokenClient = null; tokenResolve = null; tokenReject = null;
  if (old) window.google?.accounts?.oauth2?.revoke(old, () => undefined);
}

export async function connectGoogleCalendar(loginHint?: string): Promise<void> {
  if (token && token.expires > Date.now() + 30_000) return;
  await loadGIS();
  if (!window.google?.accounts?.oauth2) throw new Error('Google Identity Services chưa sẵn sàng.');
  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    scope: SCOPE,
    callback: (response: { access_token?: string; expires_in?: number; error?: string }) => {
      if (response.error || !response.access_token) {
        tokenReject?.(new Error('Google chưa cấp quyền lịch. Hãy kiểm tra Calendar API và quyền calendar.app.created trong Google Cloud.'));
        return;
      }
      token = { value: response.access_token, expires: Date.now() + (response.expires_in ?? 3600) * 1000 };
      tokenResolve?.();
    },
  });
  await new Promise<void>((resolve, reject) => {
    tokenResolve = resolve;
    tokenReject = reject;
    tokenClient!.requestAccessToken({ prompt: '', hint: loginHint });
  });
}

async function api(path: string, init: RequestInit = {}) {
  if (!token || token.expires <= Date.now() + 30_000) throw new Error('Kết nối Google Lịch đã hết hạn. Hãy đồng bộ lại.');
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token.value}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  if (!response.ok) {
    const detail = response.status === 403
      ? ' Google có thể chưa bật Calendar API hoặc chưa thêm quyền calendar.app.created cho ứng dụng.'
      : '';
    throw new Error(`Google Lịch lỗi (${response.status}).${detail}`);
  }
  return response;
}

export async function syncGoogleCalendar(
  data: AppData,
  loginHint?: string,
): Promise<{ calendarId: string; synced: number; removed: number }> {
  await connectGoogleCalendar(loginHint);
  let calendarId = data.settings.googleCalendarId;
  if (!calendarId) {
    const created = await api('/calendars', {
      method: 'POST',
      body: JSON.stringify({ summary: GOOGLE_CALENDAR_NAME, timeZone: 'Asia/Saigon' }),
    });
    calendarId = (await created.json() as { id: string }).id;
  }
  const hideDetails = data.settings.hideCalendarDetails !== false;
  const items = upcomingAppointments(data).filter((item) => (daysUntil(item.date) ?? -1) >= 0);
  const wanted = new Set(items.map((item) => item.id));
  const listResponse = await api(
    `/calendars/${encodeURIComponent(calendarId)}/events?singleEvents=true&maxResults=250&timeMin=${encodeURIComponent(new Date().toISOString())}&privateExtendedProperty=${encodeURIComponent('sskSource=so-suc-khoe-tu-quan')}`,
  );
  const existing = (await listResponse.json() as {
    items?: { id: string; extendedProperties?: { private?: Record<string, string> } }[];
  }).items ?? [];
  const byAppointment = new Map(existing.map((event) => [event.extendedProperties?.private?.sskAppointmentId, event.id]));

  for (const item of items) {
    const body = JSON.stringify(googleCalendarEvent(data, item, hideDetails));
    const eventId = byAppointment.get(item.id);
    if (eventId) {
      await api(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, { method: 'PATCH', body });
    } else {
      await api(`/calendars/${encodeURIComponent(calendarId)}/events`, { method: 'POST', body });
    }
  }
  let removed = 0;
  for (const event of existing) {
    const appointmentId = event.extendedProperties?.private?.sskAppointmentId;
    if (appointmentId && !wanted.has(appointmentId)) {
      await api(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(event.id)}`, { method: 'DELETE' });
      removed += 1;
    }
  }
  return { calendarId, synced: items.length, removed };
}
