import type { Server } from "http";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../server/db";
import { storage } from "../server/storage";
import { tick } from "../server/timer";
import { unusedPhotos } from "../shared/schema";
import { deleteAccount, newAddress, newHousehold, startApp, type Person } from "./helpers";

// Stands in for Supabase: keeps the files it is sent, and can be told to fail.
const store = await vi.hoisted(async () => {
  const { createServer } = await import("http");
  const files = new Map<string, { type?: string; bytes: Buffer }>();
  const store = { files, down: false, buckets: [] as any[], server: undefined as any };
  store.server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part);
    const body = Buffer.concat(parts);
    const answer = (status: number, json: object) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(json));
    if (store.down) return answer(503, { message: "down" });
    if (req.url!.endsWith("/bucket")) {
      if (req.method === "POST") store.buckets.push(JSON.parse(body.toString()));
      return answer(200, store.buckets);
    }
    if (req.method === "DELETE") {
      for (const name of JSON.parse(body.toString()).prefixes) files.delete(name);
      return answer(200, []);
    }
    const name = decodeURIComponent(req.url!.split("/object/roommate-images/")[1]);
    files.set(name, { type: req.headers["content-type"], bytes: body });
    answer(200, { Id: "1", Key: `roommate-images/${name}` });
  });
  await new Promise<void>((resolve) => store.server.listen(0, "127.0.0.1", resolve));
  Object.assign(process.env, { SUPABASE_URL: `http://127.0.0.1:${store.server.address().port}`, SUPABASE_SERVICE_ROLE_KEY: "stand-in" });
  return store;
});

let server: Server;
let url: string;
let ana: Person, ben: Person;
beforeAll(async () => void ({ server, url } = await startApp()));
afterAll(() => {
  server.close();
  store.server.close();
});
beforeEach(async () => {
  ({ admin: ana, member: ben } = await newHousehold(url, "Ana", "Ben"));
  store.files.clear();
  store.down = false;
  await db.delete(unusedPhotos);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const jpeg = (content: string | number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), typeof content === "number" ? Buffer.alloc(content) : Buffer.from(content)]);
const upload = (person: Person, photo: Buffer, filename = "me.jpg") => person.agent.post("/api/user/profile-image").attach("profileImage", photo, { filename, contentType: "image/jpeg" });
const kept = () => [...store.files.values()].map(({ bytes }) => bytes.subarray(4).toString());
const later = (minutes: number) => tick(() => new Date(Date.now() + minutes * 60_000));

describe("a profile photo", () => {
  it("is offered, and its place takes nothing else", async () => {
    expect((await request(url).get("/api/user/profile-image").expect(200)).body).toEqual({ available: true });
    const { initializeStorage } = await import("../server/supabase");
    await initializeStorage();
    expect(store.buckets).toEqual([expect.objectContaining({ allowed_mime_types: ["image/jpeg"], file_size_limit: 1024 * 1024 })]);
  });

  it("has to be a real JPEG of up to a megabyte, and is always kept as one", async () => {
    const page = Buffer.from("<html><script>alert(1)</script></html>");
    expect((await upload(ana, page, "me.html").expect(400)).body.message).toBe("Photos must be JPEG");
    await upload(ana, jpeg(1024 * 1024)).expect(400);
    await ana.agent.post("/api/user/profile-image").attach("somethingElse", jpeg("x"), "me.jpg").expect(400);
    await ana.agent.post("/api/user/profile-image").expect(400);
    expect(store.files.size).toBe(0);

    const { body } = await upload(ana, jpeg("Ana"), "me.html").expect(200);
    const [[name, { type }]] = [...store.files];
    expect(name).toMatch(new RegExp(`^profiles/${ana.id}-[\\w-]+\\.jpg$`));
    expect(type).toBe("image/jpeg");
    expect(body.profileImageUrl).toBe(`${process.env.SUPABASE_URL}/storage/v1/object/public/roommate-images/${name}`);
    expect((await ben.agent.get("/api/households/current")).text).toContain(name);
  });
});

describe("many photos", () => {
  it("are refused before they are read, whoever at that address sends them", async () => {
    const page = Buffer.from("<html></html>"); // read, it would be a 400
    const from = newAddress();
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await upload([ana, ben][i % 2], page).set("X-Forwarded-For", from)).status);
    expect(statuses).toEqual([...Array(20).fill(400), 429]);
  });
});

describe("taking a photo away", () => {
  it("only counts for the one they were asked about", async () => {
    const asked = (await upload(ana, jpeg("asked about")).expect(200)).body.profileImageUrl;
    const newer = (await upload(ana, jpeg("newer")).expect(200)).body.profileImageUrl; // from another device, meanwhile
    expect((await ana.agent.delete("/api/user/profile-image").send({ photo: asked }).expect(409)).body.message).toMatch(/photo has changed/);
    await ana.agent.delete("/api/user/profile-image").expect(400);
    expect((await ana.agent.get("/api/user")).body.profileImageUrl).toBe(newer);
    await ana.agent.delete("/api/user/profile-image").send({ photo: newer }).expect(200);
  });
});

describe("a photo nobody uses any more", () => {
  it("is really removed after it was replaced, taken away, or its account deleted", async () => {
    await upload(ana, jpeg("first")).expect(200);
    await upload(ana, jpeg("second")).expect(200);
    await later(0);
    expect(kept().join()).toMatch(/second/);
    expect(kept().join()).not.toMatch(/first/);
    const photo = (await ana.agent.get("/api/user")).body.profileImageUrl;
    expect((await ana.agent.delete("/api/user/profile-image").send({ photo }).expect(200)).body.profileImageUrl).toBeNull();
    await later(0);
    expect(store.files.size).toBe(0);
    await upload(ben, jpeg("Ben")).expect(200);
    await deleteAccount(ben);
    await later(0);
    expect(store.files.size).toBe(0);
    expect(await db.select().from(unusedPhotos)).toEqual([]);
  });

  it("is tried again for as long as the photo storage is away, also after a restart", async () => {
    await upload(ben, jpeg("Ben")).expect(200);
    store.down = true;
    await deleteAccount(ben); // which does not wait for it
    for (const minute of [0, 1, 2]) await later(minute);
    expect(store.files.size).toBe(1);
    store.down = false;
    await later(3);
    expect(store.files.size).toBe(0);
    expect(await db.select().from(unusedPhotos)).toEqual([]);
  });

  it("is never left behind by two uploads at once", async () => {
    await upload(ana, jpeg("before")).expect(200);
    await Promise.all(["one", "two", "three"].map((name) => upload(ana, jpeg(name)).expect(200)));
    const { profileImageUrl } = (await ana.agent.get("/api/user")).body;
    await later(0);
    expect([...store.files.keys()]).toEqual([profileImageUrl.split("/roommate-images/")[1]]);
    expect(await db.select().from(unusedPhotos)).toEqual([]);
  });

  it("is removed when saving it broke off halfway, but not while that may still be going on", async () => {
    const save = vi.spyOn(storage, "setProfilePhoto").mockRejectedValueOnce(new Error("no database")).mockResolvedValueOnce(undefined);
    await upload(ana, jpeg("lost")).expect(500);
    await upload(ana, jpeg("account gone")).expect(401);
    save.mockRestore();
    await later(1);
    expect(store.files.size).toBe(2);
    await later(61);
    expect(store.files.size).toBe(0);
    store.down = true;
    expect((await upload(ana, jpeg("no storage")).expect(503)).body.message).toBe("The photo could not be saved. Please try again.");
    expect((await ana.agent.get("/api/user")).body.profileImageUrl).toBeNull();
  });
});
