import { enqueueNotification, drainNotifications, nextReminderTime } from './notification-jobs.js';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '.env') });

import { createServer as createViteServer } from 'vite';
import { getProviderHealth, providerAvailability, PROVIDER_REGISTRY, routeCompletion, testProvider } from './ai-provider-router.js';
import { budgetFor, reserveBudget } from './ai-capacity.js';
import { createHash } from 'node:crypto';
import { executeWebSearch } from './web-search.js';
import { extractConversationalCheckin, convertAndImproveTranscript } from './conversational-checkin.js';
import { interpretUserInput } from './interpretation-orchestrator.js';
import { understandMedicalDocument } from './document-understanding.js';
import { sendUserPush, verifyIdToken, getAdminApp } from './firebase-admin.js';
import { sendPasswordResetOtp, verifyPasswordResetOtp, resetPasswordWithToken } from './auth-otp.js';

const frontendRoot = path.resolve(__dirname, '../frontend');
const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
const port = Number(process.env.PORT) || 3000;
const app = express();
const server = http.createServer(app);

app.disable('x-powered-by');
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

// Public status is read-only. Quota-consuming routes require a verified user.
app.use('/api/ai', async (req, res, next) => {
  try {
    const token = /^Bearer (\S+)$/i.exec(req.get('authorization') || '')?.[1];
    if (!token) return res.status(401).json({ error: 'Sign in to use AI features.' });
    if (!getAdminApp()) return res.status(503).json({ error: 'AI authentication is unavailable.' });
    const user = await verifyIdToken(token);
    if (!user?.uid) return res.status(401).json({ error: 'Sign in to use AI features.' });
    if (req.path === '/diagnostics' && user.admin !== true) return res.sendStatus(403);
    const userKey = createHash('sha256').update(user.uid).digest('hex');
    if (!(await reserveBudget([{ id: 'user-' + userKey, window: Math.floor(Date.now() / 60000), cost: 1, limit: 20 }]))) {
      return res.status(429).json({ error: 'AI request limit reached. Try again shortly.' });
    }
    next();
  } catch {
    res.status(503).json({ error: 'AI access is temporarily unavailable.' });
  }
});

app.post('/api/ai/complete', async (req, res) => {
  const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
  if (messages.some((m) => !m || typeof m.content !== 'string' || !['user','assistant','system'].includes(m.role))) {
    return res.status(400).json({ error: 'Invalid chat message.' });
  }
  if (!messages.length) return res.status(400).json({ error: 'At least one message is required.' });
  try {
    return res.status(200).json(await routeCompletion({
      task: req.body?.task === 'insights' ? 'insights' : 'assistant',
      reserveBudget,
      messages,
      temperature: req.body?.temperature,
      maxTokens: Math.max(1, Math.min(3500, Math.floor(Number(req.body?.maxTokens ?? req.body?.max_tokens) || 900))),
      json: req.body?.json === true,
    }));
  } catch {
    return res.status(500).json({ error: 'AI completion failed.' });
  }
});

app.post('/api/ai/search', async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query : '';
  if (!query.trim()) return res.status(400).json({ error: 'Query is required.' });
  try {
    const searchResult = await executeWebSearch(query);
    return res.status(200).json(searchResult);
  } catch {
    return res.status(500).json({ error: 'Web search failed.' });
  }
});

app.post('/api/ai/interpret', async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  const language = typeof req.body?.language === 'string' ? req.body.language : 'en';
  const userContext = req.body?.userContext || {};
  if (!text.trim()) return res.status(400).json({ ok: false, error: 'Text is required.' });
  try {
    const result = await interpretUserInput(text, language, userContext, { reserveBudget });
    return res.status(200).json(result);
  } catch {
    return res.status(500).json({ ok: false, error: 'Interpretation failed.' });
  }
});

app.post('/api/ai/extract-checkin', async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  const language = typeof req.body?.language === 'string' ? req.body.language : 'en';
  const userContext = req.body?.userContext || {};
  if (!text.trim()) return res.status(400).json({ ok: false, error: 'Text is required.' });
  try {
    const result = await interpretUserInput(text, language, userContext, { reserveBudget, documentInput: req.body?.documentInput === true });
    return res.status(200).json(result);
  } catch {
    return res.status(500).json({ ok: false, error: 'Conversational extraction failed.' });
  }
});

app.post('/api/ai/improve-transcript', async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  const language = typeof req.body?.language === 'string' ? req.body.language : 'en';
  if (!text.trim()) return res.status(400).json({ ok: false, error: 'Text is required.' });
  try {
    const result = await convertAndImproveTranscript(text, language, { reserveBudget });
    return res.status(200).json(result);
  } catch {
    return res.status(500).json({ ok: false, error: 'Transcript improvement failed.' });
  }
});

app.post('/api/ai/understand-document', async (req, res) => {
  const pages = Array.isArray(req.body?.pages) ? req.body.pages : [];
  const reportMeta = req.body?.reportMeta || {};
  if (pages.some((page) => !page || typeof page.text !== 'string')) {
    return res.status(400).json({ ok: false, error: 'Invalid document page.' });
  }
  if (!pages.length) return res.status(400).json({ ok: false, error: 'At least one page is required.' });
  try {
    const outcome = await understandMedicalDocument(pages, reportMeta, { reserveBudget });
    return res.status(200).json({ ok: true, data: outcome });
  } catch (err) {
    console.error('Document understanding error:', err);
    return res.status(500).json({ ok: false, error: 'Document understanding failed.' });
  }
});

app.post('/api/support/email', async (req, res) => {
  const { type, reason, message, priority, userEmail, userName, requestId } = req.body ?? {};
  if (typeof reason !== 'string' || !reason.trim()) {
    return res.status(400).json({ ok: false, error: 'Support summary is required.' });
  }

  const recipient = process.env.SUPPORT_EMAIL_TO || 'balajiteen18@gmail.com';
  const apiKey = process.env.RESEND_API_KEY;

  // 1. Permanently record in Firestore global support queue
  try {
    const { getFirestore } = await import('firebase-admin/firestore');
    const db = getFirestore();
    await db.collection('supportTickets').add({
      requestId: requestId || null,
      type: type || 'question',
      priority: priority || 'normal',
      summary: reason.trim(),
      details: typeof message === 'string' ? message.trim() : '',
      userEmail: userEmail || 'anonymous',
      userName: userName || 'Anonymous',
      recipient,
      status: 'received',
      createdAt: new Date(),
    });
  } catch (err) {
    console.warn('Firestore ticket backup error:', err.message);
  }

  const text = [
    `Request ID: ${requestId || 'not provided'}`,
    `Type: ${type || 'question'}`,
    `Priority: ${priority || 'normal'}`,
    `User: ${userName || 'Unknown'}${userEmail ? ` <${userEmail}>` : ''}`,
    '',
    `Summary: ${reason.trim()}`,
    `Details: ${typeof message === 'string' && message.trim() ? message.trim() : 'No additional details.'}`,
  ].join('\n');

  if (!apiKey) {
    console.log(`[Support Ticket] Recorded for ${recipient} without Resend key: ${reason.trim()}`);
    return res.status(200).json({ ok: true, delivered: false, stored: true, recipient });
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.SUPPORT_EMAIL_FROM || 'HealthGuardian Support <onboarding@resend.dev>',
        to: [recipient],
        subject: `[HealthGuardian Support] ${reason.trim()}`,
        text,
      }),
    });

    const resJson = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error('[Support Email] Resend returned error:', response.status, resJson);
      return res.status(200).json({ ok: true, delivered: false, stored: true, error: resJson.message });
    }
    console.log(`[Support Email] Successfully sent ticket to ${recipient}, id: ${resJson.id}`);
    return res.status(200).json({ ok: true, delivered: true, id: resJson.id });
  } catch (err) {
    console.error('[Support Email] Dispatch failed:', err.message);
    return res.status(200).json({ ok: true, delivered: false, stored: true, error: err.message });
  }
});

// Authentication OTP Password Reset Endpoints
app.post('/api/auth/otp/send', async (req, res) => {
  const email = req.body?.email;
  const clientIp = req.ip || req.socket?.remoteAddress || '';
  const result = await sendPasswordResetOtp(email, clientIp);
  if (!result.ok) {
    return res.status(400).json(result);
  }
  return res.status(200).json(result);
});

app.post('/api/auth/otp/verify', async (req, res) => {
  const email = req.body?.email;
  const otp = req.body?.otp;
  const result = await verifyPasswordResetOtp(email, otp);
  if (!result.ok) {
    return res.status(400).json(result);
  }
  return res.status(200).json(result);
});

app.post('/api/auth/otp/reset-password', async (req, res) => {
  const resetSessionToken = req.body?.resetSessionToken;
  const newPassword = req.body?.newPassword;
  const result = await resetPasswordWithToken(resetSessionToken, newPassword);
  if (!result.ok) {
    return res.status(400).json(result);
  }
  return res.status(200).json(result);
});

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
  const { uid, title, body } = req.body || {};
  if (![uid, title, body].every(v => typeof v === 'string' && v.length > 0 && v.length <= 300)) return res.sendStatus(400);
  try {
    const key = createHash('sha256').update(title + ':' + body + ':' + Math.floor(Date.now()/60000)).digest('hex');
    const id = await enqueueNotification(uid, { eventKey: key, title, message: body, type: 'reminder', category: 'general', priority: 'low' });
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
    const { getFirestore } = await import('firebase-admin/firestore');
    const db = getFirestore(getAdminApp());
    const owner = db.collection('pushTokenOwners').doc(createHash('sha256').update(token).digest('hex'));
    await db.runTransaction(async tx => {
      const previous = await tx.get(owner);
      if (previous.exists && previous.data().uid !== uid) tx.delete(db.collection('users').doc(previous.data().uid).collection('deviceTokens').doc(token));
      tx.set(owner, { uid });
      tx.set(db.collection('users').doc(uid).collection('deviceTokens').doc(token), { token, origin, updatedAt: new Date() });
      tx.set(db.collection('notificationControls').doc(uid), { preferredToken: token }, { merge: true });
    });
    res.json({ ok: true });
  } catch { res.sendStatus(503); }
});
app.post('/api/notifications/unregister-token', authenticateNotificationRequest, async (req, res) => {
  const { token } = req.body || {};
  if (!req.user || typeof token !== 'string' || !token || token.length > 4096) return res.sendStatus(400);
  try {
    const { getFirestore } = await import('firebase-admin/firestore');
    await getFirestore(getAdminApp()).collection('users').doc(req.user.uid).collection('deviceTokens').doc(token).delete();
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
    await getFirestore(getAdminApp()).collection('notificationSchedules').doc(req.user.uid).set({ time, timezone, enabled, dueAt });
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
    const id = await enqueueNotification(uid, { title, message, eventKey, type, category, priority, dueAt });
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
setInterval(() => void drainNotifications().catch(console.error), 15000).unref();

app.get('/api/ai/diagnostics', async (_req, res, next) => {
  try {
  const results = [];
  for (const provider of PROVIDER_REGISTRY) {
    if (process.env[provider.keyEnv] && await reserveBudget(budgetFor(provider.id, { messages: [], maxTokens: 15 }, false))) {
      results.push(await testProvider(provider.id));
    }
  }
  res.json({ providers: results });
  } catch (error) { next(error); }
});

if (!isProduction) {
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
} else {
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
  console.error(error);
  res.status(500).json({ error: 'Server error' });
});

if (!process.env.VERCEL) {
  const host = process.env.HOST || '0.0.0.0';
  server.listen(port, host, () => {
    console.log(`HealthGuardian app running on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  });
}

export default app;


