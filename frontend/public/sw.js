const CACHE_NAME = "healthguardian-v1";

importScripts("https://www.gstatic.com/firebasejs/12.17.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/12.17.1/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyAxktjXJwdMsqYN0rXBtF-C1AQQVBeT8Dg",
  authDomain: "healthguardian-ai-6d525.firebaseapp.com",
  projectId: "healthguardian-ai-6d525",
  messagingSenderId: "314747195030",
  appId: "1:314747195030:web:83fbc3482daf59edb7bcb7",
});

const messaging = firebase.messaging();

// Notification payloads are displayed once by Firebase. Data-only messages use this handler.
messaging.onBackgroundMessage((payload) => {
  if (payload.notification) return;
  return self.registration.showNotification(payload.data?.title || "HealthGuardian AI", {
    body: payload.data?.body || "Open HealthGuardian to review your update.",
    icon: "/pwa-192.png",
    tag: payload.data?.eventId || "healthguardian-update",
    data: { url: payload.data?.url || "/app/notifications" },
  });
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      const existing = clientList.find((client) => "focus" in client);
      if (existing) {
        return existing.navigate(new URL("/app/notifications", self.location.origin).href).then((client) => client?.focus());
      }
      return clients.openWindow("/app/notifications");
    }),
  );
});

self.addEventListener("install", (event) => {
  // Activate notification fixes even when an installed app remains open.
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache
        .addAll([
          "/",
          "/index.html",
          "/manifest.webmanifest",
          "/favicon-16.png",
          "/favicon-32.png",
          "/apple-touch-icon.png",
          "/pwa-192.png",
          "/pwa-512.png",
        ])
        .catch((err) => {
          console.warn("Pre-caching assets failed (expected in dev environment):", err);
        });
    }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    self.clients.claim().then(() => caches.keys()).then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        }),
      );
    }),
  );
});

self.addEventListener("fetch", (event) => {
  // Skip cross-origin or non-GET requests
  if (!event.request.url.startsWith(self.location.origin) || event.request.method !== "GET") {
    return;
  }

  // Skip API calls and large binary 3D models
  if (event.request.url.includes("/api/") || event.request.url.includes("/models/")) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        // Cache the response if it's a valid GET request
        if (response.status === 200) {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          });
        }
        return response;
      })
      .catch(() => {
        return caches.match(event.request).then((response) => {
          if (response) return response;
          // Fallback to index.html for SPA routes offline
          if (event.request.mode === "navigate") {
            return caches.match("/index.html");
          }
        });
      }),
  );
});
