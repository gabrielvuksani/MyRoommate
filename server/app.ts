import express, { type NextFunction, type Request, type Response } from "express";
import { createServer } from "http";
import type session from "express-session";
import { setupAuth } from "./auth";
import { HttpError } from "./errors";
import { setupRealtime } from "./realtime";
import { registerRoutes } from "./routes";

export function createApp(options: { sessionStore: session.Store }) {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set({ "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin" });
    next();
  });

  app.use(express.json({ limit: "20kb" })); // the longest message fits in any language

  app.use("/api", (req, res, next) => {
    const start = Date.now();
    res.on("finish", () => {
      console.log(`${req.method} ${req.baseUrl}${req.path} ${res.statusCode} in ${Date.now() - start}ms`);
    });
    next();
  });

  const sessionMiddleware = setupAuth(app, options.sessionStore);
  registerRoutes(app);
  app.use("/api", (_req, res) => res.status(404).json({ message: "Not found" }));

  app.use(handleErrors);

  const server = createServer(app);
  setupRealtime(server, sessionMiddleware);
  return { app, server };
}

function handleErrors(err: any, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  if (err instanceof HttpError) return res.status(err.status).json({ message: err.message });
  // Class 22 is Postgres refusing a value, such as a date before the year 1.
  if (err.cause?.code?.startsWith("22")) {
    return res.status(400).json({ message: "Something you entered cannot be saved. Please check it and try again." });
  }
  if (err.type === "entity.too.large" || err.code === "LIMIT_FIELD_VALUE") return res.status(413).json({ message: "That is too long. Please shorten it and try again." });
  const status = err.status || err.statusCode || (err.name === "MulterError" ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ message: status >= 500 ? "Something went wrong. Please try again." : err.message });
}
