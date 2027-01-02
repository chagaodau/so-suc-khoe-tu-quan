import { describe, expect, it } from 'vitest';
import { buildGeminiRequest, mapGeminiFields, parseGeminiResponse, suggestGeminiMember, suggestGeminiMemberCandidates } from '../src/lib/gemini';
import type { Member } from '../src/types';

describe('Gemini document extraction helpers', () => {
  it('defensively parses fields and rejects malformed JSON', () => {
    const parsed = parseGeminiResponse({ candidates: [{ content: { parts: [{ text: JSON.stringify({ patientName: 'Nguyễn An', dateOfBirth: '1990-01-02', visitDate: 'not-a-date', medication: '1. Thuốc A\n2. Thuốc B', extra: 'ignored' }) }] } }] });
    expect(parsed.patientName).toBe('Nguyễn An');
    expect(parsed.dateOfBirth).toBe('1990-01-02');
    expect(parsed.visitDate).toBe('');
    expect(parsed.medication).toContain('2. Thuốc B');
    expect(() => parseGeminiResponse({ candidates: [{ content: { parts: [{ text: '{bad' }] } }] })).toThrow('JSON');
  });

  it('suggests a member by exact normalized name or birth date only', () => {
    const members = [{ id: 'm1', name: 'Nguyễn An', dateOfBirth: '1990-01-02' } as Member];
    expect(suggestGeminiMember({ patientName: 'nguyen an', dateOfBirth: '' }, members)).toBe('m1');
    expect(suggestGeminiMember({ patientName: '', dateOfBirth: '1990-01-02' }, members)).toBe('m1');
    expect(suggestGeminiMember({ patientName: 'An', dateOfBirth: '' }, members)).toBe('');
    expect(suggestGeminiMemberCandidates({ patientName: 'nguyen an', dateOfBirth: '' }, [...members, { ...members[0], id: 'm2' }])).toEqual(['m1', 'm2']);
    expect(suggestGeminiMember({ patientName: 'nguyen an', dateOfBirth: '' }, [...members, { ...members[0], id: 'm2' }])).toBe('');
  });

  it('maps extracted document fields to the form without using birth date as visit date', () => {
    const fields = parseGeminiResponse({ candidates: [{ content: { parts: [{ text: JSON.stringify({ patientName: 'Nguyễn An', dateOfBirth: '1990-01-02', documentType: 'Toa thuốc', visitDate: '2025-05-06', facility: 'Bệnh viện A', diagnosis: 'J06.9', medication: '1. Thuốc A', followUpDate: '2025-05-20' }) }] } }] });
    expect(mapGeminiFields(fields)).toEqual({ type: 'Toa thuốc', date: '2025-05-06', facility: 'Bệnh viện A', diagnosis: 'J06.9', medication: '1. Thuốc A', followUpDate: '2025-05-20' });
  });

  it('builds inline base64 JSON request and enforces attachment type and size', () => {
    const file = new File(['abc'], 'scan.png', { type: 'image/png' });
    const payload = buildGeminiRequest(file, 'YWJj');
    expect(payload.contents[0].parts[1]).toEqual({ inline_data: { mime_type: 'image/png', data: 'YWJj' } });
    expect(payload.generationConfig.responseMimeType).toBe('application/json');
    expect(() => buildGeminiRequest(new File(['x'], 'scan.txt', { type: 'text/plain' }), 'eA==')).toThrow('Chỉ hỗ trợ');
    const large = { name: 'large.pdf', type: 'application/pdf', size: 8 * 1024 * 1024 + 1 } as File;
    expect(() => buildGeminiRequest(large, 'eA==')).toThrow('8 MB');
  });
});
