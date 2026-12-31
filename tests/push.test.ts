import { describe, expect, it, vi } from "vitest";
import { deliver } from "../server/deliver";
import { pushToHousehold } from "../server/push";
import { storage } from "../server/storage";
import { settle, until } from "./until";

const LIMIT = 4000;
vi.mock("../server/deliver", () => ({ LIMIT: 4000, deliver: vi.fn() }));
vi.spyOn(console, "error").mockImplementation(() => {});

/** How many devices each home has. */
const devices: Record<string, number> = {};
vi.spyOn(storage, "getHouseholdPushSubscriptions").mockImplementation(async (home) =>
  Array.from({ length: devices[home] }, (_, i) => ({ id: `${home}-${i}`, userId: home, endpoint: `https://push.example/${home}/${i}`, p256dhKey: "k", authKey: "a", kinds: ["message"], lastUsedAt: new Date() })));
const say = (home: string) => pushToHousehold(home, { kind: "message", title: "Hi", body: "Hi", about: ["chat"], url: "/messages" });

/** Every device answers after some time, or never. */
function services(answer: (home: string) => number | null) {
  const [now, most, tried]: Record<string, number>[] = [{}, {}, {}];
  vi.mocked(deliver).mockImplementation(async ({ endpoint }, _payload, _options, { limit } = {}) => {
    const home = endpoint.split("/")[3];
    tried[home] = (tried[home] ?? 0) + 1;
    most[home] = Math.max(most[home] ?? 0, (now[home] = (now[home] ?? 0) + 1));
    try {
      const wait = answer(home);
      if (wait !== null) await new Promise((resolve) => setTimeout(resolve, wait));
      else await new Promise((_, reject) => limit!.addEventListener("abort", () => reject(new Error("no answer"))));
      return 201;
    } finally {
      now[home]--;
    }
  });
  return { most, tried };
}

it("a home whose push services never answer holds a few lines open, however much it sends, and nobody else waits", async () => {
  Object.assign(devices, { bad: 10, good: 3 });
  let isDown = true;
  const { most } = services((home) => (home === "bad" && isDown ? null : 5));
  const timeGiven = vi.spyOn(AbortSignal, "timeout");
  const started = Date.now();
  let isOver = false;
  const theirs = Promise.all(Array.from({ length: 50 }, () => say("bad"))).finally(() => (isOver = true)); // fifty messages to ten devices
  await until(() => expect(most.bad).toBe(20));
  expect((await say("good")).to).toHaveLength(3);
  expect(isOver).toBe(false); // so nobody waited for those

  // All of them are over within the one limit, also those that never had their turn.
  const results = await theirs;
  expect(Date.now() - started).toBeLessThan(LIMIT * 3); // and not twenty-five times twenty, one after the other
  expect(results.every(({ to, tryAgain }) => to.length === 0 && tryAgain)).toBe(true);
  expect(most.bad).toBe(20);
  // One whose turn comes too late to connect is not tried at all.
  expect(Math.min(...timeGiven.mock.calls.map(([ms]) => ms))).toBeGreaterThanOrEqual(LIMIT / 8 - 5); // timers count in whole milliseconds
  // And then every place is free again.
  isDown = false;
  expect((await say("bad")).to).toHaveLength(10);
});

it("a morning with many bills reaches everyone", async () => {
  Object.assign(devices, { full: 16 });
  const { most, tried } = services(() => 10);
  const results = await Promise.all(Array.from({ length: 10 }, () => say("full")));
  expect(results.map(({ to }) => to.length)).toEqual(Array(10).fill(16));
  expect([most.full, tried.full]).toEqual([20, 160]);
});

describe("many homes at once", () => {
  /** Push services that answer when the test says so. */
  function byHand() {
    const [open, order]: [Map<string, () => void>, string[]] = [new Map(), []];
    vi.mocked(deliver).mockImplementation(({ endpoint }) => {
      order.push(endpoint.split("/")[3]);
      return new Promise((resolve) => open.set(`${endpoint} ${order.length}`, () => resolve(201)));
    });
    const answer = (count = 1) => [...open].slice(0, count).forEach(([key, go]) => (open.delete(key), go()));
    return { open, order, answer };
  }
  const crowd = Array.from({ length: 12 }, (_, i) => `crowd-${i}`);
  for (const home of crowd) devices[home] = 10;
  devices.quiet = 1;

  it("hold two hundred lines together and no more, and one that sends little is next, however many are waiting", async () => {
    const { open, order, answer } = byHand();
    const theirs = Promise.all(crowd.flatMap((home) => [say(home), say(home), say(home)])); // 360 pushes, with lines for 200
    await until(() => expect(open.size).toBe(200));
    const timeGiven = vi.spyOn(AbortSignal, "timeout");
    const ours = say("quiet");
    await settle(100);
    expect(open.size).toBe(200);
    answer();
    await until(() => expect(order).toHaveLength(201));
    expect(timeGiven.mock.lastCall![0]).toBeLessThan(LIMIT - 90); // It has waited for a tenth of a second already.
    expect([order.at(-1), open.size]).toEqual(["quiet", 200]);

    // Every line is used again, and everyone gets theirs.
    const going = setInterval(() => answer(200), 5);
    expect((await ours).to).toHaveLength(1);
    expect((await theirs).map(({ to }) => to.length)).toEqual(Array(36).fill(10));
    clearInterval(going);
    expect(order).toHaveLength(361);
  });

  it("get their lines one at a time, so that the server can do something else in between", async () => {
    const { order, answer } = byHand();
    const theirs = Promise.all(crowd.map((home) => say(home)));
    // Whatever else is due gets its turn while there are still pushes to start.
    const seen = new Set<number>();
    while (order.length < 120) {
      seen.add(order.length);
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(seen.size).toBeGreaterThan(100);
    answer(200);
    await theirs;
  });

  it("wait no longer than the limit, also when no line ever comes free", async () => {
    const { open, order, answer } = byHand();
    const theirs = Promise.all(crowd.map((home) => Promise.all([say(home), say(home)])));
    await until(() => expect(open.size).toBe(200));
    expect(await say("quiet")).toEqual({ to: [], tryAgain: true });
    expect(order).toHaveLength(200); // It was not even tried.
    answer(200);
    await theirs;
  });
});
