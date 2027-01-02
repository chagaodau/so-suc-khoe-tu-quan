import { describe, expect, it } from 'vitest';
import { assertValidAppData, collectAppDataIssues } from '../src/lib/validation';
import { emptyGrowth } from '../src/lib/sample';
import type { AppData } from '../src/types';

function validData(): AppData {
  return {
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    members: [{ id: 'm1', name: 'Bé Mẫu', role: 'Con gái', dateOfBirth: '2015-01-01', growth: emptyGrowth() }],
    documents: [{ id: 'd1', memberId: 'm1', type: 'Khám', date: '2026-01-02', facility: '', diagnosis: '', medication: '', followUpDate: '', needsReview: false, createdAt: '2026-01-02T00:00:00.000Z' }],
    settings: { showFamilyPhoto: false, remindFollowUps: true, remindGrowth: true, storageProvider: 'local' },
    reminders: [],
  };
}

describe('AppData invariants', () => {
  it('accepts legacy-compatible valid data and optional empty fields', () => {
    const data = validData();
    data.members[0].dateOfBirth = '';
    data.documents[0].memberId = '';
    data.documents[0].followUpDate = '';
    delete data.settings.fontSize;
    expect(assertValidAppData(data).version).toBe(1);
  });

  it('keeps reminders strict even when documents are unclassified', () => {
    const data = validData();
    data.documents[0].memberId = '';
    data.reminders = [{ id: 'r1', memberId: '', kind: 'other', title: 'Hẹn', date: '2026-02-01' }];
    expect(collectAppDataIssues(data).some((item) => item.path === 'reminders[0]')).toBe(true);
  });

  it('rejects impossible dates and invalid growth values before persistence', () => {
    const data = validData();
    data.documents[0].date = '2026-02-31';
    data.members[0].growth.measurements = [{ id: 'g1', date: '2026-02-01', weightKg: 0, heightCm: 400 }];
    expect(collectAppDataIssues(data).map((item) => item.path)).toEqual(expect.arrayContaining([
      'documents[0].date', 'members[0].growth.measurements[0].weightKg', 'members[0].growth.measurements[0].heightCm',
    ]));
    expect(() => assertValidAppData(data)).toThrow('chưa ghi đè');
  });

  it('rejects future birth dates, orphan documents and invalid reminders', () => {
    const data = validData();
    data.members[0].dateOfBirth = '2999-01-01';
    data.documents[0].memberId = 'missing';
    data.reminders = [{ id: 'r1', memberId: 'missing', kind: 'follow-up', title: 'Hẹn', date: '2026-02-30', time: '25:99' }];
    expect(collectAppDataIssues(data).length).toBeGreaterThanOrEqual(4);
  });
});
