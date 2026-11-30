import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';

let now = Date.now();
class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
const store = new Map();
let tail = Promise.resolve();
let sends = 0;
let fail = false;
function ref(path) {
  return { path, collection: name => collection(path + '/' + name) };
}
function snapshot(r) {
  const raw = store.get(r.path);
  const data = raw && Object.fromEntries(Object.entries(raw).map(([k,v]) => [k, v instanceof Date ? { toMillis: () => v.getTime() } : v]));
  return { id: r.path.split('/').at(-1), ref: r, exists: !!raw, data: () => data };
}
function collection(path) {
  return {
    doc: id => ref(path + '/' + id),
    where: (_field, _op, date) => ({
      limit: limit => ({
        get: async () => ({ docs: [...store.entries()]
          .filter(([k,v]) => k.startsWith(path + '/') && v.dueAt <= date)
          .slice(0,limit).map(([k]) => snapshot(ref(k))) }),
      }),
    }),
  };
}
const db = { collection, runTransaction: fn => {
  const pending = tail.then(async () => {
    const writes = [];
    const result = await fn({ get: async r => snapshot(r), set: (r,v,opts) => writes.push(() => store.set(r.path, opts?.merge ? {...store.get(r.path),...v} : v)), update: (r,v) => writes.push(() => store.set(r.path,{...store.get(r.path),...v})) });
    writes.forEach(fn => fn()); return result;
  }); tail = pending.catch(() => {}); return pending;
} };
const source = fs.readFileSync(new URL('./notification-jobs.js', import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'').replaceAll('export async function','async function').replaceAll('export function','function');
const context = { Date: Clock, createHash, randomUUID, getAdminApp: () => ({}), getFirestore: () => db,
  sendUserPush: async () => { sends++; if(fail)throw new Error('transient');return {delivered:true,successCount:1,failureCount:0}; } };
vm.runInNewContext(source + ';globalThis.api={enqueueNotification,drainNotifications,nextReminderTime}',context);
const { enqueueNotification: enqueue, drainNotifications: drain } = context.api;
const input = {eventKey:'same',type:'pattern_alert',category:'sleep',title:'Update',message:'Open app',priority:'low'};
const [a,b] = await Promise.all([enqueue('A',input),enqueue('A',input)]);
assert.equal(a,b);assert.equal([...store.keys()].filter(k=>k.startsWith('notificationJobs/')).length,1);
await Promise.all([drain(),drain()]);assert.equal(sends,1);
await drain();assert.equal(sends,1);
await enqueue('A',{...input,eventKey:'different'});await drain();assert.equal(sends,1);
await enqueue('B',input);await drain();assert.equal(sends,2);
const scheduled=await enqueue('A',{...input,eventKey:'later',dueAt:now+60000});
await drain();assert.equal(sends,2);
now+=60001;fail=true;await drain();assert.equal(sends,3);assert.equal(store.get('notificationJobs/'+scheduled).state,'pending');
now+=60001;fail=false;await drain();assert.equal(sends,4);assert.equal(store.get('notificationJobs/'+scheduled).state,'accepted');
await enqueue('C',{...input,eventKey:'expired',dueAt:now+1000});now+=3602000;await drain();assert.equal(sends,4);
assert.equal([...store.values()].some(v=>v.state==='expired'),true);
console.log('PASS: concurrent deduplication, single drain, accepted-job exclusion, shared cooldown, account isolation, scheduled timing, retry recovery, expiration.');

assert.equal(context.api.nextReminderTime('20:00','Asia/Kolkata',Date.parse('2026-11-30T12:00:00Z')).toISOString(),'2026-11-30T14:30:00.000Z');
assert.equal(context.api.nextReminderTime('20:00','Asia/Kolkata',Date.parse('2026-11-30T15:00:00Z')).toISOString(),'2026-12-01T14:30:00.000Z');
assert.throws(() => context.api.nextReminderTime('20:00','invalid/timezone'));
console.log('PASS: timezone conversion, following-day scheduling, invalid timezone rejection.');
