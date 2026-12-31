import { createHash, randomUUID } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { getAdminApp, sendUserPush } from './firebase-admin.js';
import {
  assertNoPhiInPushPayload,
  buildGenericPushPayload,
  isWithinQuietHours,
  nextAllowedSendMs,
} from './notification-policy.js';

export async function enqueueNotification(uid, input) {
  const app = getAdminApp();
  if (!app) throw new Error('Firebase Admin unavailable');
  const db = getFirestore(app);
  const id = createHash('sha256').update(uid + ':' + input.eventKey).digest('hex');
  const lcRef = db.doc(`users/${uid}/lifecycleState/main`);
  const inbox = db.collection('users').doc(uid).collection('notifications').doc(id);
  const job = db.collection('notificationJobs').doc(id);
  const control = db.collection('notificationControls').doc(uid);
  const now = Date.now();

  let safeJobTitle = input.title;
  let safeJobBody = input.message;
  try {
    assertNoPhiInPushPayload({ title: safeJobTitle, body: safeJobBody });
  } catch {
    const generic = buildGenericPushPayload(input.category || 'general', 'en');
    safeJobTitle = generic.title;
    safeJobBody = generic.body;
  }

  return db.runTransaction(async tx => {
    const [lcSnap, existing, state] = await Promise.all([
      tx.get(lcRef),
      tx.get(inbox),
      tx.get(control),
    ]);
    if (!lcSnap.exists || lcSnap.data()?.deletionState !== 'none') {
      throw new Error('LIFECYCLE_BLOCKED: Account lifecycle unavailable or deletion active.');
    }
    if (existing.exists) return id;
    const dataGeneration =
      typeof lcSnap.data()?.dataGeneration === 'number' ? lcSnap.data().dataGeneration : 1;
    const previous = state.data() || {};
    const minute = Math.floor(now / 60000);
    const count = previous.minute === minute ? previous.count || 0 : 0;
    if (count >= 10) throw new Error('Notification rate limit reached');
    const scheduled = input.dueAt != null;
    const send = scheduled || now - (previous.lastPush || 0) >= 15 * 60000;
    tx.set(inbox, {
      type: input.type,
      category: input.category,
      title: safeJobTitle,
      message: safeJobBody,
      priority: input.priority,
      status: send ? 'scheduled' : 'pending',
      schemaVersion: 2,
      dataGeneration,
      createdAt: new Date(now),
      ...(scheduled ? { scheduledAt: new Date(input.dueAt) } : {}),
    });
    if (send) {
      tx.set(job, {
        uid,
        notificationId: id,
        title: safeJobTitle,
        body: safeJobBody,
        dueAt: new Date(input.dueAt || now),
        expiresAt: new Date((input.dueAt || now) + 3600000),
        state: 'pending',
        category: input.category,
        attempts: 0,
        createdAt: new Date(now),
      });
    }
    tx.set(
      control,
      { minute, count: count + 1, lastPush: send && !scheduled ? now : previous.lastPush || 0 },
      { merge: true },
    );
    return id;
  });
}

export function nextReminderTime(time, timezone, after = Date.now()) {
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  for (let candidate = Math.floor(after / 60000) * 60000 + 60000; candidate <= after + 49 * 3600000; candidate += 60000) {
    if (formatter.format(new Date(candidate)) === time) return new Date(candidate);
  }
  throw new Error('Could not calculate reminder time');
}

let running = false;
export async function drainNotifications(deps = {}) {
  if (running || !getAdminApp()) return;
  const nowMsFn = deps.nowMsFn ?? (() => Date.now());
  const sendPushFn = deps.sendUserPushFn ?? sendUserPush;
  running = true;
  try {
    const db = getFirestore(getAdminApp());
    const nowMs = nowMsFn();
    const schedules = await db.collection('notificationSchedules').where('dueAt', '<=', new Date(nowMs)).limit(50).get();
    for (const schedule of schedules.docs) {
      const config = schedule.data();
      if (!config.enabled) continue;
      const dueAt = config.dueAt.toMillis();
      if (nowMs - dueAt < 3600000) {
        await enqueueNotification(schedule.id, { eventKey: `daily:${dueAt}`, type: 'reminder', category: 'checkin',
          title: 'HealthGuardian Reminder', message: 'You have a daily wellness check-in reminder waiting in HealthGuardian.',
          priority: 'low', dueAt });
      }
      await db.runTransaction(async tx => {
        const latest = await tx.get(schedule.ref);
        if (latest.data()?.dueAt.toMillis() === dueAt) {
          tx.update(schedule.ref, { dueAt: nextReminderTime(config.time, config.timezone, nowMs) });
        }
      });
    }
    const due = await db.collection('notificationJobs').where('dueAt', '<=', new Date(nowMs)).limit(50).get();
    for (const doc of due.docs) {
      const lease = randomUUID();
      const item = await db.runTransaction(async tx => {
        const snap = await tx.get(doc.ref);
        const job = snap.data();
        if (!job || job.dueAt.toMillis() > nowMs) return null;
        const inboxRef = db.collection('users').doc(job.uid).collection('notifications').doc(job.notificationId);
        const inbox = await tx.get(inboxRef);
        const controlsSnap = await tx.get(db.collection('notificationControls').doc(job.uid));
        const controls = controlsSnap.exists ? controlsSnap.data() : null;
        const schedule = job.category === 'checkin' ? await tx.get(db.collection('notificationSchedules').doc(job.uid)) : null;
        if (
          !inbox.exists ||
          ['dismissed', 'cancelled', 'read'].includes(inbox.data().status) ||
          (schedule && !schedule.data()?.enabled) ||
          (controls && controls.enabled === false)
        ) {
          tx.update(doc.ref, { state: 'cancelled', dueAt: new Date('9999-01-01') });
          return null;
        }
        if (controls && isWithinQuietHours(nowMs, controls)) {
          const deferredMs = nextAllowedSendMs(nowMs, controls);
          tx.update(doc.ref, {
            state: 'pending',
            dueAt: new Date(deferredMs),
            expiresAt: new Date(deferredMs + 3_600_000),
          });
          tx.update(inboxRef, { scheduledAt: new Date(deferredMs) });
          return null;
        }
        if (job.expiresAt.toMillis() < nowMs) {
          tx.update(doc.ref, { state: 'expired', dueAt: new Date('9999-01-01') });
          tx.update(inboxRef, { status: 'cancelled' });
          return null;
        }
        if (controls && controls.pushEnabled === false) {
          const curStatus = inbox.data()?.status;
          tx.update(doc.ref, {
            state: 'accepted',
            dueAt: new Date('9999-01-01'),
            result: { delivered: false, reason: 'in_app_only_push_disabled' },
          });
          tx.update(inboxRef, {
            status: ['read', 'dismissed'].includes(curStatus) ? curStatus : 'delivered',
            deliveredAt: new Date(nowMs),
          });
          return null;
        }
        tx.update(doc.ref, { state: 'processing', lease, dueAt: new Date(nowMs + 120000), attempts: job.attempts + 1 });
        return { ...job, preferredTokenHash: controls?.preferredTokenHash || null };
      });
      if (!item) continue;
      let result;
      try {
        let safeTitle = item.title;
        let safeBody = item.body;
        try {
          assertNoPhiInPushPayload({ title: safeTitle, body: safeBody });
        } catch {
          const generic = buildGenericPushPayload(item.category || 'general', 'en');
          safeTitle = generic.title;
          safeBody = generic.body;
        }
        if (item.preferredTokenHash) {
          const ownerSnap = await db.collection('pushTokenOwners').doc(item.preferredTokenHash).get();
          if (ownerSnap.exists && (ownerSnap.data()?.uid !== item.uid || ownerSnap.data()?.revoked)) {
            result = { delivered: false, reason: 'token_revoked_or_reassigned' };
          } else {
            result = await sendPushFn(item.uid, safeTitle, safeBody, { eventId: doc.id, url: '/app/notifications' });
          }
        } else {
          result = await sendPushFn(item.uid, safeTitle, safeBody, { eventId: doc.id, url: '/app/notifications' });
        }
      } catch {
        result = { delivered: false, reason: 'send_error' };
      }
      await db.runTransaction(async tx => {
        const current = await tx.get(doc.ref);
        if (current.data()?.lease !== lease) return;
        const inboxRef = db.collection('users').doc(item.uid).collection('notifications').doc(item.notificationId);
        const inboxSnapshot = await tx.get(inboxRef);
        const curStatus = inboxSnapshot.data()?.status;
        const retry = !result.delivered && result.reason !== 'no_registered_devices' && item.attempts < 4;
        tx.update(doc.ref, {
          state: result.delivered ? 'accepted' : retry ? 'pending' : 'failed',
          dueAt: retry ? new Date(nowMs + 60000 * 2 ** item.attempts) : new Date('9999-01-01'),
          result,
        });
        tx.update(inboxRef, {
          status: ['read', 'dismissed'].includes(curStatus)
            ? curStatus
            : result.delivered
              ? 'delivered'
              : 'pending',
          ...(result.delivered ? { deliveredAt: new Date(nowMs) } : {}),
        });
      });
    }
  } finally {
    running = false;
  }
}
