import { execFileSync } from "child_process";
import { createECDH, randomBytes } from "crypto";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import type { ServerResponse } from "http";
import { createServer, type Server } from "https";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import path from "path";
import webpush from "web-push";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isPlainlyPrivate, isPublicAddress } from "../server/addresses";
import { deliver } from "../server/deliver";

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

describe("handing a push to its push service", () => {
  let server: Server;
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
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    webpush.setVapidDetails("mailto:test@example.com", process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  });
  afterAll(() => {
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    server.closeAllConnections();
    server.close();
  });
  beforeEach(() => void asked.splice(0));

  const phone = createECDH("prime256v1");
  phone.generateKeys();
  const keys = { p256dh: phone.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") };
  const send = (address: string, ...rule: ((address: string) => boolean)[]) =>
    deliver({ endpoint: address, keys }, JSON.stringify({ title: "Bins" }), { TTL: 60, topic: "bins", urgency: "high" }, ...rule);
  /** This Mac counts as the internet, for tests only. */
  const here = (address: string) => address === "127.0.0.1";
  const sendHere = (path: string, host = "127.0.0.1") => send(`https://${host}:${port}${path}`, here);

  it("says what it answered", async () => {
    expect(await sendHere("/ok")).toBe(201);
    expect(await sendHere("/ok", "localhost")).toBe(201);
    expect(await sendHere("/gone")).toBe(410);
  });

  it("is over once the answer starts, whatever comes after that", async () => {
    const [before, started] = [process.memoryUsage().rss, Date.now()];
    expect(await Promise.all(["/cut", "/drip", "/endless"].map((path) => sendHere(path)))).toEqual([201, 201, 201]);
    expect(Date.now() - started).toBeLessThan(2000);
    await vi.waitFor(() => expect([...open].filter((res) => !res.destroyed && !res.writableEnded)).toEqual([]), 2000); // hung up on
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
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("never connects to this machine or its network, unless a test says so", async () => {
    // By number there is no name to look up, and a name is only found out about when connecting.
    for (const host of ["127.0.0.1", "[::ffff:127.0.0.1]", "localhost"]) {
      await expect(send(`https://${host}:${port}/ok`), host).rejects.toThrow(/not an address on the internet/);
    }
    expect(asked).toEqual([]);
  });

  it("tries only those addresses of a name that pass", async () => {
    // On most machines this name leads to ::1 as well.
    const seen: string[] = [];
    expect(await send(`https://localhost:${port}/ok`, (address) => seen.push(address) > 0 && here(address))).toBe(201);
    expect(seen).toContain("127.0.0.1");
    await expect(send(`https://localhost:${port}/ok`, (address) => address === "192.0.2.1")).rejects.toThrow(/not an address on the internet/);
    expect(asked).toEqual(["/ok"]);
  });
});
