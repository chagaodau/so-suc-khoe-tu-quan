export const ROLES = [
  'Cha',
  'Mẹ',
  'Con trai',
  'Con gái',
  'Ông Nội',
  'Ông Ngoại',
  'Bà Nội',
  'Bà Ngoại',
] as const;

export type Role = (typeof ROLES)[number];
export type GrowthFrequency = 1 | 2 | 3 | 6;

export interface GrowthMeasurement {
  id: string;
  date: string;
  weightKg: number;
  heightCm: number;
}

export interface GrowthTracking {
  enabled: boolean;
  frequencyMonths: GrowthFrequency;
  measurements: GrowthMeasurement[];
}

export interface Member {
  id: string;
  name: string;
  role: Role;
  dateOfBirth: string;
  avatarDataUrl?: string;
  isOwner?: boolean;
  growth: GrowthTracking;
}

export interface HealthDocument {
  id: string;
  memberId: string;
  type: string;
  date: string;
  facility: string;
  diagnosis: string;
  medication: string;
  followUpDate: string;
  needsReview: boolean;
  attachmentName?: string;
  attachmentRef?: { id: string; driveFileId?: string; mimeType: string; size: number; checksum: string; state: 'pending' | 'synced' | 'missing' };
  attachmentDataUrl?: string;
  createdAt: string;
}

export interface AppSettings {
  showFamilyPhoto: boolean;
  familyPhotoDataUrl?: string;
  remindFollowUps: boolean;
  remindGrowth: boolean;
  storageProvider: 'local' | 'google-drive' | 'onedrive';
  geminiApiKey?: string;
  geminiModel?: string;
}

export interface AppData {
  version: 1;
  createdAt: string;
  members: Member[];
  documents: HealthDocument[];
  settings: AppSettings;
}

export interface WrappedKey {
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface VaultEnvelope {
  format: 'so-suc-khoe-tu-quan-vault';
  version: 1;
  createdAt: string;
  updatedAt: string;
  passwordWrap: WrappedKey;
  recoveryWrap: WrappedKey;
  payload: {
    iv: string;
    ciphertext: string;
  };
}

export interface BackupFile {
  format: 'so-suc-khoe-tu-quan-backup';
  version: 1;
  exportedAt: string;
  vault: VaultEnvelope;
}
