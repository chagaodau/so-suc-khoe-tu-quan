import type { AppData, BackupFile, VaultEnvelope, WrappedKey } from '../types';
import { normalizeAppData } from './dates';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const PBKDF2_ITERATIONS = 310_000;

function subtle(): SubtleCrypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Trình duyệt chưa cấp bộ mã hóa an toàn. Hãy mở ứng dụng bằng HTTPS hoặc localhost.');
  }
  return globalThis.crypto.subtle;
}

export function randomBytes(length: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function deriveWrappingKey(secret: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await subtle().importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function wrapDataKey(dataKey: CryptoKey, secret: string): Promise<WrappedKey> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const wrappingKey = await deriveWrappingKey(secret, salt);
  const rawDataKey = await subtle().exportKey('raw', dataKey);
  const ciphertext = await subtle().encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    wrappingKey,
    rawDataKey,
  );
  return {
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

async function unwrapDataKey(wrapped: WrappedKey, secret: string): Promise<CryptoKey> {
  const wrappingKey = await deriveWrappingKey(secret, base64ToBytes(wrapped.salt));
  const raw = await subtle().decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(wrapped.iv) as BufferSource },
    wrappingKey,
    base64ToBytes(wrapped.ciphertext) as BufferSource,
  );
  return subtle().importKey('raw', raw, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

async function encryptPayload(dataKey: CryptoKey, data: AppData): Promise<VaultEnvelope['payload']> {
  const iv = randomBytes(12);
  const ciphertext = await subtle().encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    dataKey,
    encoder.encode(JSON.stringify(data)),
  );
  return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(ciphertext)) };
}

async function decryptPayload(dataKey: CryptoKey, payload: VaultEnvelope['payload']): Promise<AppData> {
  const plaintext = await subtle().decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(payload.iv) as BufferSource },
    dataKey,
    base64ToBytes(payload.ciphertext) as BufferSource,
  );
  return normalizeAppData(JSON.parse(decoder.decode(plaintext)) as AppData);
}

export function generateRecoveryCode(): string {
  const bytes = randomBytes(20);
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
  return hex.match(/.{1,4}/g)?.join('-') ?? hex;
}

export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

export async function createVault(
  data: AppData,
  password: string,
  recoveryCode: string,
): Promise<{ envelope: VaultEnvelope; dataKey: CryptoKey }> {
  const dataKey = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const now = new Date().toISOString();
  const envelope: VaultEnvelope = {
    format: 'so-suc-khoe-tu-quan-vault',
    version: 1,
    createdAt: now,
    updatedAt: now,
    passwordWrap: await wrapDataKey(dataKey, password),
    recoveryWrap: await wrapDataKey(dataKey, normalizeRecoveryCode(recoveryCode)),
    payload: await encryptPayload(dataKey, data),
  };
  return { envelope, dataKey };
}

export async function unlockVault(
  envelope: VaultEnvelope,
  secret: string,
  method: 'password' | 'recovery',
): Promise<{ data: AppData; dataKey: CryptoKey }> {
  const wrapped = method === 'password' ? envelope.passwordWrap : envelope.recoveryWrap;
  const normalized = method === 'recovery' ? normalizeRecoveryCode(secret) : secret;
  const dataKey = await unwrapDataKey(wrapped, normalized);
  const data = await decryptPayload(dataKey, envelope.payload);
  return { data, dataKey };
}

export async function unlockPayloadWithKey(envelope: VaultEnvelope, dataKey: CryptoKey): Promise<AppData> {
  return decryptPayload(dataKey, envelope.payload);
}

/** Encrypts an attachment independently so the Drive object never contains plaintext. */
export async function encryptAttachment(dataKey: CryptoKey, bytes: Uint8Array): Promise<{ iv: string; ciphertext: Uint8Array; checksum: string }> {
  const iv = randomBytes(12);
  const ciphertext = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, dataKey, bytes as BufferSource));
  const digest = await subtle().digest('SHA-256', bytes as BufferSource);
  return { iv: bytesToBase64(iv), ciphertext, checksum: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('') };
}

export async function decryptAttachment(dataKey: CryptoKey, iv: string, ciphertext: Uint8Array, checksum: string): Promise<Uint8Array> {
  const bytes = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: base64ToBytes(iv) as BufferSource }, dataKey, ciphertext as BufferSource));
  const digest = await subtle().digest('SHA-256', bytes as BufferSource);
  const actual = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (actual !== checksum) throw new Error('Tệp đính kèm không khớp mã kiểm tra.');
  return bytes;
}

export async function updateVaultPayload(
  envelope: VaultEnvelope,
  dataKey: CryptoKey,
  data: AppData,
): Promise<VaultEnvelope> {
  return {
    ...envelope,
    updatedAt: new Date().toISOString(),
    payload: await encryptPayload(dataKey, data),
  };
}

export async function changeVaultPassword(
  envelope: VaultEnvelope,
  dataKey: CryptoKey,
  newPassword: string,
): Promise<VaultEnvelope> {
  return {
    ...envelope,
    updatedAt: new Date().toISOString(),
    passwordWrap: await wrapDataKey(dataKey, newPassword),
  };
}

export function makeBackup(envelope: VaultEnvelope): BackupFile {
  return {
    format: 'so-suc-khoe-tu-quan-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    vault: envelope,
  };
}

export function parseBackup(text: string): VaultEnvelope {
  const parsed = JSON.parse(text) as Partial<BackupFile> & Partial<VaultEnvelope>;
  const vault = parsed.format === 'so-suc-khoe-tu-quan-backup' ? parsed.vault : parsed;
  if (!vault || vault.format !== 'so-suc-khoe-tu-quan-vault' || vault.version !== 1) {
    throw new Error('File sao lưu không đúng định dạng của Sổ Sức Khỏe Tự Quản.');
  }
  return vault as VaultEnvelope;
}

/** Decrypt first, then persist the restored envelope so a bad secret cannot replace a local vault. */
export async function restoreBackup(
  text: string,
  secret: string,
  method: 'password' | 'recovery',
  persist: (envelope: VaultEnvelope) => Promise<void>,
): Promise<{ envelope: VaultEnvelope; data: AppData; dataKey: CryptoKey }> {
  const envelope = parseBackup(text);
  const unlocked = await unlockVault(envelope, secret, method);
  await persist(envelope);
  return { envelope, ...unlocked };
}
