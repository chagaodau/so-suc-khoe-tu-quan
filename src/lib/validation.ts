import type { AppData, GrowthMeasurement, ManualReminder, Member } from '../types';
import { parseIsoDate } from './dates';

export interface ValidationIssue { path: string; message: string }

export function validateIsoDate(value: unknown, field = 'Ngày'): string | null {
  if (typeof value !== 'string' || !parseIsoDate(value)) return `${field} phải là ngày hợp lệ theo dạng YYYY-MM-DD.`;
  return null;
}

function issue(issues: ValidationIssue[], path: string, message: string) { issues.push({ path, message }); }
function validateMeasurement(value: GrowthMeasurement, path: string, issues: ValidationIssue[]) {
  const dateError = validateIsoDate(value.date, 'Ngày đo');
  if (dateError) issue(issues, `${path}.date`, dateError);
  if (!Number.isFinite(value.weightKg) || value.weightKg <= 0 || value.weightKg > 500) issue(issues, `${path}.weightKg`, 'Cân nặng phải lớn hơn 0 và không quá 500 kg.');
  if (!Number.isFinite(value.heightCm) || value.heightCm <= 0 || value.heightCm > 300) issue(issues, `${path}.heightCm`, 'Chiều cao phải lớn hơn 0 và không quá 300 cm.');
}
function validateMember(member: Member, index: number, issues: ValidationIssue[]) {
  if (!member.id || !member.name.trim()) issue(issues, `members[${index}]`, 'Thành viên phải có mã và họ tên.');
  if (member.dateOfBirth) {
    const dateError = validateIsoDate(member.dateOfBirth, 'Ngày sinh');
    if (dateError) issue(issues, `members[${index}].dateOfBirth`, dateError);
    else if (new Date(`${member.dateOfBirth}T00:00:00Z`) > new Date()) issue(issues, `members[${index}].dateOfBirth`, 'Ngày sinh không được ở tương lai.');
  }
  if (!member.growth || !Array.isArray(member.growth.measurements)) issue(issues, `members[${index}].growth`, 'Dữ liệu cân đo không hợp lệ.');
  else member.growth.measurements.forEach((measurement, measurementIndex) => validateMeasurement(measurement, `members[${index}].growth.measurements[${measurementIndex}]`, issues));
}
function validateReminder(reminder: ManualReminder, index: number, memberIds: Set<string>, issues: ValidationIssue[]) {
  if (!reminder.id || !memberIds.has(reminder.memberId)) issue(issues, `reminders[${index}]`, 'Lịch nhắc phải thuộc một thành viên hợp lệ.');
  const dateError = validateIsoDate(reminder.date, 'Ngày lịch nhắc');
  if (dateError) issue(issues, `reminders[${index}].date`, dateError);
  if (reminder.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(reminder.time)) issue(issues, `reminders[${index}].time`, 'Giờ lịch nhắc không hợp lệ.');
  if (reminder.remindBeforeMinutes !== undefined && (!Number.isFinite(reminder.remindBeforeMinutes) || reminder.remindBeforeMinutes < 0)) issue(issues, `reminders[${index}].remindBeforeMinutes`, 'Thời gian nhắc trước không hợp lệ.');
}

export function collectAppDataIssues(data: AppData): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (data.version !== 1 || !data.createdAt || !Array.isArray(data.members) || !Array.isArray(data.documents)) issue(issues, 'data', 'Dữ liệu Sổ không đúng cấu trúc phiên bản được hỗ trợ.');
  const memberIds = new Set<string>();
  data.members?.forEach((member, index) => { if (memberIds.has(member.id)) issue(issues, `members[${index}].id`, 'Mã thành viên bị trùng.'); memberIds.add(member.id); validateMember(member, index, issues); });
  data.documents?.forEach((doc, index) => {
    if (!doc.id || (doc.memberId !== '' && !memberIds.has(doc.memberId))) issue(issues, `documents[${index}]`, 'Chứng từ phải thuộc một thành viên hợp lệ hoặc để trống để Chưa phân loại.');
    const visitError = validateIsoDate(doc.date, 'Ngày khám'); if (visitError) issue(issues, `documents[${index}].date`, visitError);
    if (doc.followUpDate) { const followError = validateIsoDate(doc.followUpDate, 'Ngày tái khám'); if (followError) issue(issues, `documents[${index}].followUpDate`, followError); }
  });
  data.reminders?.forEach((reminder, index) => validateReminder(reminder, index, memberIds, issues));
  if (!data.settings || !['local', 'google-drive', 'onedrive'].includes(data.settings.storageProvider)) issue(issues, 'settings', 'Cài đặt nơi lưu không hợp lệ.');
  return issues;
}

export function assertValidAppData(data: AppData): AppData {
  const issues = collectAppDataIssues(data);
  if (issues.length) throw new Error(`Dữ liệu Sổ bị hỏng, chưa ghi đè dữ liệu trên thiết bị: ${issues[0].path} — ${issues[0].message}`);
  return data;
}
