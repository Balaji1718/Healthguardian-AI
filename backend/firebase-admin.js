import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let adminApp;

export function getAdminApp() {
  if (adminApp) return adminApp;

  const isIsolatedEmulator =
    process.env.FIREBASE_PROJECT_ID === "demo-healthguardian-test" &&
    Boolean(process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST);

  if (isIsolatedEmulator) {
    adminApp = getApps()[0] ?? initializeApp({ projectId: "demo-healthguardian-test" });
    return adminApp;
  }

  let projectId = process.env.FIREBASE_PROJECT_ID;
  let clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  let privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");

  if (!projectId || !clientEmail || !privateKey) {
    const saPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || path.join(__dirname, "service-account.json");
    if (fs.existsSync(saPath)) {
      try {
        const sa = JSON.parse(fs.readFileSync(saPath, "utf8"));
        projectId = sa.project_id;
        clientEmail = sa.client_email;
        privateKey = sa.private_key;
      } catch (err) {
        console.warn("Failed to load service-account.json:", err.message);
      }
    }
  }

  if (!projectId || !clientEmail || !privateKey) return null;

  adminApp = getApps()[0] ?? initializeApp({
    credential: cert({ projectId, clientEmail, privateKey }),
  });
  return adminApp;
}

export async function verifyIdToken(idToken) {
  const app = getAdminApp();
  if (!app || !idToken) return null;
  try {
    const decoded = await getAuth(app).verifyIdToken(idToken);
    return decoded;
  } catch (err) {
    return null;
  }
}

export async function sendUserPush(uid, title, body, data = {}) {
  const app = getAdminApp();
  if (!app) return { delivered: false, reason: "firebase_admin_not_configured" };

  const snapshot = await getFirestore(app)
    .collection("users")
    .doc(uid)
    .collection("deviceTokens")
    .get();
  const preference = await getFirestore(app).collection("notificationControls").doc(uid).get();
  const preferred = preference.data()?.preferredToken;
  const envOrigin = process.env.APP_URL || process.env.FRONTEND_URL;
  const origin = envOrigin ? envOrigin.replace(/\/$/, "") : null;
  const tokens = snapshot.docs.map((entry) => entry.data())
    .filter((entry) => entry.token === preferred && (!origin || entry.origin === origin))
    .map((entry) => entry.token);
  if (!tokens.length) return { delivered: false, reason: "no_registered_devices" };

  const vercelOrigin = process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : null;
  const appOrigin = (envOrigin || vercelOrigin || "http://localhost:3000").replace(/\/$/, "");
  const iconUrl = `${appOrigin}/pwa-192.png`;

  const payloadData = {
    title: String(title),
    body: String(body),
    url: String(data.url || "/app/notifications"),
    ...Object.fromEntries(Object.entries(data).map(([key, value]) => [key, String(value)])),
  };

  const result = await getMessaging(app).sendEachForMulticast({
    tokens,
    notification: { title, body },
    data: payloadData,
    webpush: {
      headers: {
        Urgency: "high",
        TTL: "3600",
      },
      notification: {
        title,
        body,
        icon: iconUrl,
        badge: iconUrl,
        tag: String(data.eventId || "healthguardian-update"),
        vibrate: [200, 100, 200],
      },
      fcmOptions: { link: `${appOrigin}${data.url || "/app/notifications"}` },
    },
    android: {
      priority: "high",
    },
  });

  const staleTokens = result.responses
    .map((response, index) => ({ response, token: tokens[index] }))
    .filter(({ response }) => response.error?.code === "messaging/registration-token-not-registered")
    .map(({ token }) => token);
  await Promise.allSettled(staleTokens.map((token) => snapshot.docs.find((entry) => entry.data().token === token)?.ref.delete()));

  return {
    delivered: result.successCount > 0,
    successCount: result.successCount,
    failureCount: result.failureCount,
  };
}