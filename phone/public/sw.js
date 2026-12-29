/* Shows the alerts, also while the page is closed. It keeps no data and no pages. */

const PLAIN = {
  title: "ArkaTasks",
  body: "Open ArkaTasks to see what is new.",
};

function read(event) {
  try {
    return { ...PLAIN, ...event.data.json() };
  } catch {
    return PLAIN;
  }
}

async function showNumber(unseen) {
  if (!("setAppBadge" in navigator) || !Number.isInteger(unseen)) return;
  await (unseen > 0
    ? navigator.setAppBadge(unseen)
    : navigator.clearAppBadge());
}

const openPages = () =>
  self.clients.matchAll({ type: "window", includeUncontrolled: true });

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim())
);

self.addEventListener("push", (event) => {
  const { title, body, tag, unseen } = read(event);
  event.waitUntil(
    Promise.all([
      // The iPhone takes the permission away from a page that gets a push and shows nothing.
      self.registration.showNotification(title, {
        body,
        tag,
        icon: "/icon-192.png",
      }),
      showNumber(unseen).catch(() => undefined),
      openPages().then((pages) =>
        pages.forEach((page) => page.postMessage("refresh"))
      ),
    ])
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    openPages().then(([page]) =>
      page ? page.focus() : self.clients.openWindow("/")
    )
  );
});
