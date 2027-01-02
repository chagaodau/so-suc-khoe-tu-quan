import { describe, expect, it } from 'vitest';
import { MutationQueue } from '../src/lib/mutationQueue';
import { createInitialData } from '../src/lib/sample';

const base = createInitialData('Cha', 'Nguyễn An');

describe('mutation queue', () => {
  it('applies consecutive functional mutations to the latest value', async () => {
    const queue = new MutationQueue(base);
    const first = queue.enqueue((current) => ({ ...current, reminders: [{ id: 'one', memberId: current.members[0].id, kind: 'other', title: 'Một', date: '2027-01-01' }] }));
    const second = queue.enqueue((current) => ({ ...current, reminders: [...(current.reminders ?? []), { id: 'two', memberId: current.members[0].id, kind: 'other', title: 'Hai', date: '2027-01-02' }] }));
    await Promise.all([first, second]);
    const result = await queue.enqueue((current) => current);
    expect(result.reminders?.map((item) => item.id)).toEqual(['one', 'two']);
  });

  it('keeps the queue usable after a failed mutation', async () => {
    const queue = new MutationQueue(base);
    await expect(queue.enqueue(() => { throw new Error('write failed'); })).rejects.toThrow('write failed');
    const result = await queue.enqueue((current) => ({ ...current, reminders: [] }));
    expect(result.reminders).toEqual([]);
  });
});
