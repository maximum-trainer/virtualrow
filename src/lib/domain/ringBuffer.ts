// #1147 FR4 — a bounded first-in, first-out window.
//
// The live heart-rate chart reads the last N samples. Before this, every beat
// copied the whole session's sample array into Svelte state, so a long row
// cost O(n) per beat. A ring buffer keeps `push` O(1) and `toArray` O(N),
// with N fixed (120 for the HR chart), however long the row runs.
//
// Pure, framework-free, strict-ready.

export class RingBuffer<T> {
  readonly capacity: number;
  #items: (T | undefined)[];
  #start = 0;
  #size = 0;

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError(`RingBuffer capacity must be a positive integer, got ${capacity}`);
    }
    this.capacity = capacity;
    this.#items = new Array<T | undefined>(capacity);
  }

  get size(): number {
    return this.#size;
  }

  /** Append one item, dropping the oldest when full. */
  push(item: T): void {
    const end = (this.#start + this.#size) % this.capacity;
    this.#items[end] = item;
    if (this.#size < this.capacity) {
      this.#size += 1;
    } else {
      this.#start = (this.#start + 1) % this.capacity;
    }
  }

  /** The newest item, or `undefined` when empty. */
  last(): T | undefined {
    if (this.#size === 0) return undefined;
    return this.#items[(this.#start + this.#size - 1) % this.capacity];
  }

  clear(): void {
    this.#items = new Array<T | undefined>(this.capacity);
    this.#start = 0;
    this.#size = 0;
  }

  /** Oldest first. A fresh array, at most `capacity` long. */
  toArray(): T[] {
    const out: T[] = [];
    for (let i = 0; i < this.#size; i++) {
      out.push(this.#items[(this.#start + i) % this.capacity] as T);
    }
    return out;
  }
}

/** The live HR chart's window (#1147 FR4). */
export const HR_CHART_WINDOW = 120;
