import type { Server } from "http";
import { eq, isNull } from "drizzle-orm";
import * as pushService from "../server/deliver";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../server/db";
import { storage } from "../server/storage";
import { tick } from "../server/timer";
import { addDays, dayOf, momentAt, wallTime } from "../shared/dates";
import { calendarEvents, chores, expenses, householdMembers, households, messages, pushSubscriptions, reminders, users } from "../shared/schema";
import { addDevice, bill, connect, countFromHere, createHome, debtsOf, homeOf, join, look, moveIn, newAddress, settle, signUp, startApp, stuck, until, untilStuck, ZONE, type Person } from "./helpers";

const send = vi.spyOn(pushService, "deliver").mockResolvedValue(201);

// Two things at the same moment need two database connections. See tests/setup.ts.
describe.skipIf(!process.env.TEST_DATABASE_URL)("at the same moment", () => {
  let server: Server;
  let url: string;
  let port: number;
  let ana: Person, ben: Person, cleo: Person, dov: Person, late: Person;
  beforeAll(async () => {
    ({ server, url, port } = await startApp());
    [ana, ben, cleo, dov, late] = await Promise.all(["Ana", "Ben", "Cleo", "Dov", "Late"].map((name) => signUp(url, name)));
  });
  afterAll(() => server?.close());

  it("saving one bill many times makes one bill", async () => {
    await moveIn(ana, ben);
    const draft = bill(ana.id, { [ana.id]: 30, [ben.id]: 30 }, { splitType: "equal" });
    const saves = await Promise.all(Array.from({ length: 8 }, () => ana.agent.post("/api/expenses").send(draft)));
    expect(saves.map((res) => res.status)).toEqual(Array(8).fill(200));
    expect(new Set(saves.map((res) => res.body.id)).size).toBe(1);
    const { body } = await ana.agent.get("/api/expenses");
    expect(body).toHaveLength(1);
    expect(body[0].splits).toHaveLength(2);
  });

  it("an even split waits for someone who is just joining", async () => {
    const household = await moveIn(ana, ben);
    const draft = bill(ana.id, { [ana.id]: 30, [ben.id]: 30 }, { splitType: "equal" });
    const saving = await db.transaction(async (tx) => {
      await tx.select().from(households).where(eq(households.id, household.id)).for("update");
      await tx.insert(householdMembers).values({ householdId: household.id, userId: late.id });
      const request = ana.agent.post("/api/expenses").send(draft).then((res) => res.status);
      await untilStuck(1);
      return { request };
    });
    expect(await saving.request).toBe(409);
  });

  it("someone joining two homes at once ends up in one of them", async () => {
    for (let round = 0; round < 5; round++) {
      const [first, second, { isLastOne }] = [await moveIn(ana, ben), await moveIn(cleo, dov), await look(late)];
      const codes = [first.inviteCode, second.inviteCode, first.inviteCode];
      const moves = await Promise.all([
        ...codes.map((inviteCode) => late.agent.post("/api/households/join").send({ inviteCode, isLastOne })),
        late.agent.post("/api/households").send({ name: "Own place", timeZone: "America/Toronto", isLastOne }),
      ]);
      // The first one to get through counts. The others were asked about a home that is not theirs any more.
      expect(moves.map(({ status }) => status).sort()).toEqual([200, 409, 409, 409]);
      const memberships = await db.select().from(householdMembers).where(eq(householdMembers.userId, late.id));
      expect(memberships).toHaveLength(1);
    }
    // Homes made and left again in the scramble are gone, not left behind empty.
    const empty = await db.select({ id: households.id }).from(households)
      .leftJoin(householdMembers, eq(householdMembers.householdId, households.id)).where(isNull(householdMembers.id));
    expect(empty).toEqual([]);
  });

  it("two people leaving at once cannot both think the other one stays", async () => {
    for (let round = 0; round < 5; round++) {
      const household = await moveIn(ana, ben);
      const leave = (person: Person) => person.agent.post("/api/households/leave").send({ isLastOne: false }).then((res) => res.status);
      expect((await Promise.all([leave(ana), leave(ben)])).sort()).toEqual([200, 409]);
      const left = await db.select().from(householdMembers).where(eq(householdMembers.householdId, household.id));
      expect(left.map((m) => m.role)).toEqual(["admin"]);
    }
  });

  it("two people swapping homes does not get stuck", async () => {
    for (let round = 0; round < 5; round++) {
      const [first, second] = [await moveIn(ana, ben), await moveIn(cleo, dov)];
      const swap = (person: Person, inviteCode: string) =>
        person.agent.post("/api/households/join").send({ isLastOne: false, inviteCode }).then((res) => res.status);
      const statuses = await Promise.all([
        swap(ana, second.inviteCode),
        swap(cleo, first.inviteCode),
      ]);
      // The second one may find that the code has just changed.
      for (const status of statuses) expect([200, 404]).toContain(status);
    }
  });

  const today = dayOf(new Date(), ZONE);
  const bills = async (person: Person): Promise<any[]> => (await person.agent.get("/api/expenses").expect(200)).body;
  /** A weekly bill whose last three dates, up to yesterday, were missed. */
  const overdueBill = async (more: object = {}) => {
    const draft = bill(ana.id, { [ana.id]: 30, [ben.id]: 30 }, { date: today, repeats: "weekly", ...more });
    const { id } = (await ana.agent.post("/api/expenses").send(draft).expect(200)).body;
    const [first, nextOn] = [addDays(today, -22), addDays(today, -15)];
    await db.update(expenses).set({ date: first, repeatsFrom: first, nextOn }).where(eq(expenses.id, id));
    return { id, dates: [first, nextOn, addDays(today, -8), addDays(today, -1)] };
  };

  it("many timers add each missed bill once", async () => {
    for (let round = 0; round < 5; round++) {
      await moveIn(ana, ben);
      const { dates } = await overdueBill({ splitType: "equal" });
      await Promise.all(Array.from({ length: 6 }, () => tick()));
      const all = await bills(ana);
      expect(all.map(({ date }) => date).sort()).toEqual(dates);
      expect(all.filter(({ nextOn }) => nextOn)).toHaveLength(1);
      for (const one of all) expect(one.splits).toHaveLength(2);
    }
  });

  it("many timers send each reminder once", async () => {
    await moveIn(ana, ben);
    await addDevice(ben);
    const soon = new Date(Date.now() + 30 * 60_000);
    for (let i = 0; i < 5; i++) {
      await ben.agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: `Event ${i}`, startDate: soon, reminder: "15min", attendees: [ben.id], repeats: i % 2 ? "daily" : null }).expect(200);
    }
    await countFromHere(send);
    const inTime = new Date(soon.getTime() - 10 * 60_000);
    await Promise.all(Array.from({ length: 6 }, () => tick(() => inTime)));
    expect(send.mock.calls.map(([, body]) => JSON.parse(body).title).sort()).toEqual([0, 1, 2, 3, 4].map((i) => `Event ${i}`));
    expect(await db.select().from(reminders)).toHaveLength(2);
  });

  it("the timer and someone moving out never bill the person who left", async () => {
    for (let round = 0; round < 8; round++) {
      const household = await moveIn(ana, ben);
      await overdueBill({ title: "Set" });
      await overdueBill({ title: "Even", splitType: "equal" });
      const leaving = round % 2 ? ben.agent.post("/api/households/leave").send({ isLastOne: false }) : ana.agent.delete(`/api/households/members/${ben.id}`);
      const [, left] = await Promise.all([tick(), leaving, tick()]);
      expect(left.status).toBe(200);
      const all = await bills(ana);
      // Whatever came first, a set share stops with Ben, and an even one goes on without.
      expect(all.filter(({ title, nextOn }) => title === "Set" && nextOn)).toEqual([]);
      const even = all.filter(({ title }) => title === "Even");
      expect(new Set(even.map(({ date }) => date)).size).toBe(even.length);
      expect(even.filter(({ nextOn }) => nextOn)).toHaveLength(1);
      expect(household.id).toBe(all[0].householdId);
    }
  });

  it("the timer and someone deleting or stopping the bill leave no half bills behind", async () => {
    for (let round = 0; round < 8; round++) {
      await moveIn(ana, ben);
      const { id, dates } = await overdueBill();
      const change = round % 2 ? ben.agent.delete(`/api/expenses/${id}`).send({ repeats: true, owed: 3000 }) : ben.agent.patch(`/api/expenses/${id}`).send({ repeats: null });
      const [, { status }] = await Promise.all([tick(), change, tick()]);
      const all = await bills(ana);
      for (const one of all) expect(one.splits).toHaveLength(2);
      // It stops for good, or they hear that a newer one has taken over. Never "deleted" while it goes on.
      if (status === 200) expect(all).toHaveLength(round % 2 ? 0 : 1);
      else expect([status, all.map(({ date }) => date).sort()]).toEqual([409, dates]);
    }
  });

  it("a chore finished by two people at once comes back once", async () => {
    await moveIn(ana, ben);
    const { body } = await ana.agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Bins", assignedTo: ben.id, dueDate: new Date(), repeats: "daily" }).expect(200);
    const finish = (person: Person) => person.agent.patch(`/api/chores/${body.id}`).send({ status: "done" }).then((res) => res.status);
    expect(await Promise.all([finish(ana), finish(ben), finish(ana), finish(ben)])).toEqual([200, 200, 200, 200]);
    expect((await ana.agent.get("/api/chores")).body).toHaveLength(2);
  });

  it("a chore finished while its person moves out comes back for anyone", async () => {
    for (let round = 0; round < 8; round++) {
      await moveIn(ana, ben);
      const { body } = await ana.agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Bins", assignedTo: ben.id, dueDate: new Date(), repeats: "daily" }).expect(200);
      const [done, left] = await Promise.all([
        ana.agent.patch(`/api/chores/${body.id}`).send({ status: "done" }),
        ben.agent.post("/api/households/leave").send({ isLastOne: false }),
      ]);
      expect([done.status, left.status]).toEqual([200, 200]);
      const open = (await ana.agent.get("/api/chores")).body.filter((chore: any) => chore.status !== "done");
      expect(open).toEqual([expect.objectContaining({ assignedTo: null, repeats: "daily" })]);
    }
  });

  const subscribe = ({ agent, id }: Person) =>
    agent.post("/api/push/subscribe").send({ endpoint: `https://push.example/${id}/${crypto.randomUUID()}`, keys: { p256dh: "key", auth: "auth" } });

  it("a last message is saved while its account is deleted and its devices sign up again", async () => {
    // Each one stops right after it has taken its first lock, in the order in which they would wait for each other for ever.
    const gone = await signUp(url, "Gone");
    await moveIn(ana, gone);
    const inside = storage as any; // what holds a home and a person is nobody else's business
    const stopAfter = (method: string) => {
      const work = inside[method];
      let goOn = () => {};
      const spy = vi.spyOn(inside, method);
      const stopped = new Promise<void>((reached) => {
        spy.mockImplementationOnce(async (...all: any[]) => {
          const result = await work.apply(storage, all);
          reached();
          await new Promise<void>((resolve) => (goOn = resolve));
          spy.mockRestore();
          return result;
        });
      });
      return { stopped, goOn: () => goOn() };
    };
    const status = (request: PromiseLike<{ status: number }>) => Promise.resolve(request).then((res) => res.status);

    const home = stopAfter("holdHome");
    const message = status(gone.agent.post("/api/messages").send({ content: "Bye" }));
    await home.stopped;
    const person = stopAfter("holdAccount");
    const first = status(subscribe(gone));
    await person.stopped;
    const removed = status(gone.agent.delete("/api/user").send({ password: "correct-horse", isLastOne: false, debts: [] }));
    await untilStuck(1);
    const second = status(subscribe(gone));
    await untilStuck(2);
    home.goOn();
    // The message is saved by now. If it had to wait for one of the others, it would be the third.
    const saved = () => db.select().from(messages).where(eq(messages.userId, gone.id));
    await until(async () => expect((await saved()).length + (await stuck())).toBe(3));
    person.goOn();
    expect(await Promise.all([message, first, removed, second])).toEqual([200, 200, 200, 401]);
    expect(await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, gone.id))).toEqual([]);
  });

  it("a device, a photo and a password can change while a message by the same person is still being saved", async () => {
    const mia = await signUp(url, "Mia");
    const { id: householdId } = await moveIn(ana, mia);
    const device = { endpoint: `https://push.example/${mia.id}/1`, keys: { p256dh: "key", auth: "auth" }, kinds: ["message" as const] };
    const changes = async () => {
      await storage.savePushSubscription(mia.id, device);
      await storage.setProfilePhoto(mia.id, "https://photos.example/1.jpg");
      await storage.createPasswordReset(mia.email, "hash", new Date(Date.now() + 60_000));
      expect(await storage.resetPassword("hash", "secret")).toMatchObject({ id: mia.id });
    };
    await db.transaction(async (tx) => {
      await tx.insert(messages).values({ householdId, userId: mia.id, content: "Halfway" });
      let isOver = false;
      const work = changes().finally(() => (isOver = true));
      work.catch(() => {});
      for (; !isOver; await settle(10)) expect(await stuck()).toBe(0); // nothing waits for anything
      await work;
    });
  });

  it("an account can be deleted while bills, messages and the timer are busy with it", async () => {
    for (let round = 0; round < 6; round++) {
      const gone = await signUp(url, "Gone");
      await moveIn(ana, gone);
      const shared = () => bill(ana.id, { [ana.id]: 5, [gone.id]: 0 }); // which nobody owes, so what they were shown stays true
      await ana.agent.post("/api/expenses").send(shared()).expect(200);
      const [removed, ...others] = await Promise.all([
        gone.agent.delete("/api/user").send({ password: "correct-horse", isLastOne: false, debts: [] }),
        ...Array.from({ length: 4 }, () => ana.agent.post("/api/expenses").send(shared())),
        gone.agent.post("/api/messages").send({ content: "Bye" }),
        ...Array.from({ length: 4 }, () => subscribe(gone)),
        ana.agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Party", startDate: new Date(), attendees: [gone.id] }),
        tick().then(() => ({ status: 200 })),
      ]);
      expect(removed.status).toBe(200);
      // Each one is saved or refused with a reason. None gets stuck.
      for (const { status } of others) expect([200, 400, 401, 409]).toContain(status);
      expect(await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, gone.id))).toEqual([]);
      expect(JSON.stringify((await bills(ana)).concat((await ana.agent.get("/api/messages")).body))).not.toContain(gone.email);
    }
    await db.delete(calendarEvents);
  });

  it("a bill that comes due while someone deletes their account is seen by the check, and stays when they are asked again", async () => {
    // With the engine in memory there is one connection, so a check that looks outside its own transaction would go unnoticed.
    for (const byTimer of [false, true]) {
      const gone = await signUp(url, "Gone");
      await moveIn(ana, gone);
      const draft = bill(ana.id, { [ana.id]: 30, [gone.id]: 30 }, { date: today, repeats: "weekly" });
      await ana.agent.post("/api/expenses").send(draft).expect(200);
      await gone.agent.patch(`/api/expense-splits/${(await bills(ana))[0].splits.find((split: any) => split.userId === gone.id).id}`).send({ settled: true }).expect(200);
      expect(await debtsOf(gone)).toEqual([]); // This is what they read. An hour ago, the next one came due.
      await db.update(expenses).set({ date: addDays(today, -8), repeatsFrom: addDays(today, -8), nextOn: addDays(today, -1) }).where(eq(expenses.id, draft.expense.id));
      const remove = (debts: object[]) => gone.agent.delete("/api/user").send({ password: "correct-horse", isLastOne: false, debts });
      const [{ status }] = await Promise.all([remove([]), byTimer ? tick() : null]);
      expect(status).toBe(409);
      expect((await bills(ana)).map(({ date }) => date).sort()).toEqual([addDays(today, -8), addDays(today, -1)]);
      await remove(await debtsOf(gone)).expect(200);
      expect((await ana.agent.get("/api/balance")).body.owedToYouCents).toBe(3000);
    }
  });

  it("two people deleting a bill and paying it back at once: it goes only as it was read", async () => {
    await moveIn(ana, ben);
    for (let round = 0; round < 8; round++) {
      const { expense, splits } = bill(ana.id, { [ben.id]: 5 });
      await ana.agent.post("/api/expenses").send({ expense, splits }).expect(200);
      const share = (await bills(ana)).find(({ id }) => id === expense.id).splits[0].id;
      const [paid, gone] = await Promise.all([
        ben.agent.patch(`/api/expense-splits/${share}`).send({ settled: true }),
        ana.agent.delete(`/api/expenses/${expense.id}`).send({ repeats: false, owed: 500 }),
      ]);
      expect([[200, 409], [404, 200]]).toContainEqual([paid.status, gone.status]);
    }
  });

  it("devices signed up at once never add up to more than ten", async () => {
    const device = (n: number) => ({ endpoint: `https://push.example/${ana.id}/${n}`, keys: { p256dh: "key", auth: "auth" }, kinds: ["message" as const] });
    for (let n = 0; n < 10; n++) await storage.savePushSubscription(ana.id, device(n));
    for (let round = 1; round <= 10; round++) {
      await Promise.all([0, 1, 2, 3].map((n) => storage.savePushSubscription(ana.id, device(10 * round + n))));
      expect(await storage.getUserPushSubscriptions(ana.id)).toHaveLength(10);
    }
  });

  it("a device that is being saved while its account is deleted goes too", async () => {
    const gone = await signUp(url, "Gone");
    const removing = await db.transaction(async (tx) => {
      await tx.select().from(users).where(eq(users.id, gone.id)).for("key share");
      await tx.insert(pushSubscriptions).values({ userId: gone.id, endpoint: `https://push.example/${gone.id}`, p256dhKey: "k", authKey: "a", kinds: [] });
      const request = gone.agent.delete("/api/user").send({ password: "correct-horse", isLastOne: false, debts: [] }).then((res) => res.status);
      await untilStuck(1);
      return { request };
    });
    expect(await removing.request).toBe(200);
    expect(await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, gone.id))).toEqual([]);
  });

  it("someone who has just stopped being the admin cannot remove anyone or delete the home", async () => {
    for (const path of ["members", "current"]) {
      const household = await moveIn(ana, ben);
      await join(cleo, household.inviteCode);
      const waiting = await db.transaction(async (tx) => {
        // Ana is on her way out, and Ben is the admin from now on. Her request was fine a moment ago.
        await tx.select().from(households).where(eq(households.id, household.id)).for("update");
        await tx.delete(householdMembers).where(eq(householdMembers.userId, ana.id));
        await tx.update(householdMembers).set({ role: "admin" }).where(eq(householdMembers.userId, ben.id));
        const request = ana.agent.delete(`/api/households/${path === "members" ? `members/${cleo.id}` : path}`).then((res) => res.status);
        await untilStuck(1);
        return { request };
      });
      expect(await waiting.request, path).toBe(409);
      expect((await ben.agent.get("/api/households/current")).body.members).toHaveLength(2);
    }
  });

  it("someone who joins just before the home is deleted is disconnected too", async () => {
    const [household, home] = [await moveIn(ana, ben), await homeOf(late)];
    let line: ReturnType<typeof connect>;
    const deleting = await db.transaction(async (tx) => {
      await tx.select().from(households).where(eq(households.id, household.id)).for("update");
      const request = ana.agent.delete("/api/households/current").then((res) => res.status);
      await untilStuck(1);
      await tx.delete(householdMembers).where(eq(householdMembers.userId, late.id));
      await tx.insert(householdMembers).values({ householdId: household.id, userId: late.id });
      return { request };
    });
    // The deletion waits for that. The new person's app may connect at any moment around it.
    line = connect(port, { Cookie: late.cookie });
    expect(await deleting.request).toBe(200);
    if ((await line.opened) === 101) expect(await line.closed).toBe(4001);
    expect(await homeOf(late)).toBeNull();
    if (home) await db.delete(households).where(eq(households.id, home)); // left behind by the shortcut above
  });

  it("a yes that arrives while someone is moving does not count for the new home", async () => {
    for (let round = 0; round < 5; round++) {
      await moveIn(ana, ben);
      const [created, left] = await Promise.all([
        ana.agent.post("/api/households").send({ name: "New", timeZone: ZONE, isLastOne: false }),
        ana.agent.post("/api/households/leave").send({ isLastOne: false }),
      ]);
      expect([created.status, left.status].sort()).toEqual([200, 409]);
      expect(await homeOf(ana)).toBe(created.status === 200 ? created.body.id : null);
    }
  });

  it("a chore, an event and a bill saved many times at once are there once", async () => {
    await moveIn(ana, ben);
    const drafts: [string, object, object][] = [
      ["chores", { id: crypto.randomUUID(), title: "Bins", dueDate: new Date(Date.now() + 864e5), repeats: "daily", reminder: "1hour" }, { title: "Mop" }],
      ["calendar", { id: crypto.randomUUID(), title: "Dinner", startDate: new Date(Date.now() + 864e5), repeats: "daily", reminder: "1hour" }, { title: "Lunch" }],
    ];
    for (const [path, draft, changes] of drafts) {
      const statuses = await Promise.all([{}, {}, {}, changes, changes].map((more) => ana.agent.post(`/api/${path}`).send({ ...draft, ...more }).then((res) => res.status)));
      // Whichever content came first is the one, and only that gets a yes.
      expect([[200, 200, 200, 409, 409], [200, 200, 409, 409, 409]]).toContainEqual(statuses.sort());
      expect((await ana.agent.get(`/api/${path}`)).body).toHaveLength(1);
    }
    expect(await db.select().from(reminders)).toHaveLength(2);
    await db.delete(reminders);
  });

  it("listings posted at once have one featured one, the newest of all, also after it is removed", async () => {
    const room = { title: "Room", rent: 900, location: "1 Main St", city: "Toronto", availableFrom: "2027-01-01", roomType: "private", housingType: "apartment", contactInfo: "host@example.com" };
    const post = ({ agent }: Person) => agent.post("/api/roommate-listings").set("X-Forwarded-For", newAddress()).field("listing", JSON.stringify(room)).then((res) => res.body.id as string);
    const list = async (query = ""): Promise<any[]> => (await ana.agent.get(`/api/roommate-listings${query}`).expect(200)).body;
    await post(ana);
    for (let round = 0; round < 5; round++) {
      await Promise.all([ana, ben, cleo, dov].map(post));
      const all = await list();
      expect(all.map(({ featured }) => featured)).toEqual(all.map((_, i) => i === 0));
      expect(all.map(({ createdAt }) => createdAt)).toEqual(all.map(({ createdAt }) => createdAt).sort().reverse());
      expect((await list("?featured=true")).map(({ id }) => id)).toEqual([all[0].id]);
      const host = [ana, ben, cleo, dov].find(({ id }) => id === all[0].createdBy)!;
      await Promise.all([host.agent.delete(`/api/roommate-listings/${all[0].id}`).expect(200), post(late)]);
    }
  });

  it("two people joining while a bill is due are not charged for it", async () => {
    for (let round = 0; round < 5; round++) {
      const household = await moveIn(ana, ben);
      const { dates } = await overdueBill({ splitType: "equal" });
      for (const person of [cleo, late]) await createHome(person); // alone, each in a home of their own
      const joining = [cleo, late].map((person) => person.agent.post("/api/households/join").set("X-Forwarded-For", newAddress()).send({ inviteCode: household.inviteCode, isLastOne: true }));
      const [, ...joined] = await Promise.all([tick(), ...joining, tick()]);
      expect(joined.slice(0, 2).map((res) => res!.status)).toEqual([200, 200]);
      const all = await bills(ana);
      expect(all.map(({ date }) => date).sort()).toEqual(dates);
      for (const one of all) expect(one.splits.map((split: any) => split.userId).sort()).toEqual([ana.id, ben.id].sort());
    }
  });

  it("someone who is being removed cannot save anything any more", async () => {
    const household = await moveIn(ana, ben);
    const chore = (await ana.agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Bins" }).expect(200)).body;
    const event = (await ana.agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Dinner", startDate: new Date() }).expect(200)).body;
    const [kept, repeating] = [bill(ana.id, { [ben.id]: 5 }), bill(ana.id, { [ana.id]: 5 }, { date: today, repeats: "weekly" })];
    for (const draft of [kept, repeating]) await ana.agent.post("/api/expenses").send(draft).expect(200);
    const [{ splits }] = (await bills(ana)).filter(({ id }) => id === kept.expense.id);
    const everything = async () => JSON.stringify(await Promise.all(["chores", "calendar", "expenses", "messages"].map(async (path) => (await ana.agent.get(`/api/${path}`)).body)));
    const before = await everything();

    const { agent } = ben;
    const saving = await db.transaction(async (tx) => {
      // The removal is on its way, and everything below was allowed a moment ago.
      await tx.select().from(households).where(eq(households.id, household.id)).for("update");
      await tx.delete(householdMembers).where(eq(householdMembers.userId, ben.id));
      const requests = [
        agent.post("/api/chores").send({ id: crypto.randomUUID(), title: "Mop" }),
        agent.patch(`/api/chores/${chore.id}`).send({ status: "done" }),
        agent.delete(`/api/chores/${chore.id}`).send({ repeats: false }),
        agent.post("/api/expenses").send(bill(ana.id, { [ana.id]: 5 })),
        agent.patch(`/api/expenses/${repeating.expense.id}`).send({ repeats: null }),
        agent.delete(`/api/expenses/${kept.expense.id}`).send({ repeats: false, owed: 500 }),
        agent.patch(`/api/expense-splits/${splits[0].id}`).send({ settled: true }),
        agent.post("/api/calendar").send({ id: crypto.randomUUID(), title: "Party", startDate: new Date() }),
      ].map((request) => request.then((res) => res.status));
      await untilStuck(8);
      return { requests };
    });
    expect(await Promise.all(saving.requests)).toEqual(Array(8).fill(409));

    // The rest, after moving back in. The pool has ten connections, and each request waits on one.
    await db.insert(householdMembers).values({ householdId: household.id, userId: ben.id });
    const others = await db.transaction(async (tx) => {
      await tx.select().from(households).where(eq(households.id, household.id)).for("update");
      await tx.delete(householdMembers).where(eq(householdMembers.userId, ben.id));
      const requests = [
        agent.post("/api/messages").send({ content: "Bye" }),
        agent.delete(`/api/calendar-events/${event.id}`),
        agent.patch("/api/households/current").send({ name: "Ben was here" }),
      ].map((request) => request.then((res) => res.status));
      await untilStuck(3);
      return { requests };
    });
    expect(await Promise.all(others.requests)).toEqual([409, 409, 409]);
    expect(await everything()).toBe(before);
    expect((await ana.agent.get("/api/households/current")).body.name).toBe("Maple Street");
  });

  const LOS_ANGELES = "America/Los_Angeles";
  const changeZone = (timeZone: string) => ana.agent.patch("/api/households/current/time-zone").set("X-Forwarded-For", newAddress()).send({ timeZone }).then((res) => res.status);

  it("the time zone waits for what is being saved, and what comes after it waits too", async () => {
    const household = await moveIn(ana, ben);
    const seven = (zone: string) => momentAt({ date: addDays(today, 3), time: "19:00" }, zone);
    const addEvent = (title: string, zone: string) =>
      ben.agent.post("/api/calendar").send({ id: crypto.randomUUID(), title, startDate: seven(zone), timeZone: zone, reminder: "1hour" }).then((res) => res.status);
    let changed = false;
    const change = (zone: string) => {
      changed = false;
      return changeZone(zone).then((status) => ((changed = true), status));
    };
    const allAtSeven = async (zone: string, titles: string[]) => {
      const [[chore], events] = [(await ana.agent.get("/api/chores")).body, (await ana.agent.get("/api/calendar")).body];
      expect(events.map(({ title }: any) => title).sort()).toEqual(titles);
      for (const moment of [chore.dueDate, ...events.map(({ startDate }: any) => startDate)]) {
        expect(wallTime(moment, zone)).toEqual({ date: addDays(today, 3), time: "19:00" });
      }
      const saved = await db.select().from(reminders);
      expect(saved.map(({ sendAt }) => wallTime(sendAt, zone).time)).toEqual(Array(1 + titles.length).fill("18:00"));
    };

    // Someone is halfway through saving a chore by the old clock.
    const before = await db.transaction(async (tx) => {
      await tx.select().from(households).where(eq(households.id, household.id)).for("key share");
      await tx.insert(chores).values({ householdId: household.id, title: "Halfway", dueDate: seven(ZONE), reminder: "1hour" });
      const request = change(LOS_ANGELES);
      await untilStuck(1);
      // The change has not begun, so someone else can still save by the old clock too.
      expect(await addEvent("Before", ZONE)).toBe(200);
      expect(changed).toBe(false);
      return { request };
    });
    expect(await before.request).toBe(200);
    await allAtSeven(LOS_ANGELES, ["Before"]);

    // The next change is halfway itself, held up by that chore. What is saved now was typed by the old clock.
    const after = await db.transaction(async (tx) => {
      await tx.select().from(chores).where(eq(chores.householdId, household.id)).for("update");
      const request = change("Europe/London");
      await untilStuck(1);
      const event = addEvent("After", LOS_ANGELES);
      await untilStuck(2);
      expect(changed).toBe(false);
      return { all: Promise.all([request, event]) };
    });
    expect(await after.all).toEqual([200, 200]);
    await allAtSeven("Europe/London", ["After", "Before"]);
    await db.delete(reminders);
  });

  it("the timer, the time zone and people saving at once keep one of everything", async () => {
    // Six in the evening at home, two days from now, so every reminder is still ahead when it starts.
    const [day, zones] = [addDays(today, 2), [LOS_ANGELES, "Europe/London", ZONE]];
    for (let round = 0; round < 9; round++) {
      await moveIn(ana, ben);
      await addDevice(ben);
      const { dates } = await overdueBill({ splitType: "equal" });
      const add = (title: string) => ben.agent.post("/api/calendar").send({ id: crypto.randomUUID(), 
        title, startDate: momentAt({ date: day, time: "18:00" }, ZONE), endDate: momentAt({ date: day, time: "20:00" }, ZONE), timeZone: ZONE, reminder: "1hour", repeats: "daily",
      }).then((res) => res.status);
      for (const title of ["One", "Two", "Three"]) expect(await add(title)).toBe(200);
      await countFromHere(send);
      // The timer runs at the very minute the old clock says five.
      const five = momentAt({ date: day, time: "17:00" }, ZONE);
      const statuses = await Promise.all([changeZone(zones[round % 3]), tick(() => five), add("Four"), tick(), tick(() => five), changeZone(zones[(round + 1) % 3]), add("Five")]);
      expect(statuses.filter((status) => status !== undefined)).toEqual([200, 200, 200, 200]);

      const { timeZone } = (await ana.agent.get("/api/households/current")).body;
      const events = (await ana.agent.get("/api/calendar")).body;
      expect(events.map(({ title }: any) => title).sort()).toEqual(["Five", "Four", "One", "Three", "Two"]);
      for (const { startDate, endDate } of events) {
        expect([wallTime(startDate, timeZone), wallTime(endDate, timeZone)]).toEqual([{ date: day, time: "18:00" }, { date: day, time: "20:00" }]);
      }
      const left = await db.select().from(reminders);
      expect(left.map(({ eventId }) => eventId).sort()).toEqual(events.map(({ id }: any) => id).sort());
      for (const { startsAt, sendAt } of left) {
        expect([wallTime(sendAt, timeZone).time, wallTime(startsAt, timeZone).time]).toEqual(["17:00", "18:00"]);
      }
      // No bill twice and none left out. The timer that is two days ahead may have added nothing more.
      const all = (await bills(ana)).map(({ date }) => date).sort();
      expect(all).toEqual(dates);
      await Promise.all([db.delete(reminders), db.delete(pushSubscriptions)]);
    }
  });

  it("a join waits for a bill that is being saved", async () => {
    const [household, { isLastOne }] = [await moveIn(ana, ben), await look(late)];
    let joined = false;
    const joining = await db.transaction(async (tx) => {
      const { expense } = bill(ana.id, { [ben.id]: 5 });
      await tx.insert(expenses).values({ ...expense, amount: "5.00", splitType: "custom", householdId: household.id, createdBy: ana.id });
      const request = late.agent.post("/api/households/join").send({ inviteCode: household.inviteCode, isLastOne }).then((res) => {
        joined = true;
        return res.status;
      });
      await untilStuck(1);
      expect(joined).toBe(false);
      return { request };
    });
    expect(await joining.request).toBe(200);
  });
});
