import type { IncomingMessage, Server } from "http";
import type { Duplex } from "stream";
import type { RequestHandler } from "express";
import type { SessionData } from "express-session";
import { WebSocketServer, WebSocket } from "ws";
import type { Changed, LiveMessage } from "@shared/live";
import { storage } from "./storage";

interface Client {
  userId: string;
  sessionId: string;
  householdId: string;
  name: string;
  alive: boolean;
}

const clients = new Map<WebSocket, Client>();
/** Lines one person can have open at once. Each stays for as long as they like, and a server only has so many. */
const MAX_LINES = 20;

function send(socket: WebSocket, data: LiveMessage) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
}

export function broadcast(householdId: string, data: LiveMessage, exceptUserId?: string) {
  clients.forEach((client, socket) => {
    if (client.householdId === householdId && client.userId !== exceptUserId) send(socket, data);
  });
}

/** Has everyone at home fetch the latest of something. */
export function announce(householdId: string, what: Changed) {
  broadcast(householdId, { type: "changed", what });
}

/** Tells the app to check again who is signed in and where they live. */
const CHECK_AGAIN = 4001;

function disconnect(matches: (client: Client) => boolean) {
  clients.forEach((client, socket) => {
    if (!matches(client)) return;
    clients.delete(socket);
    socket.close(CHECK_AGAIN);
  });
}

/** Once someone is no longer in the household. */
export const disconnectUser = (userId: string) => disconnect((client) => client.userId === userId);
/** Once someone has signed out on one device. */
export const disconnectSession = (sessionId: string) => disconnect((client) => client.sessionId === sessionId);

function sameOrigin(req: IncomingMessage): boolean {
  if (!req.headers.origin) return true; // Not a browser, so there is no cookie to abuse.
  try {
    return new URL(req.headers.origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/** Says no and hangs up, also on someone who would keep their side open. */
function refuse(socket: Duplex, status: string) {
  socket.once("finish", () => socket.destroy());
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
}

/** Live updates on /ws. Who you are comes from your sign-in session, never from the message. */
export function setupRealtime(server: Server, sessionMiddleware: RequestHandler) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  server.on("upgrade", (req, socket, head) => {
    // From here on nobody else looks after this line: an error nobody hears stops the server, and one that gets no
    // answer stays open.
    socket.on("error", () => socket.destroy());
    if (URL.parse(req.url ?? "/", "http://localhost")?.pathname !== "/ws") {
      const isAlone = server.listenerCount("upgrade") === 1; // In development Vite listens here too, for lines of its own.
      if (isAlone) refuse(socket, "404 Not Found");
      return;
    }
    if (!sameOrigin(req)) return refuse(socket, "403 Forbidden");

    sessionMiddleware(req as any, {} as any, async () => {
      try {
        const userId = (req as any).session?.passport?.user as string | undefined;
        const user = userId ? await storage.getUser(userId) : undefined;
        if (!user) return refuse(socket, "401 Unauthorized");
        const membership = await storage.getUserHousehold(user.id);
        if (!membership) return refuse(socket, "403 Forbidden");
        if ([...clients.values()].filter((client) => client.userId === user.id).length >= MAX_LINES) return refuse(socket, "429 Too Many Requests");

        wss.handleUpgrade(req, socket, head, (ws) => {
          const client: Client = {
            userId: user.id,
            sessionId: (req as any).sessionID,
            householdId: membership.household.id,
            name: user.firstName || "Someone",
            alive: true,
          };
          clients.set(ws, client);
          onConnection(ws);
          // They may have been removed or signed out while this was opening. From here on,
          // that closes the connection, so one more look is enough.
          isStillWelcome(client, (req as any).sessionStore)
            .catch(() => false)
            .then((welcome) => welcome || disconnect((other) => other === client));
        });
      } catch (error) {
        console.error("Live connection failed:", error);
        refuse(socket, "500 Internal Server Error");
      }
    });
  });

  const heartbeat = setInterval(() => {
    clients.forEach((client, socket) => {
      if (!client.alive) return socket.terminate();
      client.alive = false;
      socket.ping();
    });
  }, 30_000);
  server.on("close", () => clearInterval(heartbeat));
}

/** Whether someone is still signed in here and still lives there. */
async function isStillWelcome({ userId, sessionId, householdId }: Client, store: Express.SessionStore): Promise<boolean> {
  const session = await new Promise<SessionData | null | undefined>((resolve, reject) =>
    store.get(sessionId, (error, found) => (error ? reject(error) : resolve(found))),
  );
  if ((session as any)?.passport?.user !== userId) return false;
  return (await storage.getUserHousehold(userId))?.householdId === householdId;
}

function onConnection(ws: WebSocket) {
  ws.on("pong", () => {
    const client = clients.get(ws);
    if (client) client.alive = true;
  });
  ws.on("close", () => clients.delete(ws));
  ws.on("error", () => ws.terminate());

  ws.on("message", (raw) => {
    const client = clients.get(ws);
    if (!client) return;
    let type: unknown;
    try {
      type = JSON.parse(raw.toString()).type;
    } catch {
      return;
    }
    if (type === "ping") return send(ws, { type: "pong" });
    if (type === "user_typing" || type === "user_stopped_typing") {
      broadcast(client.householdId, { type, userId: client.userId, userName: client.name }, client.userId);
    }
  });

  send(ws, { type: "connection_confirmed", home: clients.get(ws)!.householdId });
}
