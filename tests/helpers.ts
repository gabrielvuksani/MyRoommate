import type { AddressInfo } from "net";
import request from "supertest";
import { WebSocket } from "ws";
import { createApp } from "../server/app";
import { createSessionStore } from "../server/db";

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
  const cookie = res.headers["set-cookie"][0].split(";")[0];
  return { agent, cookie, email, id: res.body.id as string };
}

export type Person = Awaited<ReturnType<typeof signUp>>;

/** The home on someone's screen, or null. The app sends it along with everything that moves them. */
export async function homeOf({ agent }: Person): Promise<string | null> {
  const { status, body } = await agent.get("/api/households/current");
  return status === 200 ? body.id : null;
}

// Every way to move, as the app does it. The last thing is the answer it should get.
export const createHome = async (person: Person, more: object = {}, status = 200) =>
  person.agent.post("/api/households").send({ name: "Maple Street", timeZone: ZONE, home: await homeOf(person), ...more }).expect(status);
export const join = async (person: Person, inviteCode: string, more: object = {}, status = 200) =>
  person.agent.post("/api/households/join").set("X-Forwarded-For", newAddress()).send({ inviteCode, home: await homeOf(person), ...more }).expect(status);
export const leave = async (person: Person, more: object = {}, status = 200) =>
  person.agent.post("/api/households/leave").send({ home: await homeOf(person), ...more }).expect(status);
export const removeMember = async (admin: Person, member: Person, status = 200) =>
  admin.agent.delete(`/api/households/members/${member.id}`).send({ home: await homeOf(admin) }).expect(status);
export const deleteHome = async (person: Person, status = 200) =>
  person.agent.delete("/api/households/current").send({ home: await homeOf(person) }).expect(status);
export const deleteAccount = async (person: Person, more: object = {}, status = 200) =>
  person.agent.delete("/api/user").send({ password: "correct-horse", home: await homeOf(person), ...more }).expect(status);

/** Moves two people into a new home, wherever they lived before. */
export async function moveIn(admin: Person, member: Person): Promise<{ id: string; inviteCode: string }> {
  const { body } = await createHome(admin, { confirmDelete: true });
  await join(member, body.inviteCode, { confirmDelete: true });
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
  return { socket, received, opened, closed };
}

/** A phone that gets notifications. Its address starts with whose it is. */
export async function addDevice({ agent, id }: Person, kinds?: string[]) {
  const endpoint = `https://push.example/${id}/${crypto.randomUUID()}`;
  await agent.post("/api/push/subscribe").send({ endpoint, keys: { p256dh: "key", auth: "auth" }, kinds }).expect(200);
  return endpoint;
}

export const settle = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

/** A bill as the form sends it. Split by hand unless told otherwise. */
export function bill(paidBy: string, shares: Record<string, number | string>, expense: object = {}) {
  const amount = Object.values(shares).reduce((sum: number, share) => sum + Math.round(Number(share) * 100), 0) / 100;
  return {
    expense: { id: crypto.randomUUID(), title: "Gas", amount, paidBy, date: "2026-12-29", splitType: "custom", ...expense },
    splits: Object.entries(shares).map(([userId, share]) => ({ userId, amount: share })),
  };
}
