import { createHash, randomUUID } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { getAdminApp, sendUserPush } from './firebase-admin.js';

export async function enqueueNotification(uid, input) {
  const app = getAdminApp();
  if (!app) throw new Error('Firebase Admin unavailable');
  const db = getFirestore(app);
  const id = createHash('sha256').update(uid + ':' + input.eventKey).digest('hex');
  const inbox = db.collection('users').doc(uid).collection('notifications').doc(id);
  const job = db.collection('notificationJobs').doc(id);
  const control = db.collection('notificationControls').doc(uid);
  const now = Date.now();
  return db.runTransaction(async tx => {
    const [existing, state] = await Promise.all([tx.get(inbox), tx.get(control)]);
    if (existing.exists) return id;
    const previous = state.data() || {};
    const minute = Math.floor(now / 60000);
    const count = previous.minute === minute ? previous.count || 0 : 0;
    if (count >= 10) throw new Error('Notification rate limit reached');
    const scheduled = input.dueAt != null;
    const send = scheduled || now - (previous.lastPush || 0) >= 15 * 60000;
    tx.set(inbox, { type: input.type, category: input.category, title: input.title,
      message: input.message, priority: input.priority, status: send ? 'scheduled' : 'pending',
      createdAt: new Date(now), ...(scheduled ? { scheduledAt: new Date(input.dueAt) } : {}) });
    if (send) tx.set(job, { uid, notificationId: id, title: input.title, body: input.message,
      dueAt: new Date(input.dueAt || now), expiresAt: new Date((input.dueAt || now) + 3600000),
      state: 'pending', category: input.category, attempts: 0, createdAt: new Date(now) });
    tx.set(control, { minute, count: count + 1, lastPush: send && !scheduled ? now : previous.lastPush || 0 }, { merge: true });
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
export async function drainNotifications() {
  if (running || !getAdminApp()) return;
  running = true;
  try {
    const db = getFirestore(getAdminApp());
    const schedules = await db.collection('notificationSchedules').where('dueAt', '<=', new Date()).limit(50).get();
    for (const schedule of schedules.docs) {
      const config = schedule.data();
      if (!config.enabled) continue;
      const dueAt = config.dueAt.toMillis();
      if (Date.now() - dueAt < 3600000) {
        await enqueueNotification(schedule.id, { eventKey: `daily:${dueAt}`, type: 'reminder', category: 'checkin',
          title: 'Your daily check-in', message: 'Take a moment to record how you are feeling in HealthGuardian.',
          priority: 'low', dueAt });
      }
      await db.runTransaction(async tx => {
        const latest = await tx.get(schedule.ref);
        if (latest.data()?.dueAt.toMillis() === dueAt) tx.update(schedule.ref, { dueAt: nextReminderTime(config.time, config.timezone) });
      });
    }
    const due = await db.collection('notificationJobs').where('dueAt', '<=', new Date()).limit(50).get();
    for (const doc of due.docs) {
      const lease = randomUUID();
      const item = await db.runTransaction(async tx => {
        const snap = await tx.get(doc.ref);
        const job = snap.data();
        if (!job || job.dueAt.toMillis() > Date.now()) return null;
        const inboxRef = db.collection('users').doc(job.uid).collection('notifications').doc(job.notificationId);
        const inbox = await tx.get(inboxRef);
        const schedule = job.category === 'checkin' ? await tx.get(db.collection('notificationSchedules').doc(job.uid)) : null;
        if (!inbox.exists || ['dismissed', 'cancelled', 'read'].includes(inbox.data().status) || (schedule && !schedule.data()?.enabled)) {
          tx.update(doc.ref, { state: 'cancelled', dueAt: new Date('9999-01-01') });
          return null;
        }
        if (job.expiresAt.toMillis() < Date.now()) {
          tx.update(doc.ref, { state: 'expired', dueAt: new Date('9999-01-01') });
          tx.update(db.collection('users').doc(job.uid).collection('notifications').doc(job.notificationId), { status: 'cancelled' });
          return null;
        }
        tx.update(doc.ref, { state: 'processing', lease, dueAt: new Date(Date.now() + 120000), attempts: job.attempts + 1 });
        return job;
      });
      if (!item) continue;
      let result;
      try { result = await sendUserPush(item.uid, item.title, item.body, { eventId: doc.id, url: '/app/notifications' }); }
      catch { result = { delivered: false, reason: 'send_error' }; }
      await db.runTransaction(async tx => {
        const current = await tx.get(doc.ref);
        if (current.data()?.lease !== lease) return;
        const inbox = db.collection('users').doc(item.uid).collection('notifications').doc(item.notificationId);
        const inboxSnapshot = await tx.get(inbox);
        const retry = !result.delivered && result.reason !== 'no_registered_devices' && item.attempts < 4;
        tx.update(doc.ref, { state: result.delivered ? 'accepted' : retry ? 'pending' : 'failed',
          dueAt: retry ? new Date(Date.now() + 60000 * 2 ** item.attempts) : new Date('9999-01-01'), result });
        tx.update(inbox, {
          status: ['read', 'dismissed'].includes(inboxSnapshot.data()?.status) ? inboxSnapshot.data().status : 'pending', pushStatus: result.delivered ? 'accepted' : retry ? 'retrying' : 'failed',
        });
      });
    }
  } finally { running = false; }
}
