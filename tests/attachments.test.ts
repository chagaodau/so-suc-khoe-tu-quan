import { describe, expect, it } from 'vitest';
import { mapAttachmentReference, pendingAttachments } from '../src/lib/attachments';
import { createInitialData } from '../src/lib/sample';

describe('attachment migration metadata', () => {
  it('plans legacy inline documents and pending references, then maps a Drive reference by document id', () => {
    const data = createInitialData('Cha', 'Nguyễn An');
    const base = { id: 'legacy', memberId: data.members[0].id, type: 'Xét nghiệm', date: '2026-01-01', facility: '', diagnosis: '', medication: '', followUpDate: '', needsReview: false, createdAt: '2026-01-01T00:00:00Z' };
    const docs = [
      { ...base, attachmentDataUrl: 'data:application/pdf;base64,AA==' },
      { ...base, id: 'pending', attachmentRef: { id: 'blob', mimeType: 'image/png', size: 1, checksum: 'a'.repeat(64), state: 'pending' as const } },
    ];
    const withDocs = { ...data, documents: docs };
    expect(pendingAttachments(withDocs).map((doc) => doc.id)).toEqual([docs[0].id, 'pending']);
    const mapped = mapAttachmentReference(withDocs, docs[0].id, { id: 'private-random-id', driveFileId: 'drive-id', mimeType: 'application/pdf', size: 1, checksum: 'b'.repeat(64), state: 'synced' });
    expect(mapped.documents[0].attachmentRef?.driveFileId).toBe('drive-id');
    expect(mapped.documents[1]).toEqual(docs[1]);
  });
});
