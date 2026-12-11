// The office's service worker: it shows what the hub pushes (Web Push, push.ts) while no page is
// open, and pressing a notification opens /app there. It keeps nothing offline and fetches nothing.
// What a notification says is plain text: a notification shows no markup.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data ? e.data.text() : "" }; }
  // Every push shows a notification: browsers (iOS above all) stop pushes to a worker that hides them.
  e.waitUntil(self.registration.showNotification(String(m.title || "Atrium"), {
    body: String(m.body || ""),
    tag: m.tag ? String(m.tag) : undefined,
    data: { url: typeof m.url === "string" ? m.url : "/app" },
    icon: "/icon-192.png",
    badge: "/icon-192.png",
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "/app", self.location.origin);
  if (url.origin !== self.location.origin) return; // only the office's own pages
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of open) {
      if (new URL(c.url).pathname !== url.pathname) continue;
      await c.focus();
      if ("navigate" in c) await c.navigate(url.href).catch(() => {});
      return;
    }
    await self.clients.openWindow(url.href);
  })());
});
