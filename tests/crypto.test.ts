import { describe, expect, it, vi } from 'vitest';
import {
  bytesToBase64,
  changeVaultPassword,
  changeVaultRecoveryCode,
  decryptAttachment,
  encryptAttachment,
  createVault,
  generateRecoveryCode,
  makeBackup,
  parseBackup,
  restoreBackup,
  unlockVault,
  updateVaultPayload,
} from '../src/lib/crypto';
import { createInitialData } from '../src/lib/sample';

describe('vault encryption', () => {
  it('encrypts attachments independently with distinct IVs and verifies their checksum', async () => {
    const { dataKey } = await createVault(createInitialData('Cha', 'Nguyễn An'), 'mat-khau-dung-123', generateRecoveryCode());
    const input = new TextEncoder().encode('attachment bytes');
    const first = await encryptAttachment(dataKey, input);
    const second = await encryptAttachment(dataKey, input);
    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toEqual(input);
    await expect(decryptAttachment(dataKey, first.iv, first.ciphertext, first.checksum)).resolves.toEqual(input);
    await expect(decryptAttachment(dataKey, first.iv, first.ciphertext, '0'.repeat(64))).rejects.toThrow();
  });
  it('creates, unlocks, rejects a wrong password, and unlocks by recovery code', async () => {
    const data = createInitialData('Cha', 'Nguyễn An');
    expect(data.members[0]).toMatchObject({ name: 'Nguyễn An', role: 'Cha', isOwner: true });
    const recovery = generateRecoveryCode();
    const { envelope, dataKey } = await createVault(data, 'mat-khau-dung-123', recovery);

    expect(envelope.payload.ciphertext).not.toContain(data.members[0].name);
    await expect(unlockVault(envelope, 'sai-mat-khau', 'password')).rejects.toThrow();
    await expect(unlockVault(envelope, 'mat-khau-dung-123', 'password')).resolves.toMatchObject({
      data: { members: [{ role: 'Cha', isOwner: true }] },
    });
    await expect(unlockVault(envelope, recovery.toLowerCase(), 'recovery')).resolves.toMatchObject({
      data: { version: 1 },
    });

    const changedData = { ...data, documents: [] };
    const updated = await updateVaultPayload(envelope, dataKey, changedData);
    const passwordChanged = await changeVaultPassword(updated, dataKey, 'mat-khau-moi-456');
    await expect(unlockVault(passwordChanged, 'mat-khau-dung-123', 'password')).rejects.toThrow();
    await expect(unlockVault(passwordChanged, 'mat-khau-moi-456', 'password')).resolves.toBeTruthy();
    await expect(unlockVault(passwordChanged, recovery, 'recovery')).resolves.toBeTruthy();
  });

  it('revokes the old recovery code without changing the password', async () => {
    const oldCode = generateRecoveryCode();
    const { envelope, dataKey } = await createVault(createInitialData('Cha', 'Nguyễn An'), 'mat-khau-dung-123', oldCode);
    const newCode = generateRecoveryCode();
    const updated = await changeVaultRecoveryCode(envelope, dataKey, newCode);
    await expect(unlockVault(updated, oldCode, 'recovery')).rejects.toThrow();
    await expect(unlockVault(updated, newCode, 'recovery')).resolves.toBeTruthy();
    await expect(unlockVault(updated, 'mat-khau-dung-123', 'password')).resolves.toBeTruthy();
  });

  it('round-trips an encrypted backup file', async () => {
    const recovery = generateRecoveryCode();
    const { envelope } = await createVault(createInitialData('Mẹ', 'Trần An'), 'mat-khau-sao-luu', recovery);
    const parsed = parseBackup(JSON.stringify(makeBackup(envelope)));
    await expect(unlockVault(parsed, 'mat-khau-sao-luu', 'password')).resolves.toMatchObject({
      data: { members: [{ role: 'Mẹ' }] },
    });
    expect(() => parseBackup('{"format":"khac"}')).toThrow();
  });

  it('only replaces the local vault after a backup has been decrypted successfully', async () => {
    const recovery = generateRecoveryCode();
    const { envelope } = await createVault(createInitialData('Mẹ', 'Trần An'), 'mat-khau-sao-luu', recovery);
    const text = JSON.stringify(makeBackup(envelope));
    const persist = vi.fn(async () => undefined);

    await expect(restoreBackup(text, 'sai-mat-khau', 'password', persist)).rejects.toThrow();
    expect(persist).not.toHaveBeenCalled();

    await expect(restoreBackup(text, recovery.toLowerCase(), 'recovery', persist)).resolves.toMatchObject({
      envelope,
      data: { members: [{ role: 'Mẹ' }] },
    });
    expect(persist).toHaveBeenCalledOnce();
    expect(persist).toHaveBeenCalledWith(envelope, []);
  });
  it('restores a full backup with encrypted attachments and rejects a missing attachment', async () => {
    const recovery = generateRecoveryCode();
    const base = createInitialData('Cha', 'Nguyễn An');
    const { envelope, dataKey } = await createVault(base, 'mat-khau-sao-luu', recovery);
    const encrypted = await encryptAttachment(dataKey, new TextEncoder().encode('full backup attachment'));
    const data = { ...base, documents: [{ id: 'doc', memberId: base.members[0].id, type: 'Đơn thuốc', date: '2026-01-01', facility: '', diagnosis: '', medication: '', followUpDate: '', needsReview: false, createdAt: '2026-01-01', attachmentRef: { id: 'att', mimeType: 'application/pdf', size: 22, checksum: encrypted.checksum, state: 'synced' as const } }] };
    const updated = await updateVaultPayload(envelope, dataKey, data);
    const attachment = { id: 'att', iv: encrypted.iv, ciphertext: bytesToBase64(encrypted.ciphertext) };
    const persist = vi.fn(async () => undefined);
    await expect(restoreBackup(JSON.stringify(makeBackup(updated, [attachment])), 'mat-khau-sao-luu', 'password', persist))
      .resolves.toMatchObject({ attachments: [attachment], missingAttachments: 0 });
    expect(persist).toHaveBeenCalledWith(updated, [attachment]);

    const missingPersist = vi.fn(async () => undefined);
    await expect(restoreBackup(JSON.stringify(makeBackup(updated, [])), 'mat-khau-sao-luu', 'password', missingPersist))
      .rejects.toThrow('thiếu chứng từ');
    expect(missingPersist).not.toHaveBeenCalled();
  });
});
