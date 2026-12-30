import type { AppData, BackupAttachment, HealthDocument } from '../types';
import { decryptAttachment, encryptAttachment, base64ToBytes, bytesToBase64 } from './crypto';
import { downloadAttachmentBlob, uploadAttachmentBlob } from './driveSync';
import { loadEncryptedAttachment, saveEncryptedAttachment } from './storage';

export function dataUrlBytes(url: string): { bytes: Uint8Array; mimeType: string } {
  const match = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(url);
  if (!match) throw new Error('Chứng từ cũ không đúng định dạng.');
  const mimeType = match[1] || 'application/octet-stream';
  const bytes = match[2] ? base64ToBytes(match[3]) : new TextEncoder().encode(decodeURIComponent(match[3]));
  return { bytes, mimeType };
}
export function pendingAttachments(data: AppData): HealthDocument[] {
  return data.documents.filter((doc) => Boolean(doc.attachmentDataUrl) || doc.attachmentRef?.state === 'pending');
}
export function mapAttachmentReference(data: AppData, documentId: string, ref: NonNullable<HealthDocument['attachmentRef']>): AppData {
  return { ...data, documents: data.documents.map((doc) => doc.id === documentId ? { ...doc, attachmentRef: ref } : doc) };
}

/** Converts legacy inline attachments and uploads each independently. Inline source stays in the caller until each upload verifies. */
export async function migrateAndUploadAttachments(data: AppData, key: CryptoKey, folderId: string): Promise<AppData> {
  let next = data;
  for (const original of pendingAttachments(data)) {
    const doc = next.documents.find((item) => item.id === original.id)!;
    let local = doc.attachmentRef ? await loadEncryptedAttachment(doc.attachmentRef.id) : null;
    let ref = doc.attachmentRef;
    if (!ref && doc.attachmentDataUrl) {
      const { bytes, mimeType } = dataUrlBytes(doc.attachmentDataUrl);
      const encrypted = await encryptAttachment(key, bytes);
      const id = crypto.randomUUID();
      local = { iv: encrypted.iv, ciphertext: encrypted.ciphertext.slice().buffer };
      await saveEncryptedAttachment(id, local);
      ref = { id, mimeType, size: bytes.length, checksum: encrypted.checksum, state: 'pending' };
    }
    if (!ref || !local) continue;
    const packet = new Uint8Array(12 + local.ciphertext.byteLength);
    packet.set(base64ToBytes(local.iv)); packet.set(new Uint8Array(local.ciphertext), 12);
    const driveFileId = await uploadAttachmentBlob(packet, folderId);
    const downloaded = await downloadAttachmentBlob(driveFileId);
    if (downloaded.length !== packet.length || downloaded.some((byte, i) => byte !== packet[i])) throw new Error('Chứng từ tải lên chưa vượt qua bước kiểm tra; dữ liệu trên thiết bị được giữ nguyên.');
    const updatedRef = { ...ref, driveFileId, state: 'synced' as const };
    next = { ...next, documents: next.documents.map((item) => item.id === doc.id ? { ...item, attachmentRef: updatedRef, attachmentDataUrl: undefined } : item) };
  }
  return next;
}

export async function getAttachmentBytes(doc: HealthDocument, key: CryptoKey): Promise<Uint8Array> {
  if (doc.attachmentDataUrl) return dataUrlBytes(doc.attachmentDataUrl).bytes;
  if (!doc.attachmentRef) throw new Error('Chưa có dữ liệu chứng từ trên thiết bị hoặc Drive.');
  let local = await loadEncryptedAttachment(doc.attachmentRef.id);
  if (!local && doc.attachmentRef.driveFileId) {
    const packet = await downloadAttachmentBlob(doc.attachmentRef.driveFileId);
    if (packet.length < 29) throw new Error('Tệp đính kèm mã hóa bị hỏng.');
    local = { iv: bytesToBase64(packet.slice(0, 12)), ciphertext: packet.slice(12).buffer };
    await saveEncryptedAttachment(doc.attachmentRef.id, local);
  }
  if (!local) throw new Error('Không tìm thấy chứng từ trên thiết bị hoặc Drive.');
  return decryptAttachment(key, local.iv, new Uint8Array(local.ciphertext), doc.attachmentRef.checksum);
}


/** Collect every separated encrypted attachment for a self-contained backup. */
export async function collectBackupAttachments(data: AppData, key: CryptoKey): Promise<BackupAttachment[]> {
  const attachments: BackupAttachment[] = [];
  const missing: string[] = [];
  for (const doc of data.documents) {
    if (!doc.attachmentRef || doc.attachmentDataUrl) continue;
    let local = await loadEncryptedAttachment(doc.attachmentRef.id);
    if (!local && doc.attachmentRef.driveFileId) {
      try {
        const packet = await downloadAttachmentBlob(doc.attachmentRef.driveFileId);
        if (packet.length < 29) throw new Error('packet too short');
        local = { iv: bytesToBase64(packet.slice(0, 12)), ciphertext: packet.slice(12).buffer };
        await saveEncryptedAttachment(doc.attachmentRef.id, local);
      } catch {
        local = null;
      }
    }
    if (!local) {
      missing.push(doc.attachmentName ?? doc.type);
      continue;
    }
    const ciphertext = new Uint8Array(local.ciphertext);
    await decryptAttachment(key, local.iv, ciphertext, doc.attachmentRef.checksum);
    attachments.push({
      id: doc.attachmentRef.id,
      iv: local.iv,
      ciphertext: bytesToBase64(ciphertext),
    });
  }
  if (missing.length) {
    throw new Error(`Chưa sao lưu được ${missing.length} chứng từ vì chưa lấy được file mã hóa từ thiết bị/Google Drive. Hãy kết nối Google Drive, đồng bộ rồi sao lưu lại.`);
  }
  return attachments;
}
