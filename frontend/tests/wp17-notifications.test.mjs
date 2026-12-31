import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  assertNoPhiInPushPayload,
  buildGenericPushPayload,
  isWithinQuietHours,
  nextAllowedSendMs,
} from "../../backend/notification-policy.js";

test("WP-17: wrap-around and same-day quiet hours evaluate timezone accurately", () => {
  const wrapControls = {
    quietHoursEnabled: true,
    quietStart: "22:00",
    quietEnd: "07:00",
    timezone: "Asia/Kolkata", // UTC+05:30
  };

  // 2026-12-27 23:30 IST = 18:00 UTC
  const lateNightUtc = Date.parse("2026-12-27T18:00:00.000Z");
  assert.equal(isWithinQuietHours(lateNightUtc, wrapControls), true);

  // Next allowed send = 2026-12-28 07:00 IST = 2026-12-28T01:30:00.000Z
  const nextMs = nextAllowedSendMs(lateNightUtc, wrapControls);
  assert.equal(new Date(nextMs).toISOString(), "2026-12-28T01:30:00.000Z");
  assert.equal(isWithinQuietHours(nextMs, wrapControls), false);

  // 2026-12-28 06:15 IST = 00:45 UTC (still quiet)
  const earlyMorningUtc = Date.parse("2026-12-28T00:45:00.000Z");
  assert.equal(isWithinQuietHours(earlyMorningUtc, wrapControls), true);

  // 2026-12-28 08:00 IST = 02:30 UTC (allowed)
  const morningUtc = Date.parse("2026-12-28T02:30:00.000Z");
  assert.equal(isWithinQuietHours(morningUtc, wrapControls), false);
  assert.equal(nextAllowedSendMs(morningUtc, wrapControls), morningUtc);

  // Same-day window 13:00-15:00 IST
  const sameDayControls = {
    quietHoursEnabled: true,
    quietStart: "13:00",
    quietEnd: "15:00",
    timezone: "Asia/Kolkata",
  };
  // 14:00 IST = 08:30 UTC
  assert.equal(isWithinQuietHours(Date.parse("2026-12-28T08:30:00.000Z"), sameDayControls), true);
  // 15:30 IST = 10:00 UTC
  assert.equal(isWithinQuietHours(Date.parse("2026-12-28T10:00:00.000Z"), sameDayControls), false);

  // Disabled quiet hours allows all times
  assert.equal(
    isWithinQuietHours(lateNightUtc, { ...wrapControls, quietHoursEnabled: false }),
    false,
  );
});

test("WP-17: buildGenericPushPayload produces EN/TA/HI non-PHI text & assertNoPhiInPushPayload rejects PHI", () => {
  for (const lang of ["en", "ta", "hi"]) {
    for (const cat of ["checkin", "goal", "report", "wellness", "general"]) {
      const payload = buildGenericPushPayload(cat, lang);
      assert.equal(assertNoPhiInPushPayload(payload), true);
    }
  }

  assert.throws(
    () =>
      assertNoPhiInPushPayload({
        title: "HealthGuardian Alert",
        body: "Your BP is 145/92 mmHg today",
      }),
    /PHI_DETECTED_IN_PUSH_PAYLOAD/,
  );
  assert.throws(
    () =>
      assertNoPhiInPushPayload({
        title: "Lab Update",
        body: "HbA1c 6.8% recorded",
      }),
    /PHI_DETECTED_IN_PUSH_PAYLOAD/,
  );
  assert.throws(
    () =>
      assertNoPhiInPushPayload({
        title: "Urgent",
        body: "chest pain reported",
      }),
    /PHI_DETECTED_IN_PUSH_PAYLOAD/,
  );
});

test("WP-17: single unified sw.js, no competing firebase-messaging-sw.js, & notifications UI wired", () => {
  assert.equal(existsSync(path.resolve("frontend/public/firebase-messaging-sw.js")), false);
  const swSrc = readFileSync(path.resolve("frontend/public/sw.js"), "utf8");
  assert.match(swSrc, /HealthGuardian Reminder/);
  assert.match(swSrc, /notificationclick/);
  assert.equal(/payload\.data\?\.title/.test(swSrc), false);

  const webPushSrc = readFileSync(
    path.resolve("frontend/src/services/notifications/webPush.ts"),
    "utf8",
  );
  assert.match(webPushSrc, /\/sw\.js/);
  assert.match(webPushSrc, /\/api\/notifications\/tokens\/register/);
  assert.match(webPushSrc, /\/api\/notifications\/tokens\/revoke/);
  assert.equal(/firebase-messaging-sw/.test(webPushSrc), false);

  const notifPageSrc = readFileSync(
    path.resolve("frontend/src/routes/app/notifications.tsx"),
    "utf8",
  );
  assert.match(notifPageSrc, /NotificationControlsSettings/);
  assert.match(notifPageSrc, /fetchNotificationControls/);
  assert.match(notifPageSrc, /saveNotificationControls/);
  assert.match(notifPageSrc, /setFilter\("dismissed"\)/);
});
