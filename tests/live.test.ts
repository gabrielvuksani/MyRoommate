import type { Server } from "http";
import webpush from "web-push";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connect, newHousehold, settle, signUp, startApp } from "./helpers";

let server: Server;
let url: string;
let port: number;
let ours: Awaited<ReturnType<typeof newHousehold>>;
let theirs: Awaited<ReturnType<typeof newHousehold>>;

beforeAll(async () => {
  ({ server, url, port } = await startApp());
  ours = await newHousehold(url, "Ana", "Ben");
  theirs = await newHousehold(url, "Cleo", "Dov");
});
afterAll(() => server.close());

describe("live updates", () => {
  it("refuses people who are not signed in, not in a household, or on another site", async () => {
    const loner = await signUp(url, "Solo");
    expect(await connect(port, {}).opened).toBe(401);
    expect(await connect(port, { Cookie: loner.cookie }).opened).toBe(403);
    expect(await connect(port, { Cookie: ours.admin.cookie, Origin: "https://evil.example" }).opened).toBe(403);
  });

  it("delivers a message to the household and nobody else", async () => {
    const ben = connect(port, { Cookie: ours.member.cookie });
    const cleo = connect(port, { Cookie: theirs.admin.cookie });
    expect(await ben.opened).toBe(101);
    expect(await cleo.opened).toBe(101);
    // Claiming to be in our household changes nothing.
    cleo.socket.send(JSON.stringify({ type: "connect", userId: ours.admin.id, householdId: ours.household.id }));
    await settle();

    await ours.admin.agent.post("/api/messages").send({ content: "Dinner at 7" }).expect(200);
    await settle();
    expect(ben.received.find((m) => m.type === "new_message")?.message.content).toBe("Dinner at 7");
    expect(JSON.stringify(cleo.received)).not.toContain("Dinner");
    ben.socket.close();
    cleo.socket.close();
  });

  it("uses the real name for typing, not the one in the message", async () => {
    const ana = connect(port, { Cookie: ours.admin.cookie });
    const ben = connect(port, { Cookie: ours.member.cookie });
    await Promise.all([ana.opened, ben.opened]);
    ana.socket.send(JSON.stringify({ type: "user_typing", userName: "Landlord", userId: "x" }));
    await settle();
    expect(ben.received.find((m) => m.type === "user_typing")).toMatchObject({ userName: "Ana", userId: ours.admin.id });
    expect(ana.received.some((m) => m.type === "user_typing")).toBe(false);
    ana.socket.close();
    ben.socket.close();
  });

  it("cuts someone off as soon as they are removed", async () => {
    const home = await newHousehold(url, "Eve", "Finn");
    const finn = connect(port, { Cookie: home.member.cookie });
    await finn.opened;
    await home.admin.agent.delete(`/api/households/members/${home.member.id}`).expect(200);
    expect(await finn.closed).toBe(4001);
    expect(finn.received.some((m) => m.type === "user_kicked")).toBe(true);
  });
});

describe("push notifications", () => {
  const device = (n: number) => ({ endpoint: `https://push.example/${n}`, keys: { p256dh: "key", auth: "auth" } });
  const send = vi.spyOn(webpush, "sendNotification");
  beforeEach(() => void send.mockReset().mockResolvedValue({ statusCode: 201, body: "", headers: {} }));

  it("gives the browser the public key only", async () => {
    const { body } = await ours.admin.agent.get("/api/push/public-key").expect(200);
    expect(body).toEqual({ publicKey: process.env.VAPID_PUBLIC_KEY });
  });

  it("reaches the rest of the household, not the sender", async () => {
    await ours.admin.agent.post("/api/push/subscribe").send(device(1)).expect(200);
    await ours.member.agent.post("/api/push/subscribe").send(device(2)).expect(200);
    await ours.admin.agent.post("/api/messages").send({ content: "Pizza?" }).expect(200);
    await settle();
    expect(send.mock.calls.map(([subscription]) => subscription.endpoint)).toEqual([device(2).endpoint]);
    expect(JSON.parse(send.mock.calls[0][1] as string)).toMatchObject({ title: "Ana", body: "Pizza?", url: "/messages" });
  });

  it("follows whoever signed in on the device last", async () => {
    await ours.member.agent.post("/api/push/subscribe").send(device(3)).expect(200);
    await theirs.member.agent.post("/api/push/subscribe").send(device(3)).expect(200);
    await ours.admin.agent.post("/api/messages").send({ content: "Private" }).expect(200);
    await settle();
    expect(send.mock.calls.map(([s]) => s.endpoint)).not.toContain(device(3).endpoint);
  });

  it("stops using a subscription the browser has dropped", async () => {
    const me = await signUp(url, "Gil");
    await me.agent.post("/api/push/subscribe").send(device(4)).expect(200);
    send.mockRejectedValueOnce(Object.assign(new Error("gone"), { statusCode: 410 }));
    await me.agent.post("/api/push/test").expect(400);
    send.mockClear();
    await me.agent.post("/api/push/test").expect(400);
    expect(send).not.toHaveBeenCalled();
  });
});
