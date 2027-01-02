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

  it('parses an anonymized two-page prescription layout', () => {
    const parsed = parseMedicalText(`PHÒNG KHÁM ĐA KHOA MINH TÂM     Phòng: P8
Địa chỉ: 123 Đường Mẫu, Quận 1
Điện thoại: 028 1234 5678
ĐƠN THUỐC (BHYT)
Họ Tên: Nguyễn Thị An
Tuổi: 36
Mạch: 80 lần/phút
Địa chỉ: Quận 1
Thẻ BHYT hết hạn: 31/12/2024
CĐXĐ: Viêm họng cấp
J02.9 - Viêm họng cấp, không đặc hiệu
K21.9 - Trào ngược dạ dày thực quản
1. Paracetamol 500mg - viên
Số lượng: 10
Ngày uống 2 lần, mỗi lần 1 viên
2. Thuốc B 10mg - viên
Số lượng: 14
3. Thuốc C - gói
Số lượng: 6
4. Thuốc D - viên
Số lượng: 10
5. Thuốc E - viên
Số lượng: 10
6. Omeprazole 20mg - viên
Số lượng: 14
Ngày uống trước ăn sáng
Cộng khoản: 6
Ngày tái khám: Chủ nhật Ngày 18/08/2024
Ngày 19 tháng 07 năm 2024
BÁC SĨ ĐIỀU TRỊ`);
    expect(parsed).toMatchObject({
      type: 'Toa thuốc', facility: 'PHÒNG KHÁM ĐA KHOA MINH TÂM', date: '2024-07-19',
      followUpDate: '2024-08-18',
    });
    expect(parsed.diagnosis).toContain('J02.9');
    expect(parsed.diagnosis).toContain('K21.9');
    expect(parsed.medication).toContain('1. Paracetamol 500mg');
    expect(parsed.medication).toContain('6. Omeprazole 20mg');
    expect(parsed.medication).not.toContain('Cộng khoản');
  });

  it('does not treat date of birth as a visit date', () => {
    const parsed = parseMedicalText('Phiếu khám\nHọ tên: Nguyễn Thị An\nNgày sinh: 12/04/1988\nNgày khám: 12/04/2026', members);
    expect(parsed.memberId).toBe('m1');
    expect(parsed.date).toBe('2026-04-12');
  });

  it('does not auto-assign when more than one member matches', () => {
    const duplicate = [...members, { ...members[0], id: 'm2' }];
    const parsed = parseMedicalText('Ho ten: Nguyen Thi An', duplicate);
    expect(parsed.memberId).toBeUndefined();
    expect(parsed.memberCandidates).toEqual(['m1', 'm2']);
  });

  it('matches normalized names and avoids assigning on no match', () => {
    expect(parseMedicalText('Ho ten: Nguyen Thi An', members).memberId).toBe('m1');
    expect(parseMedicalText('Ngay sinh: 12/04/1988', members).memberId).toBe('m1');
    expect(parseMedicalText('Ho ten: Tran Van Binh', members).memberId).toBeUndefined();
  });
});
