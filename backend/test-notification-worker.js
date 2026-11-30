import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const handlers = new Map();
let background, displayed = 0, skipped = 0, claimed = 0;
const self = {
  skipWaiting: () => { skipped++; return Promise.resolve(); },
  clients: { claim: () => { claimed++; return Promise.resolve(); } },
  registration: { showNotification: async () => { displayed++; } },
  addEventListener: (event, handler) => handlers.set(event, handler),
};
vm.runInNewContext(fs.readFileSync(new URL('../frontend/public/sw.js', import.meta.url),'utf8'), {
  self, importScripts() {}, console,
  firebase: { initializeApp() {}, messaging: () => ({ onBackgroundMessage: handler => { background = handler; } }) },
  caches: { open: async () => ({addAll: async () => {}}), keys: async () => ['healthguardian-v1'], delete: async () => true },
});
assert.equal(handlers.has('push'), false, 'Firebase must be the sole push event handler');
await background({notification:{title:'Test',body:'Body'},data:{eventId:'one'}});
assert.equal(displayed,0,'Firebase notification payload must not also be displayed manually');
await background({data:{title:'Data-only test',body:'Body',eventId:'two'}});
assert.equal(displayed,1,'Data-only payload must display exactly once');
for (const name of ['install','activate']) {
  let work; handlers.get(name)({ waitUntil: promise => { work = promise; } }); await work;
}
assert.equal(skipped,1,'Updated worker should activate without waiting for all tabs to close');
assert.equal(claimed,1,'Updated worker should control existing app clients');
console.log('PASS: single push owner, no duplicate notification payload, data-only display, immediate worker activation and client takeover.');
