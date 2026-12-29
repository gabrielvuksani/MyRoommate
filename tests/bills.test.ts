import type { Server } from "http";
import webpush from "web-push";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { bill, connect, newHousehold, settle, signUp, startApp, type Person } from "./helpers";

let server: Server;
let url: string;
let port: number;
let ana: Person;
let ben: Person;
let home: { inviteCode: string };

beforeAll(async () => void ({ server, url, port } = await startApp()));
afterAll(() => server.close());
beforeEach(async () => {
  const made = await newHousehold(url, "Ana", "Ben");
  [ana, ben, home] = [made.admin, made.member, made.household];
});

const bills = async (person: Person) => (await person.agent.get("/api/expenses").expect(200)).body;
const balance = async (person: Person) => (await person.agent.get("/api/balance").expect(200)).body;

describe("saving a bill", () => {
  it("keeps everything that was filled in", async () => {
    const details = { notes: "Meter reading 4471", category: "utilities", date: "2026-12-24", isRecurring: true, recurrenceFrequency: "monthly" };
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ben.id]: "12.50" }, details)).expect(200);
    expect((await bills(ben))[0]).toMatchObject({ ...details, amount: "12.50" });
  });

  it("explains a wrong date or unknown field instead of failing", async () => {
    for (const wrong of [{ date: "" }, { date: "soon" }, { date: "0000-01-01" }, { description: "?" }]) {
      const { body } = await ana.agent.post("/api/expenses").send(bill(ana.id, { [ben.id]: 5 }, wrong)).expect(400);
      expect(body.message).not.toMatch(/went wrong/);
    }
    expect(await bills(ana)).toEqual([]);
  });

  it("makes one bill and one alert when saved twice", async () => {
    const send = vi.spyOn(webpush, "sendNotification").mockResolvedValue({ statusCode: 201, body: "", headers: {} });
    await ben.agent
      .post("/api/push/subscribe")
      .send({ endpoint: "https://push.example/ben", keys: { p256dh: "key", auth: "auth" } })
      .expect(200);
    const listener = connect(port, { Cookie: ben.cookie });
    await listener.opened;
    await settle();
    listener.received.length = 0;

    const draft = bill(ana.id, { [ana.id]: 30, [ben.id]: 30 });
    const first = await ana.agent.post("/api/expenses").send(draft).expect(200);
    const again = await ana.agent.post("/api/expenses").send(draft).expect(200);
    await settle();

    expect(again.body.id).toBe(first.body.id);
    expect(await bills(ana)).toHaveLength(1);
    expect(await balance(ana)).toEqual({ owedToYouCents: 3000, youOweCents: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(listener.received).toHaveLength(1);
    listener.socket.close();
    send.mockRestore();

    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ana.id]: 30, [ben.id]: 30 })).expect(200);
    expect(await bills(ana)).toHaveLength(2);
  });

  it("does not hand over a bill to someone who guesses its id", async () => {
    const draft = bill(ana.id, { [ben.id]: 5 }, { title: "Private" });
    await ana.agent.post("/api/expenses").send(draft).expect(200);
    const other = await newHousehold(url, "Cleo", "Dov");
    const theirs = bill(other.admin.id, { [other.member.id]: 5 }, { id: draft.expense.id });
    for (const res of [
      await other.admin.agent.post("/api/expenses").send(theirs).expect(409),
      await ben.agent.post("/api/expenses").send({ ...draft }).expect(409),
    ]) {
      expect(res.text).not.toContain("Private");
    }
  });

  it("splits evenly only between everyone who lives there now", async () => {
    const even = { splitType: "equal" };
    const draft = bill(ana.id, { [ana.id]: 30, [ben.id]: 30 }, even);
    const cleo = await signUp(url, "Cleo");
    await cleo.agent.post("/api/households/join").send({ inviteCode: home.inviteCode }).expect(200);

    const { body } = await ana.agent.post("/api/expenses").send(draft).expect(409);
    expect(body.message).toBe("Someone joined or left. Check the shares and save again.");
    // Leaving the type out means an even split too.
    const { splitType: _, ...untyped } = draft.expense;
    await ana.agent.post("/api/expenses").send({ ...draft, expense: untyped }).expect(409);
    expect(await bills(ana)).toEqual([]);

    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ana.id]: 20, [ben.id]: 20, [cleo.id]: 20 }, even)).expect(200);
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ana.id]: 30, [ben.id]: 30 })).expect(200);
    await ana.agent
      .post("/api/expenses")
      .send(bill(ana.id, { [ana.id]: 30, [ben.id]: 30 }, { splitType: "percentage" }))
      .expect(200);
  });

  it("still returns the first bill when someone joins before the repeat", async () => {
    const draft = bill(ana.id, { [ana.id]: 30, [ben.id]: 30 }, { splitType: "equal" });
    await ana.agent.post("/api/expenses").send(draft).expect(200);
    const cleo = await signUp(url, "Cleo");
    await cleo.agent.post("/api/households/join").send({ inviteCode: home.inviteCode }).expect(200);
    await ana.agent.post("/api/expenses").send(draft).expect(200);
    expect(await bills(ana)).toHaveLength(1);
  });
});

describe("paying back", () => {
  it("can be undone, and the balance follows", async () => {
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ana.id]: "5.01", [ben.id]: "5.00" })).expect(200);
    const share = (await bills(ana))[0].splits.find((split: any) => split.userId === ben.id);
    expect(await balance(ben)).toEqual({ owedToYouCents: 0, youOweCents: 500 });

    await ben.agent.patch(`/api/expense-splits/${share.id}`).send({ settled: true }).expect(200);
    expect(await balance(ben)).toEqual({ owedToYouCents: 0, youOweCents: 0 });
    expect(await balance(ana)).toEqual({ owedToYouCents: 0, youOweCents: 0 });

    await ana.agent.patch(`/api/expense-splits/${share.id}`).send({ settled: false }).expect(200);
    expect(await balance(ana)).toEqual({ owedToYouCents: 500, youOweCents: 0 });
    expect((await bills(ana))[0].splits.find((split: any) => split.id === share.id).settledAt).toBeNull();
  });

  it("is still owed after someone moves out, with their name", async () => {
    await ana.agent.post("/api/expenses").send(bill(ana.id, { [ben.id]: "10.01" })).expect(200);
    await ben.agent.post("/api/households/leave").send({}).expect(200);
    expect(await balance(ana)).toEqual({ owedToYouCents: 1001, youOweCents: 0 });
    expect((await bills(ana))[0].splits[0].user.firstName).toBe("Ben");
  });
});
