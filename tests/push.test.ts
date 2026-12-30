import { expect, it, vi } from "vitest";
import { deliver } from "../server/deliver";
import { pushToHousehold } from "../server/push";
import { storage } from "../server/storage";

const LIMIT = 1500;
vi.mock("../server/deliver", () => ({ LIMIT: 1500, deliver: vi.fn() }));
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
  const theirs = Promise.all(Array.from({ length: 50 }, () => say("bad"))); // fifty messages to ten devices
  await vi.waitFor(() => expect(most.bad).toBe(20));
  expect((await say("good")).to).toHaveLength(3);
  expect(Date.now() - started).toBeLessThan(LIMIT / 2);

  // All of them are over within the one limit, also those that never had their turn.
  const results = await theirs;
  expect(Date.now() - started).toBeLessThan(LIMIT * 2);
  expect(results.every(({ to, tryAgain }) => to.length === 0 && tryAgain)).toBe(true);
  expect(most.bad).toBe(20);
  // One whose turn comes too late to connect is not tried at all.
  expect(Math.min(...timeGiven.mock.calls.map(([ms]) => ms))).toBeGreaterThanOrEqual(LIMIT / 8);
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
