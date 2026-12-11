/** A tiny async store whose increment awaits between read and write, like a real I/O-backed counter. */
export class Counter {
  #value = 0;
  #lock: Promise<void> = Promise.resolve();

  async increment(): Promise<number> {
    const run = this.#lock.then(async () => {
      const current = this.#value;
      await Promise.resolve();
      this.#value = current + 1;
    });
    this.#lock = run;
    await run;
    return this.#value;
  }

  get value(): number {
    return this.#value;
  }
}
