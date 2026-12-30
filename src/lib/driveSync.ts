import type { VaultEnvelope } from '../types';

export const DRIVE_FOLDER_NAME = 'Sổ Sức Khỏe Tự Quản';
const CLIENT_ID = '884167849252-m3fcgrtsu06h0cuhunnss020bveq705u.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file openid email';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

export interface DrivePointer {
  format: 'so-suc-khoe-tu-quan-pointer'; version: 1; vaultId: string;
  revision: number; parentRevision: number | null; updatedAt: string;
  snapshotId: string; snapshotHash: string;
}
export interface SyncMetadata {
  folderId: string; pointerId: string; revision: number; envelopeUpdatedAt: string;
  envelopeHash: string; lastSyncedAt: string;
}
export type SyncDecision = 'upload' | 'download' | 'conflict' | 'unchanged';

export function decideSync(localChanged: boolean, remoteChanged: boolean): SyncDecision {
  if (localChanged && remoteChanged) return 'conflict';
  if (localChanged) return 'upload';
  if (remoteChanged) return 'download';
  return 'unchanged';
}
export function parsePointer(text: string): DrivePointer {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('Con trỏ Drive không phải JSON hợp lệ.'); }
  if (!value || typeof value !== 'object') throw new Error('Con trỏ Drive không hợp lệ.');
  const p = value as Partial<DrivePointer>;
  if (p.format !== 'so-suc-khoe-tu-quan-pointer' || p.version !== 1 ||
      typeof p.vaultId !== 'string' || !/^[a-f0-9-]{16,64}$/i.test(p.vaultId) ||
      !Number.isSafeInteger(p.revision) || (p.revision ?? 0) < 1 ||
      !(p.parentRevision === null || (Number.isSafeInteger(p.parentRevision) && p.parentRevision! >= 1 && p.parentRevision! < p.revision!)) ||
      typeof p.updatedAt !== 'string' || !Number.isFinite(Date.parse(p.updatedAt)) ||
      typeof p.snapshotId !== 'string' || !/^[a-zA-Z0-9_-]{10,}$/.test(p.snapshotId) ||
      typeof p.snapshotHash !== 'string' || !/^[a-f0-9]{64}$/i.test(p.snapshotHash)) throw new Error('Con trỏ Drive thiếu trường hợp lệ hoặc chứa giá trị không an toàn.');
  return p as DrivePointer;
}
export async function hashText(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

let token: { value: string; expires: number } | null = null;
let tokenClient: { requestAccessToken: (options?: { prompt?: string; hint?: string }) => void } | null = null;
let tokenResolve: ((value: string) => void) | null = null;
let tokenReject: ((reason: Error) => void) | null = null;
declare global { interface Window { google?: { accounts?: { oauth2?: { initTokenClient: (config: object) => typeof tokenClient; revoke: (token: string, callback: () => void) => void } } } } }
function loadGIS(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-google-identity]');
    if (existing) { existing.addEventListener('load', () => resolve(), { once: true }); existing.addEventListener('error', () => reject(new Error('Không tải được Google Identity Services.')), { once: true }); return; }
    const script = document.createElement('script'); script.src = 'https://accounts.google.com/gsi/client'; script.async = true; script.defer = true; script.dataset.googleIdentity = 'true';
    script.onload = () => resolve(); script.onerror = () => reject(new Error('Không tải được Google Identity Services.')); document.head.append(script);
  });
}
export async function connectDrive(options: { prompt?: string; loginHint?: string; includeIdentityScopes?: boolean } = {}): Promise<string> {
  await loadGIS();
  if (!window.google?.accounts?.oauth2) throw new Error('Google Identity Services chưa sẵn sàng.');
  const scope = options.includeIdentityScopes === false ? 'https://www.googleapis.com/auth/drive.file' : SCOPE;
  tokenClient = window.google.accounts.oauth2.initTokenClient({ client_id: CLIENT_ID, scope, callback: (response: { access_token?: string; expires_in?: number; error?: string; scope?: string }) => {
    if (response.error || !response.access_token) { tokenReject?.(new Error('Google không cấp quyền truy cập Drive.')); return; }
    if (response.scope && !response.scope.split(' ').includes('https://www.googleapis.com/auth/drive.file')) { tokenReject?.(new Error('Chưa cấp quyền file Google Drive cho ứng dụng. Hãy kết nối lại và tick quyền Drive.')); return; }
    token = { value: response.access_token, expires: Date.now() + (response.expires_in ?? 3600) * 1000 }; tokenResolve?.(token.value); tokenResolve = null; tokenReject = null;
  } });
  await new Promise<void>((resolve, reject) => { tokenResolve = () => resolve(); tokenReject = reject; tokenClient!.requestAccessToken({ prompt: options.prompt ?? '', hint: options.loginHint }); });
  if (options.includeIdentityScopes === false && options.loginHint) return options.loginHint;
  const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${await authToken()}` } });
  if (!response.ok) throw new Error('Không đọc được email tài khoản Google đã kết nối.');
  const profile = await response.json() as { email?: string };
  if (!profile.email) throw new Error('Google không trả về email tài khoản.');
  return profile.email;
}
export function clearDriveToken() { token = null; }
export function disconnectDrive() { const old = token?.value; token = null; tokenClient = null; tokenResolve = null; tokenReject = null; if (old) window.google?.accounts?.oauth2?.revoke(old, () => undefined); }
export function hasDriveToken() { return Boolean(token && token.expires > Date.now() + 30000); }
async function authToken(): Promise<string> { if (!hasDriveToken()) throw new Error('Kết nối Google Drive đã hết hạn. Hãy kết nối lại.'); return token!.value; }
export async function driveError(response: Response, action = 'Google Drive'): Promise<Error> {
  let reason = '';
  let message = '';
  try {
    const body = await response.clone().json() as { error?: { message?: string; errors?: { reason?: string }[]; status?: string } };
    reason = body.error?.errors?.[0]?.reason ?? body.error?.status ?? '';
    message = body.error?.message ?? '';
  } catch { /* Google sometimes returns an empty body. */ }
  const detail = [reason, message].filter(Boolean).join(': ');
  const hint = response.status === 403
    ? ' Hãy bấm Kết nối Google Drive lại và tick quyền file Drive; nếu vẫn lỗi, kiểm tra Google Drive API còn bật trong project.'
    : '';
  return new Error(`${action} lỗi (${response.status})${detail ? ` — ${detail}` : ''}.${hint}`);
}
async function api(path: string, init: RequestInit = {}) {
  const response = await fetch(`${API}${path}`, { ...init, headers: { Authorization: `Bearer ${await authToken()}`, ...(init.headers ?? {}) } });
  if (!response.ok) throw await driveError(response);
  return response;
}
async function list(q: string, fields = 'files(id,name,mimeType)') {
  const response = await api(`/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(fields)}&pageSize=100`);
  return (await response.json() as { files: DriveFile[] }).files ?? [];
}
interface DriveFile { id: string; name: string; mimeType: string; }
async function createFile(metadata: object, content?: string) {
  const boundary = `sync_${crypto.randomUUID()}`;
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n${content === undefined ? `--${boundary}--` : `--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`}`;
  const response = await fetch(`${UPLOAD}?uploadType=multipart&fields=id,name,mimeType`, { method: 'POST', headers: { Authorization: `Bearer ${await authToken()}`, 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
  if (!response.ok) throw await driveError(response, 'Tải file lên Google Drive');
  return await response.json() as DriveFile;
}
async function updateFile(id: string, content: string) {
  const response = await fetch(`${UPLOAD}/${encodeURIComponent(id)}?uploadType=media`, { method: 'PATCH', headers: { Authorization: `Bearer ${await authToken()}`, 'Content-Type': 'application/json' }, body: content });
  if (!response.ok) throw await driveError(response, 'Cập nhật Google Drive');
}
async function readFile(id: string) { return await (await api(`/files/${encodeURIComponent(id)}?alt=media`)).text(); }
async function folder(): Promise<DriveFile> {
  const found = await list(`name='${DRIVE_FOLDER_NAME.replaceAll("'", "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  return found[0] ?? await createFile({ name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' });
}
export async function inspectDrive(): Promise<{ folderId: string; pointerId?: string; pointer?: DrivePointer; snapshot?: VaultEnvelope }> {
  const f = await folder();
  const pointers = await list(`'${f.id}' in parents and name='vault.json' and trashed=false`);
  if (!pointers.length) return { folderId: f.id };
  const pointerId = pointers[0].id; const pointer = parsePointer(await readFile(pointerId));
  const raw = await readFile(pointer.snapshotId);
  if (await hashText(raw) !== pointer.snapshotHash) throw new Error('Bản Drive không khớp mã kiểm tra; chưa tải dữ liệu về.');
  const parsed = JSON.parse(raw) as { format?: string; version?: number; envelope?: VaultEnvelope };
  if (parsed.format !== 'so-suc-khoe-tu-quan-drive-snapshot' || parsed.version !== 1 || parsed.envelope?.format !== 'so-suc-khoe-tu-quan-vault' || parsed.envelope.version !== 1) throw new Error('Snapshot Drive không đúng định dạng.');
  return { folderId: f.id, pointerId, pointer, snapshot: parsed.envelope };
}
export async function uploadSnapshot(envelope: VaultEnvelope, folderId: string, pointerId: string | undefined, current: DrivePointer | undefined): Promise<DrivePointer> {
  const snapshotText = JSON.stringify({ format: 'so-suc-khoe-tu-quan-drive-snapshot', version: 1, envelope });
  const hash = await hashText(snapshotText);
  const snapshots = await list(`'${folderId}' in parents and name='snapshots' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const snapshotsFolder = snapshots[0] ?? await createFile({ name: 'snapshots', mimeType: 'application/vnd.google-apps.folder', parents: [folderId] });
  const snapshot = await createFile({ name: `${crypto.randomUUID()}.json`, mimeType: 'application/json', parents: [snapshotsFolder.id] }, snapshotText);
  const pointer: DrivePointer = { format: 'so-suc-khoe-tu-quan-pointer', version: 1, vaultId: current?.vaultId ?? crypto.randomUUID(), revision: (current?.revision ?? 0) + 1, parentRevision: current?.revision ?? null, updatedAt: envelope.updatedAt, snapshotId: snapshot.id, snapshotHash: hash };
  const pointerText = JSON.stringify(pointer);
  if (pointerId) await updateFile(pointerId, pointerText); else await createFile({ name: 'vault.json', mimeType: 'application/json', parents: [folderId] }, pointerText);
  return pointer;
}

export async function uploadAttachmentBlob(encrypted: Uint8Array, folderId: string): Promise<string> {
  const dirs = await list(`'${folderId}' in parents and name='attachments' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const dir = dirs[0] ?? await createFile({ name: 'attachments', mimeType: 'application/vnd.google-apps.folder', parents: [folderId] });
  const boundary = `blob_${crypto.randomUUID()}`;
  const metadata = JSON.stringify({ name: `${crypto.randomUUID()}.bin`, mimeType: 'application/octet-stream', parents: [dir.id] });
  const prefix = new TextEncoder().encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`);
  const suffix = new TextEncoder().encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(prefix.length + encrypted.length + suffix.length); body.set(prefix); body.set(encrypted, prefix.length); body.set(suffix, prefix.length + encrypted.length);
  const response = await fetch(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', headers: { Authorization: `Bearer ${await authToken()}`, 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
  if (!response.ok) throw await driveError(response, 'Tải chứng từ lên Google Drive');
  return (await response.json() as { id: string }).id;
}
export async function downloadAttachmentBlob(id: string): Promise<Uint8Array> {
  return new Uint8Array(await (await api(`/files/${encodeURIComponent(id)}?alt=media`)).arrayBuffer());
}
