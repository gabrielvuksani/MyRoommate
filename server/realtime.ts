import type { IncomingMessage, Server } from "http";
import type { Duplex } from "stream";
import type { RequestHandler } from "express";
import { WebSocketServer, WebSocket } from "ws";
import { storage } from "./storage";

interface Client {
  userId: string;
  householdId: string;
  name: string;
  alive: boolean;
}

const clients = new Map<WebSocket, Client>();

function send(socket: WebSocket, data: unknown) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
}

export function broadcast(householdId: string, data: object, exceptUserId?: string) {
  clients.forEach((client, socket) => {
    if (client.householdId === householdId && client.userId !== exceptUserId) send(socket, data);
  });
}

/** Ends someone's live connections once they are no longer in the household. */
export function disconnectUser(userId: string, lastMessage?: object) {
  clients.forEach((client, socket) => {
    if (client.userId !== userId) return;
    clients.delete(socket);
    if (lastMessage) send(socket, lastMessage);
    socket.close(4001, "No longer in this household");
  });
}

function sameOrigin(req: IncomingMessage): boolean {
  if (!req.headers.origin) return true; // Not a browser, so there is no cookie to abuse.
  try {
    return new URL(req.headers.origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function refuse(socket: Duplex, status: string) {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
}

/** Live updates on /ws. Who you are comes from your sign-in session, never from the message. */
export function setupRealtime(server: Server, sessionMiddleware: RequestHandler) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  server.on("upgrade", (req, socket, head) => {
    // Leave every other path alone. In development Vite uses this server too.
    if (new URL(req.url ?? "/", "http://localhost").pathname !== "/ws") return;
    socket.on("error", () => socket.destroy());
    if (!sameOrigin(req)) return refuse(socket, "403 Forbidden");

    sessionMiddleware(req as any, {} as any, async () => {
      try {
        const userId = (req as any).session?.passport?.user as string | undefined;
        const user = userId ? await storage.getUser(userId) : undefined;
        if (!user) return refuse(socket, "401 Unauthorized");
        const membership = await storage.getUserHousehold(user.id);
        if (!membership) return refuse(socket, "403 Forbidden");

        wss.handleUpgrade(req, socket, head, (ws) => {
          clients.set(ws, {
            userId: user.id,
            householdId: membership.household.id,
            name: user.firstName || "Someone",
            alive: true,
          });
          onConnection(ws);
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

  send(ws, { type: "connection_confirmed" });
}
