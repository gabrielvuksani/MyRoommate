import type { Server } from "http";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../server/db";
import { listingPhotos, typedListingSchema } from "../shared/schema";
import { newAddress, signUp, startApp, type Person } from "./helpers";

let server: Server;
let url: string;
let ana: Person;
let ben: Person;

const listing = {
  title: "Sunny room",
  rent: 900,
  location: "1 Main St",
  city: "Toronto",
  availableFrom: "2027-01-01",
  roomType: "private",
  housingType: "apartment",
  contactInfo: "host@example.com",
};
const jpeg = (size = 200) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size, 1)]);

function post(person: Person, changes: object = {}, photos: Buffer[] = []) {
  const call = person.agent.post("/api/roommate-listings").set("X-Forwarded-For", newAddress()).field("listing", JSON.stringify({ ...listing, ...changes }));
  photos.forEach((photo, i) => call.attach("photos", photo, { filename: `${i}.jpg`, contentType: "image/jpeg" }));
  return call;
}
const list = async (query = "") => (await request(url).get(`/api/roommate-listings${query}`).expect(200)).body;

beforeAll(async () => {
  ({ server, url } = await startApp());
  [ana, ben] = await Promise.all([signUp(url, "Ana"), signUp(url, "Ben")]);
});
afterAll(() => server.close());

describe("reading listings", () => {
  it("is open to everyone, without the host's private details", async () => {
    const { id } = (await post(ana).expect(200)).body;
    const everywhere = [
      (await list()).find((l: any) => l.id === id),
      (await request(url).get(`/api/roommate-listings/${id}`).expect(200)).body,
      (await ana.agent.get("/api/roommate-listings/my").expect(200)).body[0],
    ];
    for (const { creator } of everywhere) {
      expect(Object.keys(creator).sort()).toEqual(["firstName", "id", "lastName", "profileColor", "profileImageUrl"]);
    }
  });
});

describe("removing listings", () => {
  it("is for whoever posted them", async () => {
    const { id } = (await post(ben).expect(200)).body;
    await ana.agent.delete(`/api/roommate-listings/${id}`).expect(404);
    await ben.agent.delete(`/api/roommate-listings/${id}`).expect(200);
    await request(url).get(`/api/roommate-listings/${id}`).expect(404);
  });

  it("takes the photos away too, and features the next newest one", async () => {
    const first = (await post(ana, { title: "First" }).expect(200)).body;
    const second = (await post(ana, { title: "Second" }, [jpeg()]).expect(200)).body;
    expect((await list("?featured=true")).map((l: any) => l.id)).toEqual([second.id]);
    await ana.agent.delete(`/api/roommate-listings/${second.id}`).expect(200);
    expect((await list("?featured=true")).map((l: any) => l.id)).toEqual([first.id]);
    await ana.agent.get(second.images[0]).expect(404);
    expect(await db.select().from(listingPhotos).where(eq(listingPhotos.listingId, second.id))).toEqual([]);
  });

  it("cannot set what only the server decides", async () => {
    for (const field of [{ createdBy: ben.id }, { featured: true }, { images: ["x"] }]) await post(ana, field).expect(400);
  });

  it("cannot be free until a day before it is free from", async () => {
    const until = (availableTo: string | null) => post(ana, { availableFrom: "2027-08-01", availableTo });
    expect((await until("2027-05-01").expect(400)).body.message).toBe("This is before the day it is free from");
    for (const fine of ["2027-08-01", "2028-08-01", null]) await until(fine).expect(200);
    // The form says it along with whatever else is wrong.
    const { error } = typedListingSchema.safeParse({ availableFrom: "2027-08-01", availableTo: "2027-05-01" });
    expect(error!.issues.map(({ path }) => path[0])).toEqual(expect.arrayContaining(["rent", "city", "availableTo"]));
  });

  it("needs whole dollars, a rent above zero and an email", async () => {
    for (const wrong of [{ rent: 0 }, { rent: -500 }, { rent: 935.75 }, { utilities: -1 }, { utilities: 10.5 }, { contactInfo: "416-555-0199" }]) {
      const { body } = await post(ana, wrong).expect(400);
      expect(body.message, JSON.stringify(wrong)).toMatch(/whole dollars|more than zero|cannot be negative|valid email/);
    }
    expect((await post(ana, { utilities: 0 }).expect(200)).body.utilities).toBe(0);
  });
});

describe("posting many listings", () => {
  it("is limited", async () => {
    const from = newAddress();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await post(ana).set("X-Forwarded-For", from)).status);
    expect(statuses).toEqual([...Array(10).fill(200), 429]);
    await post(ben).expect(200);
  });

  it("is limited for a whole day too, because their photos stay in the database", async () => {
    const from = newAddress();
    const now = Date.now();
    const statuses: number[] = [];
    try {
      for (let i = 0; i < 21; i++) {
        vi.useFakeTimers({ toFake: ["Date"], now: now + Math.floor(i / 10) * 16 * 60_000 });
        statuses.push((await post(ana).set("X-Forwarded-For", from)).status);
      }
      expect(statuses).toEqual([...Array(20).fill(200), 429]);
      vi.setSystemTime(now + 24 * 60 * 60_000);
      await post(ana).set("X-Forwarded-For", from).expect(200);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("listing photos", () => {
  it("are sent as addresses, and each one is served on its own", async () => {
    const photos = [jpeg(300), jpeg(100), jpeg(200)];
    const { id, images } = (await post(ana, {}, photos).expect(200)).body;
    expect(images).toHaveLength(3);
    expect((await list()).find((l: any) => l.id === id).images).toEqual(images);
    for (const [i, address] of images.entries()) {
      const res = await request(url).get(address).expect(200);
      expect(res.headers).toMatchObject({ "content-type": "image/jpeg", "cache-control": "private, max-age=31536000, immutable" });
      expect(Buffer.compare(res.body, photos[i])).toBe(0);
    }
  });

  it("are at most ten JPEGs of a megabyte each", async () => {
    await post(ana, {}, Array(10).fill(jpeg())).expect(200);
    await post(ana, {}, Array(11).fill(jpeg())).expect(400);
    await post(ana, {}, [jpeg(1024 * 1024)]).expect(400);
    // Named as a JPEG, but it is not one.
    await post(ana, {}, [Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>")]).expect(400);
  });

  it("come with one short text and no more, so a form cannot fill the memory", async () => {
    expect((await post(ana, { description: "x".repeat(5001) }).expect(400)).body.message).toMatch(/up to 5000 characters/);
    await post(ana, { description: "😀".repeat(2500) }).expect(200);
    const long = "가".repeat(255); // three bytes each, and still all of it fits
    const everyField = { title: long, location: long, city: long, state: long, zipCode: long, university: long, distanceToCampus: long };
    await post(ana, { description: "가".repeat(5000), ...everyField }).expect(200);
    expect((await post(ana, { state: "x".repeat(24 * 1024) }).expect(413)).body.message).toBe("That is too long. Please shorten it and try again.");
    await post(ana).field("more", "text").expect(400);
  });

  it("need a sign-in to send, and nothing else takes a large body", async () => {
    await request(url).post("/api/roommate-listings").field("listing", JSON.stringify(listing)).expect(401);
    const large = { title: "Dishes", notes: "x".repeat(20 * 1024) };
    for (const path of ["/api/chores", "/api/roommate-listings"]) {
      expect((await ana.agent.post(path).send(large).expect(413)).body.message).toBe("That is too long. Please shorten it and try again.");
    }
  });
});
