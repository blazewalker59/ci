/** PLANTED BUG: no lock, so two overlapping increments read the same value and one update is lost. */
export class Counter {
  #value = 0;

  async increment(): Promise<number> {
    const current = this.#value;
    await Promise.resolve();
    this.#value = current + 1;
    return this.#value;
  }

  get value(): number {
    return this.#value;
  }
}
