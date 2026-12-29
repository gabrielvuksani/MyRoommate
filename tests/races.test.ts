import type { Server } from "http";
import { eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../server/db";
import { expenses, householdMembers, households } from "../shared/schema";
import { bill, moveIn, settle, signUp, startApp, type Person } from "./helpers";

// Two things at the same moment need two database connections. See tests/setup.ts.
describe.skipIf(!process.env.TEST_DATABASE_URL)("at the same moment", () => {
  let server: Server;
  let url: string;
  let ana: Person, ben: Person, cleo: Person, dov: Person, late: Person;
  beforeAll(async () => {
    ({ server, url } = await startApp());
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
      await settle(300);
      return { request };
    });
    expect(await saving.request).toBe(409);
  });

  it("someone joining two homes at once ends up in one of them", async () => {
    for (let round = 0; round < 5; round++) {
      const [first, second] = [await moveIn(ana, ben), await moveIn(cleo, dov)];
      const codes = [first.inviteCode, second.inviteCode, first.inviteCode];
      await Promise.all([
        ...codes.map((inviteCode) => late.agent.post("/api/households/join").send({ inviteCode, confirmDelete: true })),
        late.agent.post("/api/households").send({ name: "Own place", confirmDelete: true }),
      ]);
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
      const leave = (person: Person) => person.agent.post("/api/households/leave").send({}).then((res) => res.status);
      expect((await Promise.all([leave(ana), leave(ben)])).sort()).toEqual([200, 409]);
      const left = await db.select().from(householdMembers).where(eq(householdMembers.householdId, household.id));
      expect(left.map((m) => m.role)).toEqual(["admin"]);
    }
  });

  it("two people swapping homes does not get stuck", async () => {
    for (let round = 0; round < 5; round++) {
      const [first, second] = [await moveIn(ana, ben), await moveIn(cleo, dov)];
      const swap = (person: Person, inviteCode: string) =>
        person.agent.post("/api/households/join").send({ inviteCode }).then((res) => res.status);
      const statuses = await Promise.all([
        swap(ana, second.inviteCode),
        swap(cleo, first.inviteCode),
      ]);
      // The second one may find that the code has just changed.
      for (const status of statuses) expect([200, 404]).toContain(status);
    }
  });

  it("a join waits for a bill that is being saved", async () => {
    const household = await moveIn(ana, ben);
    let joined = false;
    const joining = await db.transaction(async (tx) => {
      const { expense } = bill(ana.id, { [ben.id]: 5 });
      await tx.insert(expenses).values({ ...expense, amount: "5.00", splitType: "custom", householdId: household.id, createdBy: ana.id });
      const request = late.agent.post("/api/households/join").send({ inviteCode: household.inviteCode, confirmDelete: true }).then((res) => {
        joined = true;
        return res.status;
      });
      await settle(300);
      expect(joined).toBe(false);
      return { request };
    });
    expect(await joining.request).toBe(200);
  });
});
