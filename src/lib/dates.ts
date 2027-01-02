import type { AppData, AppSettings, GrowthFrequency, Member } from '../types';

export function shouldRemindBackup(settings: AppSettings, now = Date.now()): boolean {
  if (settings.backupReminders === false) return false;
  const latest = Math.max(Date.parse(settings.lastBackupAt ?? '') || 0, Date.parse(settings.lastBackupReminderAt ?? '') || 0);
  return now - latest >= 7 * 24 * 60 * 60 * 1000;
}

export function normalizeAppData(data: AppData): AppData {
  return { ...data, reminders: data.reminders ?? [], settings: { ...data.settings,
    fontSize: data.settings.fontSize ?? 'normal', autoLockMinutes: data.settings.autoLockMinutes ?? 5,
    lockOnHide: data.settings.lockOnHide ?? true, backupReminders: data.settings.backupReminders ?? true,
    calendarSync: data.settings.calendarSync ?? 'none', hideCalendarDetails: data.settings.hideCalendarDetails ?? true,
  } };
}

export function upcomingAppointments(data: AppData) {
  const manual = (data.reminders ?? []).map((item) => ({ id: item.id, memberId: item.memberId, date: item.date,
    time: item.time, title: item.title, detail: item.location ?? '', kind: 'manual' as const }));
  const followups = data.settings.remindFollowUps ? data.documents.filter((doc) => doc.followUpDate).map((doc) => ({
    id: `doc-${doc.id}`, memberId: doc.memberId, date: doc.followUpDate, time: undefined, title: 'Tái khám', detail: doc.facility,
    kind: 'follow-up' as const,
  })) : [];
  return [...followups, ...manual].sort((a, b) => `${a.date} ${a.time ?? ''}`.localeCompare(`${b.date} ${b.time ?? ''}`));
}

function icsEscape(value: string) { return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n'); }
export function appointmentsIcs(data: AppData, hideDetails = true): string {
  const events = upcomingAppointments(data).filter((item) => (daysUntil(item.date) ?? -1) >= 0).map((item) => {
    const member = data.members.find((m) => m.id === item.memberId)?.name ?? 'Gia đình';
    const start = item.date.replaceAll('-', '') + (item.time ? `T${item.time.replace(':', '')}00` : '');
    const end = item.time ? `${item.date.replaceAll('-', '')}T${String(Number(item.time.slice(0,2))+1).padStart(2,'0')}${item.time.slice(3)}00` : undefined;
    const summary = hideDetails ? 'Lịch hẹn gia đình' : `${item.title} · ${member}`;
    const description = hideDetails ? '' : item.detail;
    return ['BEGIN:VEVENT', `UID:${icsEscape(item.id)}@so-suc-khoe-tu-quan`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'')}`,
      item.time ? `DTSTART:${start}` : `DTSTART;VALUE=DATE:${start}`, ...(end ? [`DTEND:${end}`] : []), `SUMMARY:${icsEscape(summary)}`,
      ...(description ? [`DESCRIPTION:${icsEscape(description)}`] : []), 'END:VEVENT'].join('\r\n');
  });
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//So Suc Khoe Tu Quan//VI','CALSCALE:GREGORIAN',...events,'END:VCALENDAR'].join('\r\n');
}

export function todayIso(): string {
  const now = new Date();
  return toIsoDate(now);
}

export function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseIsoDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  if (Number.isNaN(date.getTime()) || date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

export function formatDate(value: string): string {
  const date = parseIsoDate(value);
  if (!date) return 'Chưa có ngày';
  return new Intl.DateTimeFormat('vi-VN').format(date);
}

export function daysUntil(value: string, from = new Date()): number | null {
  const target = parseIsoDate(value);
  if (!target) return null;
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  return Math.round((target.getTime() - start.getTime()) / 86_400_000);
}

export function addMonths(value: string, months: number): string {
  const date = parseIsoDate(value) ?? new Date();
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + months);
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, lastDay));
  return toIsoDate(date);
}

export function ageInYears(dateOfBirth: string, from = new Date()): number | null {
  const birth = parseIsoDate(dateOfBirth);
  if (!birth) return null;
  let age = from.getFullYear() - birth.getFullYear();
  const birthdayPassed = from.getMonth() > birth.getMonth()
    || (from.getMonth() === birth.getMonth() && from.getDate() >= birth.getDate());
  if (!birthdayPassed) age -= 1;
  return age;
}

export function growthEligible(member: Member): boolean {
  const age = ageInYears(member.dateOfBirth);
  return age !== null && age >= 0 && age <= 16;
}

export function nextGrowthDate(member: Member): string | null {
  if (!member.growth.enabled || !growthEligible(member)) return null;
  const measurements = [...member.growth.measurements].sort((a, b) => b.date.localeCompare(a.date));
  if (!measurements[0]) return todayIso();
  return addMonths(measurements[0].date, member.growth.frequencyMonths as GrowthFrequency);
}
