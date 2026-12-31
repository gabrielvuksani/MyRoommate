// Shows notifications, and says so when there is no connection. Nothing is ever stored.
const offlinePage = `<!DOCTYPE html>
<html lang="en">
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>myRoommate</title>
<style>
  body { min-height: 100dvh; margin: 0; padding: 24px; box-sizing: border-box; display: grid; place-content: center; text-align: center; font: 16px/1.5 system-ui, sans-serif; background: light-dark(#f5f7fa, #000); color: light-dark(#1c1c1e, #fff); }
  h1 { margin: 0 0 8px; font-size: 22px; line-height: 1.3; }
  p { margin: 0 0 24px; color: light-dark(#5f6368, #ebebf5); }
  button { min-height: 48px; padding: 0 24px; border: 0; border-radius: 12px; font: inherit; font-weight: 600; color: #fff; background: #0066d6; }
</style>
<main>
  <h1>Could not reach myRoommate</h1>
  <p>Check your connection and try again.</p>
  <button onclick="location.reload()">Try again</button>
</main>
<script>addEventListener("online", () => location.reload());</script>
</html>`;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  // Older versions kept pages here.
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(() => new Response(offlinePage, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } })),
  );
});

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {
    // Still show something: browsers drop a subscription that stays silent.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || "myRoommate", {
      body: message.body || "You have a new notification",
      icon: "/icon-192.png",
      badge: "/badge-96.png",
      tag: message.tag,
      renotify: Boolean(message.tag),
      data: { url: message.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows[0];
      return open ? open.focus().then(() => open.navigate(url)) : self.clients.openWindow(url);
    }),
  );
});
