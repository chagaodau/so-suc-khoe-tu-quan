import type { GrowthFrequency, Member } from '../types';

export function todayIso(): string {
  const now = new Date();
  return toIsoDate(now);
}

export function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseIsoDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDate(value: string): string {
  const date = parseIsoDate(value);
  if (!date) return 'Chưa có ngày';
  return new Intl.DateTimeFormat('vi-VN').format(date);
}

export function daysUntil(value: string, from = new Date()): number | null {
  const target = parseIsoDate(value);
  if (!target) return null;
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  return Math.round((target.getTime() - start.getTime()) / 86_400_000);
}

export function addMonths(value: string, months: number): string {
  const date = parseIsoDate(value) ?? new Date();
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + months);
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, lastDay));
  return toIsoDate(date);
}

export function ageInYears(dateOfBirth: string, from = new Date()): number | null {
  const birth = parseIsoDate(dateOfBirth);
  if (!birth) return null;
  let age = from.getFullYear() - birth.getFullYear();
  const birthdayPassed = from.getMonth() > birth.getMonth()
    || (from.getMonth() === birth.getMonth() && from.getDate() >= birth.getDate());
  if (!birthdayPassed) age -= 1;
  return age;
}

export function growthEligible(member: Member): boolean {
  const age = ageInYears(member.dateOfBirth);
  return age !== null && age >= 0 && age <= 16;
}

export function nextGrowthDate(member: Member): string | null {
  if (!member.growth.enabled || !growthEligible(member)) return null;
  const measurements = [...member.growth.measurements].sort((a, b) => b.date.localeCompare(a.date));
  if (!measurements[0]) return todayIso();
  return addMonths(measurements[0].date, member.growth.frequencyMonths as GrowthFrequency);
}
