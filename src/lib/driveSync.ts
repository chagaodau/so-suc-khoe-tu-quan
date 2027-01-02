import type { VaultEnvelope } from '../types';

export const DRIVE_FOLDER_NAME = 'Sổ Sức Khỏe Tự Quản';
const CLIENT_ID = '884167849252-m3fcgrtsu06h0cuhunnss020bveq705u.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file openid email';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const IDENTITY_PROPERTY = 'so-suc-khoe-tu-quan-vault-id';

export interface DrivePointer {
  format: 'so-suc-khoe-tu-quan-pointer'; version: 1; vaultId: string;
  revision: number; parentRevision: number | null; updatedAt: string;
  snapshotId: string; snapshotHash: string;
}
export interface SyncMetadata {
  folderId: string; pointerId: string; revision: number; envelopeUpdatedAt: string;
  envelopeHash: string; lastSyncedAt: string; vaultId?: string;
}
export type SyncDecision = 'upload' | 'download' | 'conflict' | 'unchanged';

export class DriveConflictError extends Error {
  readonly snapshotId?: string;
  readonly actual?: DrivePointer;
  constructor(message: string, snapshotId?: string, actual?: DrivePointer) {
    super(message); this.name = 'DriveConflictError'; this.snapshotId = snapshotId; this.actual = actual;
  }
}
export class DriveIdentityError extends Error {
  constructor(message: string) { super(message); this.name = 'DriveIdentityError'; }
}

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
let request: typeof fetch = (...args) => globalThis.fetch(...args);

/** Minimal seam for integration tests; production always uses the browser fetch and GIS token. */
export function setDriveTestDependencies(dependencies: { fetch?: typeof fetch; token?: string } = {}) {
  request = dependencies.fetch ?? ((...args) => globalThis.fetch(...args));
  token = dependencies.token ? { value: dependencies.token, expires: Date.now() + 3600000 } : null;
}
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
  let reason = ''; let message = '';
  try { const body = await response.clone().json() as { error?: { message?: string; errors?: { reason?: string }[]; status?: string } }; reason = body.error?.errors?.[0]?.reason ?? body.error?.status ?? ''; message = body.error?.message ?? ''; } catch { /* Google sometimes returns an empty body. */ }
  const detail = [reason, message].filter(Boolean).join(': ');
  const hint = response.status === 403 ? ' Hãy bấm Kết nối Google Drive lại và tick quyền file Drive; nếu vẫn lỗi, kiểm tra Google Drive API còn bật trong project.' : '';
  return new Error(`${action} lỗi (${response.status})${detail ? ` — ${detail}` : ''}.${hint}`);
}
async function api(path: string, init: RequestInit = {}) {
  const response = await request(`${API}${path}`, { ...init, headers: { Authorization: `Bearer ${await authToken()}`, ...(init.headers ?? {}) } });
  if (!response.ok) throw await driveError(response);
  return response;
}
interface DriveFile { id: string; name: string; mimeType: string; appProperties?: Record<string, string>; parents?: string[]; }
async function list(q: string, fields = 'files(id,name,mimeType,appProperties,parents)') {
  const response = await api(`/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(fields)}&pageSize=100`);
  return (await response.json() as { files: DriveFile[] }).files ?? [];
}
async function getFile(id: string) {
  return await (await api(`/files/${encodeURIComponent(id)}?fields=id,name,mimeType,appProperties,parents`)).json() as DriveFile;
}
async function createFile(metadata: object, content?: string) {
  const boundary = `sync_${crypto.randomUUID()}`;
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n${content === undefined ? `--${boundary}--` : `--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`}`;
  const response = await request(`${UPLOAD}?uploadType=multipart&fields=id,name,mimeType,appProperties`, { method: 'POST', headers: { Authorization: `Bearer ${await authToken()}`, 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
  if (!response.ok) throw await driveError(response, 'Tải file lên Google Drive');
  return await response.json() as DriveFile;
}
async function updateFile(id: string, content: string, expectedEtag?: string) {
  const headers: Record<string, string> = { Authorization: `Bearer ${await authToken()}`, 'Content-Type': 'application/json' };
  if (expectedEtag) headers['If-Match'] = expectedEtag;
  const response = await request(`${UPLOAD}/${encodeURIComponent(id)}?uploadType=media`, { method: 'PATCH', headers, body: content });
  if (response.status === 412) throw new DriveConflictError('Drive đã thay đổi trước khi ghi con trỏ; bản mới được giữ làm nhánh chưa chọn.');
  if (!response.ok) throw await driveError(response, 'Cập nhật Google Drive');
}
async function readFile(id: string) { return await (await api(`/files/${encodeURIComponent(id)}?alt=media`)).text(); }
async function readFileForCas(id: string): Promise<{ text: string; etag?: string }> {
  const response = await api(`/files/${encodeURIComponent(id)}?alt=media`);
  return { text: await response.text(), etag: response.headers.get('etag') ?? undefined };
}
function identityOf(file: DriveFile | undefined): string | undefined { return file?.appProperties?.[IDENTITY_PROPERTY]; }

async function folder(identity: { folderId?: string; vaultId?: string } = {}): Promise<{ file: DriveFile; vaultId: string }> {
  if (identity.folderId) {
    const file = await getFile(identity.folderId);
    if (file.mimeType !== 'application/vnd.google-apps.folder' || file.name !== DRIVE_FOLDER_NAME) throw new DriveIdentityError('Thư mục Drive đã lưu không còn đúng thư mục của Sổ Sức Khỏe.');
    return { file, vaultId: identityOf(file) ?? identity.vaultId ?? '' };
  }
  const found = await list(`name='${DRIVE_FOLDER_NAME.replaceAll("'", "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const identified = identity.vaultId ? found.filter((candidate) => identityOf(candidate) === identity.vaultId) : found;
  if (identified.length > 1) throw new DriveIdentityError('Có nhiều thư mục Sổ Sức Khỏe cùng tên trên Google Drive; hãy giữ một thư mục hoặc chọn đúng thư mục trước khi đồng bộ.');
  if (identified.length === 1) return { file: identified[0], vaultId: identityOf(identified[0]) ?? identity.vaultId ?? '' };
  if (found.length === 1 && !identityOf(found[0])) return { file: found[0], vaultId: identity.vaultId ?? '' };
  if (found.length > 0) throw new DriveIdentityError('Không phân biệt được các thư mục Sổ Sức Khỏe cùng tên trên Google Drive; ứng dụng không tự chọn.');
  const vaultId = identity.vaultId ?? crypto.randomUUID();
  return { file: await createFile({ name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder', appProperties: { [IDENTITY_PROPERTY]: vaultId } }), vaultId };
}

async function pointerInFolder(folderId: string, preferredId?: string, vaultId?: string): Promise<{ file?: DriveFile; pointer?: DrivePointer }> {
  if (preferredId) {
    const file = await getFile(preferredId);
    if (file.name !== 'vault.json' || !file.parents?.includes(folderId)) throw new DriveIdentityError('Con trỏ Drive đã lưu không còn thuộc thư mục Sổ Sức Khỏe.');
    return { file, pointer: parsePointer(await readFile(file.id)) };
  }
  const found = await list(`'${folderId}' in parents and name='vault.json' and trashed=false`);
  const identified = vaultId ? found.filter((candidate) => identityOf(candidate) === vaultId) : found;
  // A legacy vault.json has no appProperties. Never fall back to a pointer with another identity.
  const legacy = vaultId ? found.filter((candidate) => !identityOf(candidate)) : found;
  const candidates = identified.length ? identified : (vaultId && legacy.length === 1 ? legacy : found);
  if (vaultId && !identified.length && found.some((candidate) => identityOf(candidate))) throw new DriveIdentityError('Con trỏ vault.json không thuộc kho Drive đã lưu; ứng dụng không tự chọn.');
  if (candidates.length > 1) throw new DriveIdentityError('Có nhiều con trỏ vault.json trong thư mục Sổ Sức Khỏe; ứng dụng không tự chọn.');
  if (candidates.length === 1) {
    const file = candidates[0];
    return { file, pointer: parsePointer(await readFile(file.id)) };
  }
  if (found.length === 1 && !identityOf(found[0])) {
    const file = found[0];
    return { file, pointer: parsePointer(await readFile(file.id)) };
  }
  if (found.length > 0) throw new DriveIdentityError('Không phân biệt được các con trỏ vault.json trên Google Drive; ứng dụng không tự chọn.');
  return {};
}

export async function inspectDrive(identity: { folderId?: string; pointerId?: string; vaultId?: string } = {}): Promise<{ folderId: string; pointerId?: string; pointer?: DrivePointer; snapshot?: VaultEnvelope; vaultId?: string }> {
  const f = await folder(identity);
  const selected = await pointerInFolder(f.file.id, identity.pointerId, f.vaultId || identity.vaultId);
  if (!selected.file || !selected.pointer) return { folderId: f.file.id, vaultId: f.vaultId || undefined };
  const raw = await readFile(selected.pointer.snapshotId);
  if (await hashText(raw) !== selected.pointer.snapshotHash) throw new Error('Bản Drive không khớp mã kiểm tra; chưa tải dữ liệu về.');
  const parsed = JSON.parse(raw) as { format?: string; version?: number; envelope?: VaultEnvelope };
  if (parsed.format !== 'so-suc-khoe-tu-quan-drive-snapshot' || parsed.version !== 1 || parsed.envelope?.format !== 'so-suc-khoe-tu-quan-vault' || parsed.envelope.version !== 1) throw new Error('Snapshot Drive không đúng định dạng.');
  if (f.vaultId && f.vaultId !== selected.pointer.vaultId) throw new DriveIdentityError('Thư mục và con trỏ Drive thuộc hai kho khác nhau; chưa đồng bộ.');
  return { folderId: f.file.id, pointerId: selected.file.id, pointer: selected.pointer, snapshot: parsed.envelope, vaultId: selected.pointer.vaultId || f.vaultId || undefined };
}

function sameExpectedPointer(actual: DrivePointer, expected: DrivePointer): boolean {
  return actual.vaultId === expected.vaultId && actual.revision === expected.revision && actual.parentRevision === expected.parentRevision;
}

export async function uploadSnapshot(envelope: VaultEnvelope, folderId: string, pointerId: string | undefined, current: DrivePointer | undefined): Promise<DrivePointer> {
  const snapshotText = JSON.stringify({ format: 'so-suc-khoe-tu-quan-drive-snapshot', version: 1, envelope });
  const hash = await hashText(snapshotText);
  const snapshots = await list(`'${folderId}' in parents and name='snapshots' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  if (snapshots.length > 1) throw new DriveIdentityError('Có nhiều thư mục snapshots trong Sổ Sức Khỏe; ứng dụng không tự chọn.');
  const snapshotsFolder = snapshots[0] ?? await createFile({ name: 'snapshots', mimeType: 'application/vnd.google-apps.folder', parents: [folderId] });
  const snapshot = await createFile({ name: `${crypto.randomUUID()}.json`, mimeType: 'application/json', parents: [snapshotsFolder.id] }, snapshotText);
  const pointer: DrivePointer = { format: 'so-suc-khoe-tu-quan-pointer', version: 1, vaultId: current?.vaultId ?? crypto.randomUUID(), revision: (current?.revision ?? 0) + 1, parentRevision: current?.revision ?? null, updatedAt: envelope.updatedAt, snapshotId: snapshot.id, snapshotHash: hash };
  const pointerText = JSON.stringify(pointer);

  if (pointerId) {
    const freshRead = await readFileForCas(pointerId);
    const fresh = parsePointer(freshRead.text);
    if (!current || !sameExpectedPointer(fresh, current)) throw new DriveConflictError('Drive đã thay đổi trong lúc tạo bản mới. Bản mới được giữ làm nhánh chưa chọn; hãy tải lại trạng thái rồi chọn phiên bản.', snapshot.id, fresh);
    // Drive may omit ETag on alt=media. Pointer comparison is still useful as a
    // fallback, but the remaining read/PATCH window is not an atomic CAS.
    await updateFile(pointerId, pointerText, freshRead.etag);
    const verified = parsePointer((await readFileForCas(pointerId)).text);
    if (verified.snapshotId !== pointer.snapshotId || verified.snapshotHash !== pointer.snapshotHash || verified.revision !== pointer.revision) throw new DriveConflictError('Không xác minh được con trỏ Drive sau khi ghi; chưa đánh dấu đồng bộ thành công.', snapshot.id, verified);
  } else {
    const existing = await pointerInFolder(folderId);
    if (existing.pointer || existing.file) throw new DriveConflictError('Drive vừa xuất hiện một con trỏ mới. Bản mới được giữ làm nhánh chưa chọn; chưa ghi đè.', snapshot.id, existing.pointer);
    const created = await createFile({ name: 'vault.json', mimeType: 'application/json', parents: [folderId], appProperties: { [IDENTITY_PROPERTY]: pointer.vaultId } }, pointerText);
    const observed = await pointerInFolder(folderId);
    if (!observed.file || observed.file.id !== created.id || !observed.pointer || observed.pointer.snapshotId !== pointer.snapshotId) {
      throw new DriveConflictError('Drive vừa xuất hiện một con trỏ cạnh tranh sau khi tạo. Bản mới được giữ làm nhánh chưa chọn.', snapshot.id, observed.pointer);
    }
  }
  return pointer;
}

export async function uploadAttachmentBlob(encrypted: Uint8Array, folderId: string): Promise<string> {
  const dirs = await list(`'${folderId}' in parents and name='attachments' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  if (dirs.length > 1) throw new DriveIdentityError('Có nhiều thư mục attachments trong Sổ Sức Khỏe; ứng dụng không tự chọn.');
  const dir = dirs[0] ?? await createFile({ name: 'attachments', mimeType: 'application/vnd.google-apps.folder', parents: [folderId] });
  const boundary = `blob_${crypto.randomUUID()}`;
  const metadata = JSON.stringify({ name: `${crypto.randomUUID()}.bin`, mimeType: 'application/octet-stream', parents: [dir.id] });
  const prefix = new TextEncoder().encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`);
  const suffix = new TextEncoder().encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(prefix.length + encrypted.length + suffix.length); body.set(prefix); body.set(encrypted, prefix.length); body.set(suffix, prefix.length + encrypted.length);
  const response = await request(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', headers: { Authorization: `Bearer ${await authToken()}`, 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
  if (!response.ok) throw await driveError(response, 'Tải chứng từ lên Google Drive');
  return (await response.json() as { id: string }).id;
}
export async function downloadAttachmentBlob(id: string): Promise<Uint8Array> {
  return new Uint8Array(await (await api(`/files/${encodeURIComponent(id)}?alt=media`)).arrayBuffer());
}
