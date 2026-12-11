import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { Counter } from "../counter";

type Act = { op: "increment" };
interface Snap {
  value: number;
}
interface State {
  sent: number;
}

const counter = host<Counter, Act, number, Snap>({
  open: () => new Counter(),
  act: (c) => c.increment(),
  observe: (c) => ({ value: c.value }),
});

export default test<Act, State, { counter: typeof counter }>({
  id: "counter-no-lost-updates",
  maxSteps: 10,
  concurrency: 2,
  hosts: { counter },
  state: () => ({ sent: 0 }),
  choices(): Choice<Act>[] {
    return [choice<Act>({ op: "increment" }), choice<Act>({ op: "increment" })];
  },
  act(w, a) {
    w.state.sent += 1;
    w.hosts.counter.send(a);
  },
  check(w) {
    expect(w.snapshots.counter.value, "no-lost-updates").toEqual(w.state.sent);
  },
});
