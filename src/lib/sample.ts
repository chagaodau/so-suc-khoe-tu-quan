import type { AppData, Member, Role } from '../types';
import { addMonths, todayIso } from './dates';

export function makeId(): string {
  return globalThis.crypto.randomUUID();
}

export function emptyGrowth() {
  return { enabled: false, frequencyMonths: 3 as const, measurements: [] };
}

export function createInitialData(ownerRole: Role, ownerName: string): AppData {
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    members: [{
      id: makeId(),
      name: ownerName.trim(),
      role: ownerRole,
      dateOfBirth: '',
      isOwner: true,
      growth: emptyGrowth(),
    }],
    documents: [],
    settings: {
      showFamilyPhoto: true,
      remindFollowUps: true,
      remindGrowth: true,
      storageProvider: 'local',
    },
  };
}

function sampleMember(name: string, role: Role, dateOfBirth: string, isOwner = false): Member {
  return { id: makeId(), name, role, dateOfBirth, isOwner, growth: emptyGrowth() };
}

export function createSampleData(): AppData {
  const today = todayIso();
  const father = sampleMember('Anh Minh (mẫu)', 'Cha', '1988-04-12', true);
  const mother = sampleMember('Chị Lan (mẫu)', 'Mẹ', '1990-09-03');
  const daughter = sampleMember('Bé An (mẫu)', 'Con gái', addMonths(today, -96));
  const son = sampleMember('Bé Bình (mẫu)', 'Con trai', addMonths(today, -42));
  son.growth = {
    enabled: true,
    frequencyMonths: 3,
    measurements: [
      { id: makeId(), date: addMonths(today, -6), weightKg: 14.2, heightCm: 96 },
      { id: makeId(), date: addMonths(today, -3), weightKg: 14.8, heightCm: 98.5 },
    ],
  };
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    members: [father, mother, daughter, son],
    documents: [
      {
        id: makeId(), memberId: father.id, type: 'Khám tổng quát', date: addMonths(today, -1),
        facility: 'Phòng khám mẫu', diagnosis: 'Sức khỏe ổn định', medication: 'Không ghi nhận',
        followUpDate: addMonths(today, 0), needsReview: false, createdAt: new Date().toISOString(),
      },
      {
        id: makeId(), memberId: mother.id, type: 'Xét nghiệm', date: addMonths(today, -2),
        facility: 'Trung tâm xét nghiệm mẫu', diagnosis: 'Chờ người dùng kiểm tra', medication: '',
        followUpDate: '', needsReview: true, createdAt: new Date().toISOString(),
      },
    ],
    settings: {
      showFamilyPhoto: true,
      remindFollowUps: true,
      remindGrowth: true,
      storageProvider: 'local',
    },
  };
}
