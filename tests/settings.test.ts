import type { Server } from "http";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sendEmail } from "../server/email";
import { signUp, startApp } from "./helpers";

const email = { RESEND_API_KEY: "key", EMAIL_FROM: "hello@example.com", APP_URL: "https://home.example.com" };
const load = async (settings: Partial<typeof email>) => {
  vi.resetModules();
  for (const name of Object.keys(email)) vi.stubEnv(name, settings[name as keyof typeof email] ?? "");
  return (await import("../server/config")).config.email;
};

describe("the settings for profile photos", () => {
  it("are both there, or neither", async () => {
    const load = async (url: string, key: string) => {
      vi.resetModules();
      vi.stubEnv("SUPABASE_URL", url);
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", key);
      return (await import("../server/config")).config.photos;
    };
    expect(await load("", "")).toBeNull();
    expect(await load("https://photos.example.com", "key")).toEqual({ url: "https://photos.example.com", key: "key" });
    await expect(load("https://photos.example.com", "")).rejects.toThrow(/or neither/);
    await expect(load("", "key")).rejects.toThrow(/or neither/);
    vi.unstubAllEnvs();
  });
});

describe("the settings for email", () => {
  it("are all there, or none of them", async () => {
    expect(await load({})).toBeNull();
    expect(await load(email)).toEqual({ apiKey: "key", from: "hello@example.com", appUrl: "https://home.example.com" });
    for (const name of Object.keys(email)) await expect(load({ ...email, [name]: "" }), name).rejects.toThrow(/or none of them/);
    for (const wrong of ["home.example.com", "javascript:alert(1)"]) await expect(load({ ...email, APP_URL: wrong })).rejects.toThrow(/web address/);
  });
});

describe("a server that cannot send emails", () => {
  let server: Server;
  let url: string;
  beforeAll(async () => void ({ server, url } = await startApp()));
  afterAll(() => server.close());

  it("says so, and does not pretend that a link is on its way", async () => {
    expect((await request(url).get("/api/forgot-password").expect(200)).body).toEqual({ available: false });
    await request(url).post("/api/forgot-password").send({ email: "ana@example.com" }).expect(503);
    await request(url).post("/api/reset-password").send({ token: "x", password: "new-password" }).expect(503);
    const send = vi.spyOn(globalThis, "fetch");
    await sendEmail("ana@example.com", "Hello", "Hello");
    expect(send).not.toHaveBeenCalled();
    send.mockRestore();
  });
});

describe("a server without photo storage", () => {
  let server: Server;
  let url: string;
  beforeAll(async () => void ({ server, url } = await startApp()));
  afterAll(() => server.close());

  it("says so, so the app does not offer it", async () => {
    expect((await request(url).get("/api/user/profile-image").expect(200)).body).toEqual({ available: false });
    const { agent } = await signUp(url, "Ana");
    const { body } = await agent.post("/api/user/profile-image").attach("profileImage", Buffer.from([0xff, 0xd8, 0xff, 0xe0]), "me.jpg").expect(503);
    expect(body.message).toBe("This server cannot keep profile photos.");
  });
});
