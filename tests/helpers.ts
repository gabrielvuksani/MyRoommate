import type { AddressInfo } from "net";
import { sql } from "drizzle-orm";
import request from "supertest";
import { expect, vi } from "vitest";
import { WebSocket } from "ws";
import { createApp } from "../server/app";
import { createSessionStore, db } from "../server/db";
import * as push from "../server/push";
import { owedOn } from "../shared/money";
import { settle, until } from "./until";

export { settle, until };

export async function startApp() {
  const { server } = createApp({ sessionStore: createSessionStore() });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { server, port, url: `http://127.0.0.1:${port}` };
}

/** Where every home in the tests is. */
export const ZONE = "America/Toronto";

let count = 0;
let callers = 0;
/** The limits on tries count each address, so everyone calls from their own. */
export const newAddress = () => `10.0.${callers >> 8}.${callers++ & 255}`;

export async function signUp(url: string, firstName: string) {
  const agent = request.agent(url);
  const email = `${firstName.toLowerCase()}${++count}@example.com`;
  agent.set("X-Forwarded-For", newAddress());
  const res = await agent
    .post("/api/register")
    .send({ email, password: "correct-horse", firstName, lastName: "Tester" })
    .expect(201);
  agent.set("X-Home", "none");
  const cookie = res.headers["set-cookie"][0].split(";")[0];
  return { agent, cookie, email, id: res.body.id as string };
}

export type Person = Awaited<ReturnType<typeof signUp>>;

/** Puts a home on someone's screen, or none. The app says which one with every change. */
export function shows(person: Person, home: string | null) {
  person.agent.set("X-Home", home ?? "none");
  return home;
}

/** Has someone's app look up where they live, as it does when it starts and after news. Says what a question about moving would say. */
export async function look(person: Person): Promise<{ home: string | null; isLastOne: boolean }> {
  const { status, body } = await person.agent.get("/api/households/current");
  return { home: shows(person, status === 200 ? body.id : null), isLastOne: status === 200 && body.members.length === 1 };
}
export const homeOf = async (person: Person) => (await look(person)).home;
/** What the question about deleting an account says is still owed. */
export const debtsOf = async ({ agent }: Person) =>
  ((await agent.get("/api/user/debts").expect(200)).body as any[]).map(({ user, owesYou, youOwe }) => ({ userId: user.id, owesYou, youOwe }));

// Every way to move, as the app does it: with what is true, unless a test says otherwise. The last thing is the answer
// it should get. Afterwards the app of whoever did it looks again.
export const createHome = async (person: Person, more: object = {}, status = 200) => {
  const { isLastOne } = await look(person);
  const res = await person.agent.post("/api/households").set("X-Forwarded-For", newAddress()).send({ name: "Maple Street", timeZone: ZONE, isLastOne, ...more }).expect(status);
  await look(person);
  return res;
};
export const join = async (person: Person, inviteCode: string, more: object = {}, status = 200) => {
  const { isLastOne } = await look(person);
  const res = await person.agent.post("/api/households/join").set("X-Forwarded-For", newAddress()).send({ inviteCode, isLastOne, ...more }).expect(status);
  await look(person);
  return res;
};
export const leave = async (person: Person, more: object = {}, status = 200) => {
  const { isLastOne } = await look(person);
  const res = await person.agent.post("/api/households/leave").send({ isLastOne, ...more }).expect(status);
  await look(person);
  return res;
};
export const removeMember = async (admin: Person, member: Person, status = 200) => {
  await look(admin);
  const res = await admin.agent.delete(`/api/households/members/${member.id}`).expect(status);
  await look(member);
  return res;
};
export const deleteHome = async (person: Person, status = 200) => {
  await look(person);
  const res = await person.agent.delete("/api/households/current").expect(status);
  await look(person);
  return res;
};
export const deleteAccount = async (person: Person, more: object = {}, status = 200) => {
  const [{ isLastOne }, debts] = [await look(person), await debtsOf(person)];
  return person.agent.delete("/api/user").send({ password: "correct-horse", isLastOne, debts, ...more }).expect(status);
};

/** Deletes a bill after reading the question about it, unless a test says that it said something else. */
export async function deleteBill({ agent }: Person, id: string, shown: object = {}, status = 200) {
  const found = ((await agent.get("/api/expenses").expect(200)).body as any[]).find((one) => one.id === id);
  return agent.delete(`/api/expenses/${id}`).send({ repeats: !!found?.nextOn, owed: found ? owedOn(found) : 0, ...shown }).expect(status);
}

/** Moves two people into a new home, wherever they lived before. */
export async function moveIn(admin: Person, member: Person): Promise<{ id: string; inviteCode: string }> {
  const { body } = await createHome(admin);
  await join(member, body.inviteCode);
  return body;
}

export async function newHousehold(url: string, adminName: string, memberName: string) {
  const [admin, member] = await Promise.all([signUp(url, adminName), signUp(url, memberName)]);
  return { admin, member, household: await moveIn(admin, member) };
}

/** Opens a live connection and collects what arrives. Resolves with an error status if refused. */
export function connect(port: number, headers: Record<string, string>) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
  const received: any[] = [];
  socket.on("message", (data) => received.push(JSON.parse(data.toString())));
  socket.on("error", () => {});
  const opened = new Promise<number>((resolve) => {
    socket.on("open", () => resolve(101));
    socket.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
  });
  const closed = new Promise<number>((resolve) => socket.on("close", (code) => resolve(code)));
  /** Once everything the server has said by now is here. It answers in turn, so this comes last. */
  const caughtUp = async () => {
    socket.send(JSON.stringify({ type: "ping" }));
    await until(() => expect(received).toContainEqual({ type: "pong" }));
    received.splice(received.findIndex(({ type }) => type === "pong"), 1);
  };
  return { socket, received, opened, closed, caughtUp };
}

/** A phone that gets notifications. Its address starts with whose it is. */
export async function addDevice({ agent, id }: Person, kinds?: string[]) {
  const endpoint = `https://push.example/${id}/${crypto.randomUUID()}`;
  await agent.post("/api/push/subscribe").send({ endpoint, keys: { p256dh: "key", auth: "auth" }, kinds }).expect(200);
  return endpoint;
}

const asked = [vi.spyOn(push, "pushToHousehold"), vi.spyOn(push, "pushToUser")];
/** Once every push that was asked for is over. A request asks for them before it answers, and does not wait for them. */
export const allSent = () => Promise.all(asked.flatMap(({ mock }) => mock.results.map(({ value }) => value)));
/** Counts what is sent from here on. What was asked for before is over first, or it would still be counted. */
export const countFromHere = async (send: { mockClear(): unknown }) => {
  await allSent();
  send.mockClear();
};

/** How many requests are waiting for something that another one holds. Only a real Postgres can say. */
export async function stuck(): Promise<number> {
  const { rows } = await db.execute(sql`select count(*)::int as count from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`);
  return rows[0].count as number;
}
export const untilStuck = (count: number) => until(async () => expect(await stuck()).toBe(count));

/** A bill as the form sends it. Split by hand unless told otherwise. */
export function bill(paidBy: string, shares: Record<string, number | string>, expense: object = {}) {
  const amount = Object.values(shares).reduce((sum: number, share) => sum + Math.round(Number(share) * 100), 0) / 100;
  return {
    expense: { id: crypto.randomUUID(), title: "Gas", amount, paidBy, date: "2026-12-29", splitType: "custom", ...expense },
    splits: Object.entries(shares).map(([userId, share]) => ({ userId, amount: share })),
  };
}
