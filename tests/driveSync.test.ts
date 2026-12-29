import { describe, expect, it } from 'vitest';
import { decideSync, parsePointer } from '../src/lib/driveSync';

describe('Drive sync decisions', () => {
  it('uploads only local changes and downloads only remote changes', () => {
    expect(decideSync(true, false)).toBe('upload');
    expect(decideSync(false, true)).toBe('download');
    expect(decideSync(false, false)).toBe('unchanged');
  });
  it('surfaces two-sided changes as a conflict', () => {
    expect(decideSync(true, true)).toBe('conflict');
  });
});

describe('Drive pointer validation', () => {
  const pointer = { format: 'so-suc-khoe-tu-quan-pointer', version: 1, vaultId: '12345678-1234-1234-1234-123456789abc', revision: 2, parentRevision: 1, updatedAt: '2026-12-29T00:00:00.000Z', snapshotId: 'drive_file_id_123', snapshotHash: 'a'.repeat(64) };
  it('accepts a valid pointer and rejects malformed or unsafe pointers', () => {
    expect(parsePointer(JSON.stringify(pointer))).toEqual(pointer);
    expect(() => parsePointer('{')).toThrow();
    expect(() => parsePointer(JSON.stringify({ ...pointer, snapshotId: '../vault.json' }))).toThrow();
    expect(() => parsePointer(JSON.stringify({ ...pointer, parentRevision: 2 }))).toThrow();
  });
});
