import { expect } from "bun:test";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { mergeIntervals, type Interval } from "./intervals";

const interval = gen
  .tuple(gen.int({ min: 0, max: 10 }), gen.int({ min: 0, max: 3 }))
  .map(([start, len]): Interval => [start, start + len]);

const covered = (xs: readonly Interval[], p: number) =>
  xs.some(([s, e]) => s <= p && p <= e);

propTest(
  "mergeIntervals is sorted, disjoint and covers exactly the input points",
  property(gen.array(interval, { maxLength: 8 }), (input, cx) => {
    const out = mergeIntervals(input);
    cx.collect(out.length < input.length ? "merged" : "unchanged");
    for (let i = 1; i < out.length; i++) {
      expect(out[i]![0]).toBeGreaterThan(out[i - 1]![1]);
    }
    for (let p = 0; p <= 13; p++) {
      expect(covered(out, p)).toBe(covered(input, p));
    }
  }),
);
