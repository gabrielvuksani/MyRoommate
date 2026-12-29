import { createApp } from "./app";
import { config } from "./config";
import { createSessionStore } from "./db";
import { initializeStorage } from "./supabase";
import { startTimer, stopTimer } from "./timer";
import { log, serveStatic, setupVite } from "./vite";

const { app, server } = createApp({ sessionStore: createSessionStore() });
await initializeStorage();

// The page routes catch everything, so they come after the API.
if (config.isProduction) {
  serveStatic(app);
} else {
  await setupVite(app, server);
}

for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void stopTimer().then(() => process.exit()));
// Bills missed while the server was off come first, before anyone can move in or out.
await startTimer();

server.listen(config.port, "0.0.0.0", () => {
  log(`serving on port ${config.port}`);
  if (!config.vapid) log("push notifications and reminders are off: VAPID keys are not set");
  if (!config.email) log("password reset is off: RESEND_API_KEY, EMAIL_FROM and APP_URL are not set");
});
