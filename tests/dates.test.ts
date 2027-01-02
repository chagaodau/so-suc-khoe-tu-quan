import { describe, expect, it } from 'vitest';
import { addMonths, appointmentsIcs, daysUntil, formatDate, growthEligible, normalizeAppData, shouldRemindBackup, upcomingAppointments } from '../src/lib/dates';
import { emptyGrowth } from '../src/lib/sample';
import type { Member } from '../src/types';

function member(dateOfBirth: string): Member {
  return { id: '1', name: 'Bé Mẫu', role: 'Con gái', dateOfBirth, growth: emptyGrowth() };
}

describe('date and growth rules', () => {
  const legacy = { version: 1 as const, createdAt: '2026-01-01', members: [member('2010-01-01')], documents: [{ id: 'd', memberId: '1', type: 'Khám', date: '2026-01-01', facility: 'Cơ sở', diagnosis: '', medication: '', followUpDate: '2027-01-05', needsReview: false, createdAt: '2026-01-01' }], settings: { showFamilyPhoto: false, remindFollowUps: true, remindGrowth: true, storageProvider: 'local' as const } };
  it('adds defaults when reading legacy settings without changing the data format', () => {
    const normalized = normalizeAppData(legacy);
    expect(normalized.settings).toMatchObject({ fontSize: 'normal', autoLockMinutes: 5, lockOnHide: true, backupReminders: true, calendarSync: 'none', hideCalendarDetails: true });
    expect(normalized.reminders).toEqual([]);
  });

  it('merges and sorts follow-up and manually created appointments', () => {
    const data = normalizeAppData({ ...legacy, reminders: [{ id: 'r', memberId: '1', kind: 'vaccination', title: 'Tiêm chủng', date: '2027-01-02' }] });
    expect(upcomingAppointments(data).map((item) => item.id)).toEqual(['r', 'doc-d']);
    expect(daysUntil(upcomingAppointments(data)[0].date, new Date(2027, 0, 1))).toBe(1);
  });

  it('exports a privacy preserving calendar file by default', () => {
    const ics = appointmentsIcs(normalizeAppData({ ...legacy, reminders: [{ id: 'r', memberId: '1', kind: 'other', title: 'Thuốc ABC', date: '2099-01-02', location: 'Phòng khám' }] }));
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('SUMMARY:Lịch hẹn gia đình');
    expect(ics).not.toContain('Thuốc ABC');
    expect(ics).not.toContain('Phòng khám');
  });

  it('reminds after seven days, at most once per week, and respects the switch', () => {
    const now = Date.parse('2027-01-15T00:00:00.000Z');
    expect(shouldRemindBackup({ ...legacy.settings, lastBackupAt: '2027-01-07T00:00:00.000Z' }, now)).toBe(true);
    expect(shouldRemindBackup({ ...legacy.settings, lastBackupAt: '2027-01-01T00:00:00.000Z', lastBackupReminderAt: '2027-01-12T00:00:00.000Z' }, now)).toBe(false);
    expect(shouldRemindBackup({ ...legacy.settings, backupReminders: false }, now)).toBe(false);
  });
  it('rejects impossible ISO dates instead of rolling into another month', () => {
    expect(daysUntil('2026-02-31', new Date(2026, 1, 1))).toBeNull();
    expect(formatDate('2026-02-31')).toBe('Chưa có ngày');
  });

  it('adds months without timezone drift and clamps month ends', () => {
    expect(addMonths('2026-10-15', 3)).toBe('2027-01-15');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });

  it('calculates reminder distance by local calendar day', () => {
    expect(daysUntil('2026-12-20', new Date(2026, 11, 16, 23, 59))).toBe(4);
  });

  it('keeps growth tracking logic within the agreed age range', () => {
    const now = new Date(2026, 11, 16);
    expect(growthEligible({ ...member('2010-12-16') })).toBe(true);
    expect(growthEligible({ ...member('2009-12-16') })).toBe(false);
    expect(now.getFullYear()).toBe(2026);
  });
});
