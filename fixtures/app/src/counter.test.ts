import { expect, test } from "bun:test";
import { Counter } from "./counter";

test("two overlapping increments both land", async () => {
  const c = new Counter();
  await Promise.all([c.increment(), c.increment()]);
  expect(c.value).toBe(2);
});
