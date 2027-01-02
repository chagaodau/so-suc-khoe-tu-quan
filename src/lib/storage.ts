import type { BackupAttachment, VaultEnvelope } from '../types';
import type { SyncMetadata } from './driveSync';

const DB_NAME = 'so-suc-khoe-tu-quan';
const STORE_NAME = 'vault';
const VAULT_KEY = 'primary';
const SYNC_STORE = 'sync-metadata';
const GOOGLE_ACCOUNT_KEY = 'google-account';
const ATTACHMENT_STORE = 'attachments';

let writeTail: Promise<void> = Promise.resolve();

/** Serializes every local write, including multi-store restore transactions. */
export function enqueueStorageWrite<T>(operation: () => Promise<T>): Promise<T> {
  const run = writeTail.then(operation, operation);
  writeTail = run.then(() => undefined, () => undefined);
  return run;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 3);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
      if (!request.result.objectStoreNames.contains(SYNC_STORE)) request.result.createObjectStore(SYNC_STORE);
      if (!request.result.objectStoreNames.contains(ATTACHMENT_STORE)) request.result.createObjectStore(ATTACHMENT_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function saveEncryptedAttachmentUnlocked(id: string, value: { iv: string; ciphertext: ArrayBuffer }): Promise<void> {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(ATTACHMENT_STORE, 'readwrite');
    tx.objectStore(ATTACHMENT_STORE).put(value, id);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  }));
}
export function saveEncryptedAttachment(id: string, value: { iv: string; ciphertext: ArrayBuffer }): Promise<void> {
  return enqueueStorageWrite(() => saveEncryptedAttachmentUnlocked(id, value));
}
export async function loadEncryptedAttachment(id: string): Promise<{ iv: string; ciphertext: ArrayBuffer } | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ATTACHMENT_STORE, 'readonly'); const req = tx.objectStore(ATTACHMENT_STORE).get(id);
    req.onsuccess = () => resolve((req.result as { iv: string; ciphertext: ArrayBuffer } | undefined) ?? null);
    req.onerror = () => reject(req.error); tx.oncomplete = () => db.close();
  });
}

export async function loadSyncMetadata(): Promise<SyncMetadata | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SYNC_STORE, 'readonly'); const req = tx.objectStore(SYNC_STORE).get('google-drive');
    req.onsuccess = () => resolve((req.result as SyncMetadata | undefined) ?? null);
    req.onerror = () => reject(req.error); tx.oncomplete = () => db.close();
  });
}
function saveSyncMetadataUnlocked(value: SyncMetadata | null): Promise<void> {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(SYNC_STORE, 'readwrite');
    if (value) tx.objectStore(SYNC_STORE).put(value, 'google-drive'); else tx.objectStore(SYNC_STORE).delete('google-drive');
    tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => { db.close(); reject(tx.error); };
  }));
}
export function saveSyncMetadata(value: SyncMetadata | null): Promise<void> {
  return enqueueStorageWrite(() => saveSyncMetadataUnlocked(value));
}

export async function loadGoogleAccountHint(): Promise<string | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SYNC_STORE, 'readonly'); const req = tx.objectStore(SYNC_STORE).get(GOOGLE_ACCOUNT_KEY);
    req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
    req.onerror = () => reject(req.error); tx.oncomplete = () => db.close();
  });
}
export function saveGoogleAccountHint(email: string | null): Promise<void> {
  return enqueueStorageWrite(() => openDatabase().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(SYNC_STORE, 'readwrite');
    if (email) tx.objectStore(SYNC_STORE).put(email, GOOGLE_ACCOUNT_KEY); else tx.objectStore(SYNC_STORE).delete(GOOGLE_ACCOUNT_KEY);
    tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => { db.close(); reject(tx.error); };
  })));
}

export async function loadVaultEnvelope(): Promise<VaultEnvelope | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly'); const request = transaction.objectStore(STORE_NAME).get(VAULT_KEY);
    request.onsuccess = () => resolve((request.result as VaultEnvelope | undefined) ?? null);
    request.onerror = () => reject(request.error); transaction.oncomplete = () => db.close();
  });
}
function saveVaultEnvelopeUnlocked(envelope: VaultEnvelope): Promise<void> {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite'); transaction.objectStore(STORE_NAME).put(envelope, VAULT_KEY);
    transaction.oncomplete = () => { db.close(); resolve(); }; transaction.onerror = () => { db.close(); reject(transaction.error); };
  }));
}
export function saveVaultEnvelope(envelope: VaultEnvelope): Promise<void> {
  return enqueueStorageWrite(() => saveVaultEnvelopeUnlocked(envelope));
}

/** Reads, transforms, and persists the envelope as one serialized local mutation. */
export function updateVaultEnvelope(transform: (current: VaultEnvelope | null) => Promise<VaultEnvelope>): Promise<VaultEnvelope> {
  return enqueueStorageWrite(async () => {
    const updated = await transform(await loadVaultEnvelope());
    await saveVaultEnvelopeUnlocked(updated);
    return updated;
  });
}

/** Atomically replaces the envelope and the encrypted attachment set supplied by a restore. */
export function saveVaultAndAttachments(envelope: VaultEnvelope, attachments: BackupAttachment[]): Promise<void> {
  return enqueueStorageWrite(async () => {
    // Decode every attachment before opening the transaction so malformed input
    // cannot leave a partially replaced attachment set behind.
    const decoded = attachments.map((attachment) => ({
      id: attachment.id,
      value: { iv: attachment.iv, ciphertext: Uint8Array.from(atob(attachment.ciphertext), (char) => char.charCodeAt(0)).buffer },
    }));
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, ATTACHMENT_STORE], 'readwrite');
      tx.objectStore(STORE_NAME).put(envelope, VAULT_KEY);
      const attachmentStore = tx.objectStore(ATTACHMENT_STORE);
      attachmentStore.clear();
      for (const attachment of decoded) attachmentStore.put(attachment.value, attachment.id);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
      tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Không thể khôi phục dữ liệu trên thiết bị.')); };
    });
  });
}

export function clearLocalVaultData(): Promise<void> {
  return enqueueStorageWrite(() => openDatabase().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME, SYNC_STORE, ATTACHMENT_STORE], 'readwrite');
    tx.objectStore(STORE_NAME).clear(); tx.objectStore(SYNC_STORE).clear(); tx.objectStore(ATTACHMENT_STORE).clear();
    tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => { db.close(); reject(tx.error); };
  })));
}
