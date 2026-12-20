/**
 * Serialises operations that drop and re-create the immutability / append-only
 * triggers (`DROP TRIGGER` implicitly commits in MySQL). Two such operations
 * must never interleave, or one could re-create a trigger while the other is
 * still relying on it being dropped — e.g. a database clear deleting invoices
 * while a user purge is mid-flight, or vice versa.
 */
let queue: Promise<unknown> = Promise.resolve();

export function withTriggerLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
