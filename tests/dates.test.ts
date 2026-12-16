import { describe, expect, it } from 'vitest';
import { addMonths, daysUntil, growthEligible } from '../src/lib/dates';
import { emptyGrowth } from '../src/lib/sample';
import type { Member } from '../src/types';

function member(dateOfBirth: string): Member {
  return { id: '1', name: 'Bé Mẫu', role: 'Con gái', dateOfBirth, growth: emptyGrowth() };
}

describe('date and growth rules', () => {
  it('adds months without timezone drift and clamps month ends', () => {
    expect(addMonths('2026-10-15', 3)).toBe('2027-01-15');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });

  it('calculates reminder distance by local calendar day', () => {
    expect(daysUntil('2026-12-20', new Date(2026, 11, 16, 23, 59))).toBe(4);
  });

  it('keeps growth tracking logic within the agreed age range', () => {
    const now = new Date(2026, 11, 16);
    expect(growthEligible({ ...member('2010-12-16') })).toBe(true);
    expect(growthEligible({ ...member('2009-12-16') })).toBe(false);
    expect(now.getFullYear()).toBe(2026);
  });
});
