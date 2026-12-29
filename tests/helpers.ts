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
  const res = await agent
    .post("/api/register")
    .send({ email, password: "correct-horse", firstName, lastName: "Tester", phoneNumber: "555-0100", dateOfBirth: "1999-01-02" })
    .expect(201);
  const cookie = res.headers["set-cookie"][0].split(";")[0];
  return { agent, cookie, email, id: res.body.id as string };
}

export type Person = Awaited<ReturnType<typeof signUp>>;

export async function newHousehold(url: string, adminName: string, memberName: string) {
  const admin = await signUp(url, adminName);
  const member = await signUp(url, memberName);
  const household = (await admin.agent.post("/api/households").send({ name: `${adminName}'s place` }).expect(200)).body;
  await member.agent.post("/api/households/join").send({ inviteCode: household.inviteCode }).expect(200);
  return { admin, member, household };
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
