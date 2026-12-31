import { enqueueNotification, drainNotifications, nextReminderTime } from './notification-jobs.js';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
if (process.env.NODE_ENV !== 'test') {
  dotenv.config({ path: path.resolve(__dirname, '.env') });
}

import { getProviderHealth, providerAvailability, PROVIDER_REGISTRY, routeCompletion, testProvider } from './ai-provider-router.js';
import { budgetFor, reserveBudget } from './ai-capacity.js';
import { createHash } from 'node:crypto';
import { executeWebSearch } from './web-search.js';
import { extractConversationalCheckin, convertAndImproveTranscript } from './conversational-checkin.js';
import { interpretUserInput } from './interpretation-orchestrator.js';
import { understandMedicalDocument } from './document-understanding.js';
import { sendUserPush, verifyIdToken, getAdminApp } from './firebase-admin.js';
import { getFirestore } from 'firebase-admin/firestore';
import { registerWp02Routes } from './wp02-routes.js';
import { registerWp04Routes } from './wp04-routes.js';
import { registerWp06Routes } from './wp06-routes.js';
import { registerWp07Routes } from './wp07-routes.js';
import { registerWp11Routes } from './wp11-routes.js';
import { registerWp12Routes } from './wp12-routes.js';
import { registerWp14Routes } from './wp14-routes.js';
import { registerWp15Routes } from './wp15-routes.js';
import { registerWp17Routes } from './wp17-routes.js';
import { registerWp18Routes } from './wp18-routes.js';
import { registerWp19Routes } from './wp19-routes.js';
import { buildGenericPushPayload } from './notification-policy.js';
import { safeLog, sendSafeError } from './safe-logger.js';

const frontendRoot = path.resolve(__dirname, '../frontend');
const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
const port = Number(process.env.PORT) || 3000;
const app = express();
let server;

const allowedOrigins = new Set(
  [
    ...(process.env.ALLOWED_ORIGINS || '').split(','),
    process.env.FRONTEND_URL,
    process.env.CORS_ORIGIN,
    process.env.APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : '',
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
    'http://localhost:3000',
    'http://localhost:5173',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:5173',
  ]
    .map((value) => (value || '').trim().replace(/\/$/, ''))
    .filter(Boolean),
);

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  const requestOrigin = req.get('origin')?.replace(/\/$/, '');
  if (requestOrigin && allowedOrigins.has(requestOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type,Authorization,X-FCM-Internal-Secret',
    );
  }
  if (req.method === 'OPTIONS') {
    if (requestOrigin && !allowedOrigins.has(requestOrigin)) {
      return res.sendStatus(403);
    }
    return res.sendStatus(204);
  }
  return next();
});
app.use('/api/backup/restore', express.json({ limit: '10mb' }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    status: 'healthy',
    service: 'healthguardian-ai-backend',
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    status: 'healthy',
    service: 'healthguardian-ai-backend',
    timestamp: new Date().toISOString(),
  });
});

app.get('/api', (_req, res) => {
  res.json({
    ok: true,
    message: 'Backend boundary ready',
    endpoints: ['/health', '/api/health', '/api/ai/complete', '/api/ai/status'],
  });
});

app.get('/api/ai/status', (_req, res) => {
  res.json({ providers: providerAvailability() });
});

app.get('/api/ai/health', (_req, res) => {
  res.json({ providers: getProviderHealth() });
});

registerWp02Routes(app);
registerWp19Routes(app);
registerWp04Routes(app);
registerWp06Routes(app);
registerWp07Routes(app);
registerWp11Routes(app);
registerWp12Routes(app);
registerWp14Routes(app);
registerWp15Routes(app);
registerWp17Routes(app);
registerWp18Routes(app);

async function authenticateNotificationRequest(req, res, next) {
  const secret = process.env.FCM_INTERNAL_SECRET;
  const headerSecret = req.get('x-fcm-internal-secret');
  if (secret && headerSecret === secret) {
    return next();
  }

  const authHeader = req.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const idToken = authHeader.slice(7).trim();
    const decoded = await verifyIdToken(idToken);
    if (decoded) {
      const requestedUid = req.body?.uid;
      if (requestedUid && decoded.uid !== requestedUid) {
        return res.status(403).json({ ok: false, error: 'Forbidden: uid mismatch.' });
      }
      req.user = decoded;
      return next();
    }
  }

  return res.status(401).json({ ok: false, error: 'Unauthorized: missing or invalid authentication token.' });
}

async function queueDirectPush(req, res) {
  const { uid, title, body, category = 'general' } = req.body || {};
  if (![uid, title, body].every(v => typeof v === 'string' && v.length > 0 && v.length <= 300)) return res.sendStatus(400);
  try {
    const generic = buildGenericPushPayload(typeof category === 'string' ? category : 'general', 'en');
    const key = createHash('sha256').update(generic.title + ':' + generic.body + ':' + Math.floor(Date.now()/60000)).digest('hex');
    const id = await enqueueNotification(uid, { eventKey: key, title: generic.title, message: generic.body, type: 'reminder', category: generic.category, priority: 'low' });
    res.json({ ok: true, accepted: true, id });
    void drainNotifications().catch(console.error);
  } catch { res.sendStatus(503); }
}
app.post('/api/notifications/send', authenticateNotificationRequest, queueDirectPush);
app.post('/api/notifications/dispatch-push', authenticateNotificationRequest, queueDirectPush);

app.post('/api/notifications/register-token', authenticateNotificationRequest, async (req, res) => {
  const { uid, token, origin } = req.body || {};
  if (typeof uid !== 'string' || typeof token !== 'string' || !token || token.length > 4096 || typeof origin !== 'string' || origin !== req.get('origin')) return res.sendStatus(400);
  try {
    const { FieldValue, getFirestore } = await import('firebase-admin/firestore');
    const db = getFirestore(getAdminApp());
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const owner = db.collection('pushTokenOwners').doc(tokenHash);
    const lcSnap = await db.doc(`users/${uid}/lifecycleState/main`).get();
    const dataGeneration = typeof lcSnap.data()?.dataGeneration === 'number' ? lcSnap.data().dataGeneration : 1;
    await db.runTransaction(async tx => {
      const previous = await tx.get(owner);
      if (previous.exists && previous.data().uid !== uid) {
        const prevUid = previous.data().uid;
        tx.delete(db.collection('users').doc(prevUid).collection('deviceTokens').doc(tokenHash));
        if (/^[A-Za-z0-9._:-]{1,1500}$/.test(token)) {
          tx.delete(db.collection('users').doc(prevUid).collection('deviceTokens').doc(token));
        }
      }
      tx.set(owner, { uid, origin, revoked: false, updatedAt: FieldValue.serverTimestamp() });
      tx.set(db.collection('users').doc(uid).collection('deviceTokens').doc(tokenHash), {
        token, origin, schemaVersion: 2, dataGeneration, updatedAt: FieldValue.serverTimestamp(),
      });
      tx.set(db.collection('notificationControls').doc(uid), { preferredTokenHash: tokenHash }, { merge: true });
    });
    res.json({ ok: true, tokenHash });
  } catch { res.sendStatus(503); }
});
app.post('/api/notifications/unregister-token', authenticateNotificationRequest, async (req, res) => {
  const { token } = req.body || {};
  if (!req.user || typeof token !== 'string' || !token || token.length > 4096) return res.sendStatus(400);
  try {
    const { FieldValue, getFirestore } = await import('firebase-admin/firestore');
    const db = getFirestore(getAdminApp());
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const ownerRef = db.collection('pushTokenOwners').doc(tokenHash);
    const outcome = await db.runTransaction(async tx => {
      const ownerSnap = await tx.get(ownerRef);
      if (ownerSnap.exists && ownerSnap.data()?.uid && ownerSnap.data().uid !== req.user.uid) {
        return { forbidden: true };
      }
      if (ownerSnap.exists) {
        tx.set(ownerRef, { revoked: true, revokedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
      tx.delete(db.collection('users').doc(req.user.uid).collection('deviceTokens').doc(tokenHash));
      if (/^[A-Za-z0-9._:-]{1,1500}$/.test(token)) {
        tx.delete(db.collection('users').doc(req.user.uid).collection('deviceTokens').doc(token));
      }
      return { forbidden: false };
    });
    if (outcome.forbidden) return res.status(403).json({ ok: false, error: 'Forbidden' });
    res.json({ ok: true });
  } catch { res.sendStatus(503); }
});

app.post('/api/notifications/clear-schedules', authenticateNotificationRequest, async (req, res) => {
  if (!req.user) return res.sendStatus(401);
  try {
    const { getFirestore } = await import('firebase-admin/firestore');
    const db = getFirestore(getAdminApp());
    await db.collection('notificationSchedules').doc(req.user.uid).delete();
    for (;;) {
      const jobs = await db.collection('notificationJobs').where('uid', '==', req.user.uid).limit(250).get();
      if (jobs.empty) break;
      const batch = db.batch();
      jobs.docs.forEach(doc => batch.delete(doc.ref));
      await batch.commit();
    }
    res.json({ ok: true });
  } catch { res.sendStatus(503); }
});

app.get('/api/notifications/reminder', authenticateNotificationRequest, async (req, res) => {
  try {
    const { getFirestore } = await import('firebase-admin/firestore');
    const doc = await getFirestore(getAdminApp()).collection('notificationSchedules').doc(req.user.uid).get();
    res.json({ ok: true, schedule: doc.exists ? doc.data() : null });
  } catch { res.sendStatus(503); }
});
app.post('/api/notifications/reminder', authenticateNotificationRequest, async (req, res) => {
  const { time, timezone, enabled } = req.body || {};
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || typeof timezone !== 'string' || typeof enabled !== 'boolean' || !req.user) return res.sendStatus(400);
  let dueAt;
  try { dueAt = enabled ? nextReminderTime(time, timezone) : new Date('9999-01-01'); }
  catch { return res.status(400).json({ error: 'Invalid timezone' }); }
  try {
    const { getFirestore } = await import('firebase-admin/firestore');
    const db = getFirestore(getAdminApp());
    await db.collection('notificationSchedules').doc(req.user.uid).set({ time, timezone, enabled, dueAt });
    await db.collection('notificationControls').doc(req.user.uid).set({ enabled, dailyReminderTime: time, timezone }, { merge: true });
    res.json({ ok: true });
  } catch { res.sendStatus(503); }
});

app.post('/api/notifications/events', authenticateNotificationRequest, async (req, res) => {
  const { uid, title, message, eventKey, type = 'reminder', category = 'general', priority = 'low', dueAt } = req.body || {};
  if (![uid, title, message, eventKey, type, category].every(v => typeof v === 'string' && v.length > 0 && v.length <= 300)
      || !['low', 'medium', 'high'].includes(priority)
      || (dueAt != null && (!Number.isFinite(dueAt) || dueAt < Date.now() || dueAt > Date.now() + 30 * 86400000))) {
    return res.status(400).json({ ok: false, error: 'Invalid notification' });
  }
  try {
    const generic = buildGenericPushPayload(category, 'en');
    const id = await enqueueNotification(uid, { title: generic.title, message: generic.body, eventKey, type, category: generic.category, priority, dueAt });
    res.json({ ok: true, id });
    void drainNotifications().catch(console.error);
  } catch { res.status(503).json({ ok: false, error: 'Notification could not be queued' }); }
});

// An external scheduler must call this while the web service is asleep.
app.post('/api/notifications/process-due', async (req, res) => {
  if (!process.env.FCM_INTERNAL_SECRET || req.get('x-fcm-internal-secret') !== process.env.FCM_INTERNAL_SECRET) return res.sendStatus(401);
  try { await drainNotifications(); res.json({ ok: true }); }
  catch { res.status(503).json({ ok: false }); }
});

app.post('/api/notifications/schedule-test-push', authenticateNotificationRequest, async (req, res) => {
  const { uid, delaySeconds = 10 } = req.body || {};
  if (typeof uid !== 'string' || !uid) return res.sendStatus(400);
  try {
    const id = await enqueueNotification(uid, { eventKey: `test:${Math.floor(Date.now()/60000)}`,
      title: 'HealthGuardian background test', message: 'Background push test. Open HealthGuardian to review.',
      type: 'test_alert', category: 'general', priority: 'low',
      dueAt: Date.now() + Math.max(1, Math.min(60, Number(delaySeconds) || 10)) * 1000 });
    res.json({ ok: true, scheduled: true, scheduledId: id });
  } catch { res.status(503).json({ ok: false, error: 'Could not persist reminder' }); }
});
if (!process.env.VERCEL && process.env.NODE_ENV !== 'test') {
  setInterval(() => void drainNotifications().catch(console.error), 15000).unref();
}



if (!isProduction) {
  server = http.createServer(app);
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    root: frontendRoot,
    server: {
      middlewareMode: true,
      host: '0.0.0.0',
      hmr: {
        server,
        host: 'localhost',
        port,
      },
    },
    appType: 'spa',
  });

  app.use(vite.middlewares);

  app.use(async (req, res, next) => {
    if (req.path.startsWith('/api') || req.path === '/health') {
      return next();
    }

    try {
      const indexHtml = await fs.readFile(path.join(frontendRoot, 'index.html'), 'utf8');
      const html = await vite.transformIndexHtml(req.originalUrl, indexHtml);
      res.setHeader('Content-Type', 'text/html');
      res.send(html);
    } catch (error) {
      next(error);
    }
  });
} else if (!process.env.VERCEL) {
  const distPath = path.join(frontendRoot, 'dist');
  app.use(express.static(distPath, {
    setHeaders(res, filePath) {
      if (filePath.includes(path.sep + 'assets' + path.sep)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'no-cache');
      } else if (/\.(glb|wasm)$/.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
      }
    },
  }));

  app.get(/^(?!\/api).*/, async (req, res, next) => {
    if (req.path === '/health' || req.path.startsWith('/api')) {
      return next();
    }

    try {
      const indexHtml = await fs.readFile(path.join(distPath, 'index.html'), 'utf8');
      res.setHeader('Content-Type', 'text/html');
      res.send(indexHtml);
    } catch (error) {
      next(error);
    }
  });
}

app.use((req, res) => {
  res.status(404).json({
    error: 'API endpoint not found',
    requestedPath: req.originalUrl,
  });
});

app.use((error, _req, res, _next) => {
  safeLog('error', 'unhandled_server_error', { code: error?.code || 'INTERNAL_ERROR' });
  return sendSafeError(res, 500, 'INTERNAL_ERROR', 'Server error');
});

if (!process.env.VERCEL && process.env.NODE_ENV !== 'test' && process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const host = process.env.HOST || '0.0.0.0';
  (server ?? http.createServer(app)).listen(port, host, () => {
    console.log(`HealthGuardian app running on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  });
}

export default app;


