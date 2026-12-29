import { describe, expect, it } from 'vitest';
import { parseMedicalText } from '../src/lib/ocr';
import type { Member } from '../src/types';

const members: Member[] = [{ id: 'm1', name: 'Nguyễn Thị An', role: 'Mẹ', dateOfBirth: '1988-04-12', growth: { enabled: false, frequencyMonths: 6, measurements: [] } }];

describe('Vietnamese medical OCR parser', () => {
  it('parses a prescription', () => {
    const parsed = parseMedicalText('ĐƠN THUỐC\nHọ tên: Nguyễn Thị An\nBệnh viện: Bệnh viện An Bình\nChẩn đoán: Viêm họng\nThuốc: Paracetamol 500mg\nNgày khám: 12/06/2026', members);
    expect(parsed).toMatchObject({ memberId: 'm1', type: 'Toa thuốc', facility: 'Bệnh viện An Bình', diagnosis: 'Viêm họng', medication: 'Paracetamol 500mg', date: '2026-06-12' });
  });

  it('parses a lab result and Vietnamese long date', () => {
    const parsed = parseMedicalText('PHIẾU XÉT NGHIỆM\nCơ sở y tế: Trung tâm Y tế\nKết luận: Chỉ số trong giới hạn\nNgày xét nghiệm: ngày 8 tháng 7 năm 2026');
    expect(parsed).toMatchObject({ type: 'Xét nghiệm', facility: 'Trung tâm Y tế', diagnosis: 'Chỉ số trong giới hạn', date: '2026-07-08' });
  });

  it('separates follow-up and visit dates', () => {
    const parsed = parseMedicalText('Phiếu khám bệnh\nNgày khám: 03/02/2026\nHẹn tái khám: 17/02/2026');
    expect(parsed.date).toBe('2026-02-03');
    expect(parsed.followUpDate).toBe('2026-02-17');
  });

  it('does not treat date of birth as a visit date', () => {
    const parsed = parseMedicalText('Phiếu khám\nHọ tên: Nguyễn Thị An\nNgày sinh: 12/04/1988\nNgày khám: 12/04/2026', members);
    expect(parsed.memberId).toBe('m1');
    expect(parsed.date).toBe('2026-04-12');
  });

  it('matches normalized names and avoids assigning on no match', () => {
    expect(parseMedicalText('Ho ten: Nguyen Thi An', members).memberId).toBe('m1');
    expect(parseMedicalText('Ngay sinh: 12/04/1988', members).memberId).toBe('m1');
    expect(parseMedicalText('Ho ten: Tran Van Binh', members).memberId).toBeUndefined();
  });
});
