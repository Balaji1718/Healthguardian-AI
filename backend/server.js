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

  // Allow local mock/development if Firebase admin credentials are not configured
  if (!isProduction && !process.env.FIREBASE_SERVICE_ACCOUNT_PATH && !process.env.FIREBASE_PRIVATE_KEY) {
    return next();
  }

  return res.status(401).json({ ok: false, error: 'Unauthorized: missing or invalid authentication token.' });
}

app.post('/api/notifications/send', authenticateNotificationRequest, async (req, res) => {
  const { uid, title, body, data } = req.body ?? {};
  if (typeof uid !== 'string' || typeof title !== 'string' || typeof body !== 'string') {
    return res.status(400).json({ ok: false, error: 'uid, title, and body are required.' });
  }
  try {
    return res.status(200).json({ ok: true, ...(await sendUserPush(uid, title, body, data)) });
  } catch {
    return res.status(502).json({ ok: false, error: 'Push delivery failed.' });
  }
});

app.post('/api/notifications/dispatch-push', authenticateNotificationRequest, async (req, res) => {
  const { uid, title, body, data } = req.body ?? {};
  if (typeof uid !== 'string' || typeof title !== 'string' || typeof body !== 'string') {
    return res.status(400).json({ ok: false, error: 'uid, title, and body are required.' });
  }
  try {
    const pushResult = await sendUserPush(uid, title, body, data);
    return res.status(200).json({ ok: true, ...pushResult });
  } catch (err) {
    return res.status(502).json({ ok: false, error: 'Push delivery failed: ' + err.message });
  }
});

app.post('/api/notifications/register-token', authenticateNotificationRequest, async (req, res) => {
  const { uid, token } = req.body ?? {};
  if (typeof uid !== 'string' || typeof token !== 'string') {
    return res.status(400).json({ ok: false, error: 'uid and token are required.' });
  }
  try {
    const { getFirestore } = await import('firebase-admin/firestore');
    const db = getFirestore();
    await db.collection('users').doc(uid).collection('deviceTokens').doc(token).set({
      token,
      platform: 'web',
      updatedAt: new Date(),
    }, { merge: true });
    return res.status(200).json({ ok: true, registered: true });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/notifications/schedule-test-push', authenticateNotificationRequest, async (req, res) => {
  const { uid, delaySeconds = 10, lang = 'en' } = req.body ?? {};
  if (typeof uid !== 'string') {
    return res.status(400).json({ ok: false, error: 'uid is required.' });
  }

  const titles = {
    en: 'HealthGuardian AI Background Alert',
    ta: 'HealthGuardian AI பின்னணி எச்சரிக்கை',
    hi: 'HealthGuardian AI पृष्ठभूमि चेतावनी',
  };
  const bodies = {
    en: 'FCM push delivered successfully while the app was closed from recent apps!',
    ta: 'செயலி மூடப்பட்டிருந்தாலும் FCM புஷ் வெற்றிகரமாக வழங்கப்பட்டது!',
    hi: 'ऐप बंद होने पर भी FCM पुश सफलतापूर्वक प्राप्त हुआ!',
  };

  const title = titles[lang] || titles.en;
  const body = bodies[lang] || bodies.en;
  const delay = Math.max(1, Math.min(60, Number(delaySeconds) || 10));

  // Durable tracking: Write scheduled record to Firestore
  let scheduledDocId = null;
  try {
    const { getFirestore } = await import('firebase-admin/firestore');
    const db = getFirestore();
    const scheduledRef = await db.collection('users').doc(uid).collection('scheduledNotifications').add({
      type: 'test_alert',
      title,
      body,
      status: 'scheduled',
      scheduledFor: new Date(Date.now() + delay * 1000),
      createdAt: new Date(),
      delaySeconds: delay,
    });
    scheduledDocId = scheduledRef.id;
  } catch (err) {
    console.warn('[Scheduled Push] Could not write durable scheduled record:', err.message);
  }

  res.status(200).json({
    ok: true,
    scheduled: true,
    scheduledId: scheduledDocId,
    delaySeconds: delay,
    message: `Server scheduled FCM push in ${delay}s. You can now close or clear the app from Recent Apps!`,
  });

  setTimeout(async () => {
    let pushResult = null;
    try {
      // 1. Record in-app notification in Firestore so it appears in the notification center
      const { getFirestore } = await import('firebase-admin/firestore');
      const db = getFirestore();
      await db.collection('users').doc(uid).collection('notifications').add({
        type: 'reminder',
        category: 'lifestyle',
        title,
        message: body,
        priority: 'low',
        status: 'delivered',
        deliveredAt: new Date(),
        createdAt: new Date(),
      });

      // 2. Dispatch real FCM push to all registered devices (wakes lock screen and notification tray)
      pushResult = await sendUserPush(uid, title, body, {
        type: 'test_alert',
        scheduled: 'true',
        deliveredAt: new Date().toISOString(),
      });

      if (scheduledDocId) {
        await db.collection('users').doc(uid).collection('scheduledNotifications').doc(scheduledDocId).update({
          status: pushResult?.delivered ? 'delivered' : 'failed',
          deliveredAt: new Date(),
          deliveryResult: pushResult,
        });
      }
    } catch (err) {
      console.warn('Scheduled push error:', err.message);
      if (scheduledDocId) {
        try {
          const { getFirestore } = await import('firebase-admin/firestore');
          const db = getFirestore();
          await db.collection('users').doc(uid).collection('scheduledNotifications').doc(scheduledDocId).update({
            status: 'failed',
            error: err.message,
          });
        } catch {}
      }
    }
  }, delay * 1000);
});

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


