self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : {};
  if (data.expiresAt && Date.now() >= Date.parse(data.expiresAt)) return;
  const notification = self.registration.showNotification(data.title || "KLGCR notification", {
    tag: data.tag,
    body: data.body || "You have a new KLGCR notification.",
    icon: "/apple-touch-icon.png",
    badge: "/apple-touch-icon.png",
    data: { href: data.href || "/" },
  });
  const update = typeof data.tag === 'string' && (data.tag.startsWith('incoming-mail-') || data.tag.startsWith('document-review-'))
    ? clients.matchAll({type: 'window', includeUncontrolled: true}).then(windows => {
      windows.forEach(client => client.postMessage({type: 'incoming-mail', href: data.href}));
    }) : Promise.resolve();
  event.waitUntil(Promise.all([notification, update]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = event.notification.data?.href || "/";
  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
    const match = windows.find((client) => new URL(client.url).pathname === href);
    return match ? match.focus() : clients.openWindow(href);
  }));
});
