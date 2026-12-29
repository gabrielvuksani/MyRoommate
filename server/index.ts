import { createApp } from "./app";
import { config } from "./config";
import { createSessionStore } from "./db";
import { initializeStorage } from "./supabase";
import { log, serveStatic, setupVite } from "./vite";

const { app, server } = createApp({ sessionStore: createSessionStore() });
await initializeStorage();

// The page routes catch everything, so they come after the API.
if (config.isProduction) {
  serveStatic(app);
} else {
  await setupVite(app, server);
}

server.listen(config.port, "0.0.0.0", () => {
  log(`serving on port ${config.port}`);
  if (!config.vapid) log("push notifications are off: VAPID keys are not set");
});
