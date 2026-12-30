import { execFileSync } from "child_process";
import { createECDH, randomBytes } from "crypto";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import type { ServerResponse } from "http";
import { createServer, type Server } from "https";
import { createSocket, type Socket } from "dgram";
import dns from "dns";
import { Resolver } from "dns/promises";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import path from "path";
import webpush from "web-push";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isPlainlyPrivate, isPublicAddress } from "../server/addresses";
import { deliver, LIMIT } from "../server/deliver";
import { newHousehold, startApp, until } from "./helpers";

const internet = ["8.8.8.8", "172.32.0.1", "100.128.0.1", "2607:f8b0:4006:80a::200a", "2a00:1450:4001:80b::200a"];
const reserved = [
  "0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1", "127.255.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1",
  "198.18.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "fc00::1", "fd12::1", "fe80::1", "ff02::1", "2001:db8::1", "2001::1",
  // IPv4 written as IPv6, in the ways there are.
  "::ffff:10.0.0.1", "::ffff:a00:1", "::10.0.0.1", "64:ff9b::a00:1", "2002:a00:1::",
];

describe("the addresses it may connect to", () => {
  it("are the ones on the internet", () => {
    for (const address of internet) expect(isPublicAddress(address), address).toBe(true);
    for (const address of [...reserved, "example.com", ""]) expect(isPublicAddress(address), address).toBe(false);
  });

  it("are looked at early too, where the address says it already, however it is written", () => {
    const plain = [
      "localhost", "localhost.", "LOCALHOST", "app.localhost", "router", "nas.local", "db.internal", "127.0.0.1", "127.1", "2130706433", "0x7f.1",
      "017700000001", "10.0.0.1:8443", "[::1]", "[::ffff:10.0.0.1]", "[64:ff9b::a00:1]", "user:password@127.0.0.1",
    ];
    for (const host of plain) expect(isPlainlyPrivate(`https://${host}/x`), host).toBe(true);
    for (const host of ["fcm.googleapis.com", "web.push.apple.com", "updates.push.services.mozilla.com", "8.8.8.8", "localhost.example.com"]) {
      expect(isPlainlyPrivate(`https://${host}/x`), host).toBe(false);
    }
  });
});

/** A name server on this Mac. It says what a name leads to, or nothing at all. */
async function nameServer(answers: (name: string, isIPv6: boolean) => string | null | undefined) {
  const asked = new Set<string>();
  const socket: Socket = createSocket("udp4");
  socket.on("message", (question, from) => {
    const parts: string[] = [];
    let at = 12;
    for (; question[at] > 0; at += question[at] + 1) parts.push(question.toString("latin1", at + 1, at + 1 + question[at]));
    const [name, isIPv6] = [parts.join("."), question.readUInt16BE(at + 1) === 28];
    asked.add(name);
    const address = answers(name, isIPv6);
    if (address === undefined) return; // It never answers.
    const data = Buffer.from(address === null ? [] : address.split(".").map(Number));
    const head = Buffer.from(question.subarray(0, at + 5));
    head.writeUInt16BE(0x8180, 2);
    head.writeUInt16BE(address === null ? 0 : 1, 6);
    head.fill(0, 8, 12);
    const answer = address === null ? data : Buffer.concat([Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4]), data]);
    socket.send(Buffer.concat([head, answer]), from.port, from.address);
  });
  await new Promise<void>((resolve) => socket.bind(0, "127.0.0.1", resolve));
  const resolver = (timeout = 1_500) => {
    const one = new Resolver({ timeout, tries: 2 });
    one.setServers([`127.0.0.1:${socket.address().port}`]);
    return one;
  };
  return { asked, resolver, close: () => socket.close() };
}

describe("handing a push to its push service", () => {
  let server: Server;
  let names: Awaited<ReturnType<typeof nameServer>>;
  let port: number;
  const asked: string[] = [];
  const open = new Set<ServerResponse>();
  const answers: Record<string, (res: ServerResponse) => void> = {
    "/ok": (res) => res.writeHead(201).end(),
    "/gone": (res) => res.writeHead(410).end(),
    // Says there is more, and then the line drops.
    "/cut": (res) => {
      res.writeHead(201, { "Content-Length": "100" }).write("half");
      setTimeout(() => res.socket?.destroy(), 100);
    },
    "/drip": (res) => {
      res.writeHead(201).write(".");
      const drops = setInterval(() => res.write("."), 200);
      res.on("close", () => clearInterval(drops));
    },
    "/endless": (res) => {
      res.writeHead(201);
      const more = () => {
        while (res.write(Buffer.alloc(1 << 20)));
        res.once("drain", more);
      };
      more();
    },
    "/redirect": (res) => res.writeHead(307, { Location: `https://127.0.0.1:${port}/inside` }).end(),
    "/closed": (res) => void res.socket?.destroy(),
    "/upgrade": (res) => void res.socket?.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n"),
    "/silent": () => {},
    // A little of the answer at a time, but never its end.
    "/slow-headers": (res) => {
      res.socket?.write("HTTP/1.1 201 Created\r\n");
      const lines = setInterval(() => res.socket?.write("X-More: yes\r\n"), 300);
      res.socket?.on("close", () => clearInterval(lines));
    },
  };

  beforeAll(async () => {
    // Test keys that the servers here use. Only this process trusts them.
    const folder = mkdtempSync(path.join(tmpdir(), "push-"));
    const [key, cert] = ["key.pem", "cert.pem"].map((file) => path.join(folder, file));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-keyout", key, "-out", cert], { stdio: "ignore" });
    server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
      asked.push(req.url!);
      open.add(res);
      req.resume().on("end", () => answers[req.url!](res));
    });
    rmSync(folder, { recursive: true });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
    // "here" leads to this Mac, "both" to a private place as well, "half" only ever hears about IPv4, and nobody knows the rest.
    names = await nameServer((name, isIPv6) => {
      if (name.startsWith("half")) return isIPv6 ? undefined : "127.0.0.1";
      return isIPv6 ? null : name.startsWith("here") ? "127.0.0.1" : name.startsWith("private") ? "10.0.0.1" : null;
    });
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    webpush.setVapidDetails("mailto:test@example.com", process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  });
  afterAll(() => {
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    server.closeAllConnections();
    server.close();
    names.close();
  });
  beforeEach(() => void asked.splice(0));

  const phone = createECDH("prime256v1");
  phone.generateKeys();
  const keys = { p256dh: phone.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") };
  const send = (address: string, mayConnect?: (address: string) => boolean, resolver = names.resolver()) =>
    deliver({ endpoint: address, keys }, JSON.stringify({ title: "Bins" }), { TTL: 60, topic: "bins", urgency: "high" }, { mayConnect, resolver });
  /** This Mac counts as the internet, for tests only. */
  const here = (address: string) => address === "127.0.0.1";
  const sendHere = (path: string, host = "127.0.0.1") => send(`https://${host}:${port}${path}`, here);

  it("says what it answered", async () => {
    expect(await sendHere("/ok")).toBe(201);
    expect(await sendHere("/ok", "here.example.com")).toBe(201);
    expect(await sendHere("/gone")).toBe(410);
  });

  it("is over once the answer starts, whatever comes after that", async () => {
    const [before, started] = [process.memoryUsage().rss, Date.now()];
    expect(await Promise.all(["/cut", "/drip", "/endless"].map((path) => sendHere(path)))).toEqual([201, 201, 201]);
    expect(Date.now() - started).toBeLessThan(LIMIT); // none of them ran into it
    await until(() => expect([...open].filter((res) => !res.destroyed && !res.writableEnded)).toEqual([])); // hung up on
    expect(process.memoryUsage().rss - before).toBeLessThan(200 * 1024 * 1024);
  });

  it("does not go where the answer points", async () => {
    expect(await sendHere("/redirect")).toBe(307);
    expect(asked).toEqual(["/redirect"]);
  });

  it("gives up after a few seconds for everything together", async () => {
    const started = Date.now();
    const results = await Promise.allSettled(["/closed", "/upgrade", "/silent", "/slow-headers"].map((path) => sendHere(path)));
    expect(results.map(({ status }) => status)).toEqual(Array(4).fill("rejected"));
    expect(Date.now() - started).toBeLessThan(LIMIT * 2); // together, and not one after the other
  });

  it("never connects to this machine or its network, unless a test says so", async () => {
    // By number there is no name to look up, and a name is only found out about when connecting.
    for (const host of ["127.0.0.1", "[::ffff:127.0.0.1]", "here.example.com", "private.example.com"]) {
      await expect(send(`https://${host}:${port}/ok`), host).rejects.toThrow(/not an address on the internet/);
    }
    expect(asked).toEqual([]);
  });

  it("tries only those addresses of a name that pass", async () => {
    const resolver = names.resolver();
    vi.spyOn(resolver, "resolve4").mockResolvedValue(["10.0.0.1", "127.0.0.1"] as any);
    vi.spyOn(resolver, "resolve6").mockResolvedValue(["fd12::1"] as any);
    const seen: string[] = [];
    expect(await send(`https://both.example.com:${port}/ok`, (address) => seen.push(address) > 0 && here(address), resolver)).toBe(201);
    expect(seen).toEqual(["10.0.0.1", "127.0.0.1", "fd12::1"]);
    expect(asked).toEqual(["/ok"]);
  });

  it("gets there when a name server only ever answers for one kind of address", async () => {
    expect(await sendHere("/ok", "half.example.com")).toBe(201);
    await expect(sendHere("/ok", "nobody.example.com")).rejects.toThrow(/no address for nobody.example.com/);
  });

  it("holds up nothing else while a name server never answers, and stops asking when its time is over", async () => {
    const app = await startApp();
    const { admin } = await newHousehold(app.url, "Ana", "Ben"); // who live somewhere else
    const silent = await nameServer(() => undefined);
    const resolvers = Array.from({ length: 10 }, () => silent.resolver(60_000)); // so that only the time limit ends them
    const cancelled = resolvers.map((resolver) => vi.spyOn(resolver, "cancel"));
    const timeIsUp = new AbortController();
    const over: string[] = [];
    const stuck = resolvers.map((resolver, i) =>
      deliver({ endpoint: `https://device-${i}.tarpit.example.com/x`, keys }, "{}", { TTL: 60 }, { resolver, limit: timeIsUp.signal }).then(() => over.push("sent"), (error) => over.push(error.name)));
    await until(() => expect(silent.asked.size).toBe(10)); // each one asks by itself, and none takes a thread

    const usual = await Promise.all(Array.from({ length: 8 }, () => dns.promises.lookup("localhost")));
    expect(usual[0].address).toBeTruthy();
    for (const path of ["chores", "expenses", "households/current"]) await admin.agent.get(`/api/${path}`).expect(200);
    await admin.agent.post("/api/login").send({ email: admin.email, password: "correct-horse" }).expect(200); // passwords need those threads too
    expect(over).toEqual([]); // All of that was done while every one of them was still waiting.

    timeIsUp.abort();
    await Promise.all(stuck);
    expect(over).toEqual(Array(10).fill("AbortError"));
    await until(() => cancelled.forEach((cancel) => expect(cancel).toHaveBeenCalled()));
    silent.close();
    app.server.close();
  });
});
