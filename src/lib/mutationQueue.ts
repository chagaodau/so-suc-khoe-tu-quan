import type { AppData, VaultEnvelope } from '../types';

export type DataMutation = AppData | ((current: AppData) => AppData);
export type EnvelopeMutation = VaultEnvelope | ((current: VaultEnvelope) => Promise<VaultEnvelope> | VaultEnvelope);

/** Serializes mutations and evaluates each one against the result of its predecessor. */
export class MutationQueue<T> {
  private current: T;
  private tail: Promise<void> = Promise.resolve();

  constructor(initial: T) {
    this.current = initial;
  }

  enqueue(mutation: (current: T) => Promise<T> | T, onCommit?: (value: T) => void): Promise<T> {
    const run = this.tail.then(async () => {
      const next = await mutation(this.current);
      this.current = next;
      onCommit?.(next);
      return next;
    });
    this.tail = run.then(() => undefined, () => undefined);
    return run;
  }

  setCurrent(value: T): void {
    this.current = value;
  }
}

export function resolveDataMutation(current: AppData, mutation: DataMutation): AppData {
  return typeof mutation === 'function' ? mutation(current) : mutation;
}

export function resolveEnvelopeMutation(current: VaultEnvelope, mutation: EnvelopeMutation): Promise<VaultEnvelope> {
  const next = typeof mutation === 'function' ? mutation(current) : mutation;
  return Promise.resolve(next);
}
