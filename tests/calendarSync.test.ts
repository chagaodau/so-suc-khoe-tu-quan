import { describe, expect, it } from 'vitest';
import { googleCalendarEvent } from '../src/lib/calendarSync';
import { normalizeAppData } from '../src/lib/dates';

const data = normalizeAppData({
  version: 1, createdAt: '2026-01-01',
  members: [{ id: '1', name: 'Nguyễn Văn An', role: 'Cha', dateOfBirth: '1986-01-01', isOwner: true, growth: { enabled: false, frequencyMonths: 6, measurements: [] } }],
  documents: [],
  reminders: [{ id: 'r1', memberId: '1', kind: 'vaccination', title: 'Tiêm vắc xin', date: '2099-01-02', time: '09:30', location: 'Phòng khám', remindBeforeMinutes: 1440 }],
  settings: { showFamilyPhoto: false, remindFollowUps: true, remindGrowth: true, storageProvider: 'local' },
});

describe('Google Calendar event', () => {
  it('hides health details by default and keeps a stable private marker', () => {
    const event = googleCalendarEvent(data, { id: 'r1', memberId: '1', date: '2099-01-02', time: '09:30', title: 'Tiêm vắc xin', detail: 'Phòng khám', kind: 'manual' }, true);
    expect(event.summary).toBe('Lịch hẹn gia đình');
    expect(event).not.toHaveProperty('location');
    expect(event.extendedProperties.private.sskAppointmentId).toBe('r1');
    expect(event.reminders.overrides?.[0].minutes).toBe(1440);
  });
});
