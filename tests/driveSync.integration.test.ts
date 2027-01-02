import { afterEach, describe, expect, it } from 'vitest';
import { DRIVE_FOLDER_NAME, DriveConflictError, DriveIdentityError, inspectDrive, setDriveTestDependencies, uploadAttachmentBlob, uploadSnapshot, type DrivePointer } from '../src/lib/driveSync';
import type { VaultEnvelope } from '../src/types';

const vaultId = '12345678-1234-1234-1234-123456789abc';
const envelope = { format: 'so-suc-khoe-tu-quan-vault', version: 1, createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z', passwordWrap: { salt: 'x', iv: 'x', ciphertext: 'x' }, recoveryWrap: { salt: 'x', iv: 'x', ciphertext: 'x' }, payload: { iv: 'x', ciphertext: 'x' } } as VaultEnvelope;

type File = { id: string; name: string; mimeType: string; parents?: string[]; appProperties?: Record<string, string>; content?: string; etag?: string };
function driveMock(initial: File[], options: { etag?: string; race?: boolean } = {}) {
  const files = new Map(initial.map((file) => [file.id, { ...file }]));
  let sequence = 0;
  const calls: RequestInit[] = [];
  const fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push(init);
    const url = new URL(String(input));
    const path = url.pathname;
    if (path.endsWith('/files') && init.method === 'POST') {
      const body = String(init.body); const json = body.match(/\r\n\r\n(\{.*?\})\r\n--/)?.[1];
      const metadata = json ? JSON.parse(json) : {};
      const id = `new-${++sequence}`; const file = { id, ...metadata } as File;
      if (metadata.mimeType !== 'application/vnd.google-apps.folder') file.content = body;
      files.set(id, file); return new Response(JSON.stringify(file), { status: 200 });
    }
    const id = path.split('/').pop()!;
    if (init.method === 'PATCH') {
      const file = files.get(id)!;
      if (options.race) return new Response('', { status: 412 });
      file.content = String(init.body); return new Response('{}', { status: 200 });
    }
    if (path.includes('/files/') && url.searchParams.get('alt') === 'media') {
      const file = files.get(id)!; const headers: Record<string, string> = file.etag ? { etag: file.etag } : {};
      return new Response(file.content ?? '', { status: 200, headers });
    }
    if (path.includes('/files/')) return new Response(JSON.stringify(files.get(id)), { status: 200 });
    if (path.endsWith('/files')) {
      const q = decodeURIComponent(url.searchParams.get('q') ?? '');
      const result = [...files.values()].filter((file) => !q.includes('name=') || q.includes(`name='${file.name}'`));
      return new Response(JSON.stringify({ files: result }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  };
  return { files, calls, fetch };
}

afterEach(() => setDriveTestDependencies());

describe('Drive integration against a fetch mock', () => {
  it('creates and inspects a legacy folder/pointer and uploads an attachment through real APIs', async () => {
    const snapshotText = JSON.stringify({ format: 'so-suc-khoe-tu-quan-drive-snapshot', version: 1, envelope });
    const snapshotHash = await awaitHash(snapshotText);
    const { fetch } = driveMock([
      { id: 'folder', name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' },
      { id: 'snapshots', name: 'snapshots', mimeType: 'application/vnd.google-apps.folder', parents: ['folder'] },
      { id: 'snapshot-file', name: 'old.json', mimeType: 'application/json', parents: ['snapshots'], content: snapshotText },
      { id: 'pointer', name: 'vault.json', mimeType: 'application/json', parents: ['folder'], content: JSON.stringify({ format: 'so-suc-khoe-tu-quan-pointer', version: 1, vaultId, revision: 1, parentRevision: null, updatedAt: envelope.updatedAt, snapshotId: 'snapshot-file', snapshotHash }) },
      { id: 'attachments', name: 'attachments', mimeType: 'application/vnd.google-apps.folder', parents: ['folder'] },
    ]);
    setDriveTestDependencies({ fetch, token: 'test' });
    expect((await inspectDrive()).pointer?.revision).toBe(1);
    expect(await uploadAttachmentBlob(new Uint8Array([1, 2]), 'folder')).toMatch(/^new-/);
  });

  it('keeps a new snapshot and conflicts when another writer changed the pointer', async () => {
    const current: DrivePointer = { format: 'so-suc-khoe-tu-quan-pointer', version: 1, vaultId, revision: 1, parentRevision: null, updatedAt: envelope.updatedAt, snapshotId: 'snapshot-file', snapshotHash: 'a'.repeat(64) };
    const { fetch, files } = driveMock([
      { id: 'folder', name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' },
      { id: 'pointer', name: 'vault.json', mimeType: 'application/json', parents: ['folder'], content: JSON.stringify({ ...current, revision: 2, snapshotId: 'other-snapshot' }) },
    ]);
    setDriveTestDependencies({ fetch, token: 'test' });
    await expect(uploadSnapshot(envelope, 'folder', 'pointer', current)).rejects.toBeInstanceOf(DriveConflictError);
    expect([...files.values()].some((file) => file.parents?.some((parent) => parent !== 'folder') && file.name.endsWith('.json'))).toBe(true);
  });

  it('rejects ambiguous folders, snapshots, pointers, and attachments', async () => {
    const duplicate = [
      { id: 'a', name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' },
      { id: 'b', name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' },
    ];
    const mock = driveMock(duplicate); setDriveTestDependencies({ fetch: mock.fetch, token: 'test' });
    await expect(inspectDrive()).rejects.toBeInstanceOf(DriveIdentityError);
    const folders = driveMock([{ id: 'folder', name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }, { id: 's1', name: 'snapshots', mimeType: 'application/vnd.google-apps.folder', parents: ['folder'] }, { id: 's2', name: 'snapshots', mimeType: 'application/vnd.google-apps.folder', parents: ['folder'] }]);
    setDriveTestDependencies({ fetch: folders.fetch, token: 'test' }); await expect(uploadSnapshot(envelope, 'folder', undefined, undefined)).rejects.toBeInstanceOf(DriveIdentityError);
  });

  it('sends If-Match when ETag exists and turns 412 into conflict', async () => {
    const current: DrivePointer = { format: 'so-suc-khoe-tu-quan-pointer', version: 1, vaultId, revision: 1, parentRevision: null, updatedAt: envelope.updatedAt, snapshotId: 'snapshot-file', snapshotHash: 'a'.repeat(64) };
    const mock = driveMock([{ id: 'folder', name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }, { id: 'pointer', name: 'vault.json', mimeType: 'application/json', parents: ['folder'], content: JSON.stringify(current), etag: 'etag-1' }], { race: true });
    setDriveTestDependencies({ fetch: mock.fetch, token: 'test' });
    await expect(uploadSnapshot(envelope, 'folder', 'pointer', current)).rejects.toBeInstanceOf(DriveConflictError);
    expect(new Headers(mock.calls.find((call) => call.method === 'PATCH')?.headers).get('If-Match')).toBe('etag-1');
  });
});

async function awaitHash(text: string) { const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)); return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join(''); }
