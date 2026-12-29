import type { AddressInfo } from "net";
import session from "express-session";
import request from "supertest";
import { WebSocket } from "ws";
import { createApp } from "../server/app";

export async function startApp() {
  const { server } = createApp({ sessionStore: new session.MemoryStore() });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { server, port, url: `http://127.0.0.1:${port}` };
}

let count = 0;

export async function signUp(url: string, firstName: string) {
  const agent = request.agent(url);
  const email = `${firstName.toLowerCase()}${++count}@example.com`;
  agent.set("X-Forwarded-For", `198.51.100.${count}`); // The limits on tries count each address.
  const res = await agent
    .post("/api/register")
    .send({ email, password: "correct-horse", firstName, lastName: "Tester", phoneNumber: "555-0100", dateOfBirth: "1999-01-02" })
    .expect(201);
  const cookie = res.headers["set-cookie"][0].split(";")[0];
  return { agent, cookie, email, id: res.body.id as string };
}

export type Person = Awaited<ReturnType<typeof signUp>>;

/** Moves two people into a new home, wherever they lived before. */
export async function moveIn(admin: Person, member: Person): Promise<{ id: string; inviteCode: string }> {
  const { body } = await admin.agent.post("/api/households").send({ name: "Maple Street", confirmDelete: true }).expect(200);
  await member.agent.post("/api/households/join").send({ inviteCode: body.inviteCode, confirmDelete: true }).expect(200);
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

export const settle = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

/** A bill as the form sends it. Split by hand unless told otherwise. */
export function bill(paidBy: string, shares: Record<string, number | string>, expense: object = {}) {
  const amount = Object.values(shares).reduce((sum: number, share) => sum + Math.round(Number(share) * 100), 0) / 100;
  return {
    expense: { id: crypto.randomUUID(), title: "Gas", amount, paidBy, date: "2026-12-29", splitType: "custom", ...expense },
    splits: Object.entries(shares).map(([userId, share]) => ({ userId, amount: share })),
  };
}
