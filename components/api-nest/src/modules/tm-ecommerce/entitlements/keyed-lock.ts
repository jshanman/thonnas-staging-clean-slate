// @intent Run tasks for one key one after the other (the same key never overlaps; different keys do). In-process only: it removes the lost update between two
// events of one user handled by one process; across processes the per-source keys and the derived read (commerce-projection.ts) are what keep the data right.

export class KeyedLock {
  private readonly tails = new Map<string, Promise<unknown>>();

  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const result = previous.then(task, task);
    const tail = result.catch(() => undefined);
    this.tails.set(key, tail);
    try {
      return await result;
    } finally {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }
}

