import { pushNotification } from "./notifications";
import { toDate, checkinIdForDate } from "@/services/firebase/repositories";
import { calculateAdaptiveEvidence } from "@/features/healthRisk/engine";
import { buildHealthContext } from "@/core/adaptive/context";
import type { DailyCheckin } from "@/models";
import { CLINICAL_REVIEW_APPROVED, ENABLE_ADAPTIVE_V2 } from "@/core/constants/health";
import { ADAPTIVE_CONFIG } from "@/core/adaptive/config";

const DEDUPE_KEY = "hg_adaptive_notifications_state";

interface AdaptiveDedupeState {
  lastSent: Record<string, number>; // metric -> timestamp
  dailyCounts: Record<string, number>; // dateStr -> count
  sentEventKeys?: Record<string, boolean>; // eventKey -> sent
}

export function buildSafeAdaptiveReminder(
  metric: "sleepHours" | "waterGlasses" | "exerciseMinutes",
  todayStr: string,
  clinicalReviewApproved = CLINICAL_REVIEW_APPROVED,
) {
  const eventKey = `adaptive:${metric}:${todayStr}`;
  const category =
    metric === "sleepHours" ? "sleep" : metric === "waterGlasses" ? "water" : "exercise";
  // OAD-005: While clinical review is unapproved, never emit diagnostic/clinical risk alerts or PHI lockscreen copy.
  if (!clinicalReviewApproved) {
    const habitMessages: Record<typeof metric, { title: string; message: string }> = {
      sleepHours: {
        title: "Wellness logging reminder",
        message: "Open HealthGuardian when convenient to log your sleep routine.",
      },
      waterGlasses: {
        title: "Hydration logging reminder",
        message: "Open HealthGuardian when convenient to keep your hydration log up to date.",
      },
      exerciseMinutes: {
        title: "Activity logging reminder",
        message: "Open HealthGuardian when convenient to log your daily movement.",
      },
    };
    return {
      type: "habit_reminder" as const,
      category,
      title: habitMessages[metric].title,
      message: habitMessages[metric].message,
      priority: "low" as const,
      eventKey,
      clinicalDiagnostic: false,
    };
  }

  return {
    type: "pattern_alert" as const,
    category,
    title: "Your lifestyle patterns are changing",
    message: "Open HealthGuardian to review your recent wellness trend.",
    priority: "medium" as const,
    eventKey,
    clinicalDiagnostic: false,
  };
}

export async function syncAdaptiveNotifications(uid: string, checkins: DailyCheckin[]) {
  if (!ENABLE_ADAPTIVE_V2 || typeof window === "undefined" || checkins.length === 0) return;

  const newest = Math.max(...checkins.map((c) => toDate(c.date)?.getTime() || 0));
  if (Date.now() - newest > 7 * 86400000) return;
  const dedupeKey = `${DEDUPE_KEY}:${uid}`;
  const evidences = calculateAdaptiveEvidence(checkins);
  const context = buildHealthContext(evidences);

  // We only trigger adaptive notifications for lifestyle metrics: sleepHours, waterGlasses, exerciseMinutes
  const lifestyleMetrics = ["sleepHours", "waterGlasses", "exerciseMinutes"];
  const deviations = context.supportingEvidence.filter(
    (e) =>
      lifestyleMetrics.includes(e.metric) &&
      e.confidence >= ADAPTIVE_CONFIG.notificationAlertConfidence &&
      e.deviation !== null &&
      e.deviation < 0,
  );

  if (deviations.length === 0) return;

  // Load state from localStorage
  let state: AdaptiveDedupeState = { lastSent: {}, dailyCounts: {}, sentEventKeys: {} };
  try {
    const raw = window.localStorage.getItem(dedupeKey);
    if (raw) state = JSON.parse(raw);
  } catch {
    // default state
  }

  const todayStr = checkinIdForDate(new Date());
  const dailyCount = state.dailyCounts[todayStr] ?? 0;

  if (dailyCount >= 3) {
    // Daily limit of 3 notifications exceeded
    return;
  }

  // Find the most significant deviation to notify
  const toNotify = deviations
    .filter((e) => Date.now() - (state.lastSent[e.metric] || 0) >= 86400000)
    .sort(
      (a, b) =>
        b.confidence * Math.abs(b.deviation ?? 0) - a.confidence * Math.abs(a.deviation ?? 0),
    )[0];
  if (!toNotify || toNotify.deviation == null) return;

  const metric = toNotify.metric as "sleepHours" | "waterGlasses" | "exerciseMinutes";
  const now = Date.now();
  const lastSentTime = state.lastSent[metric] ?? 0;
  const reminder = buildSafeAdaptiveReminder(metric, todayStr, CLINICAL_REVIEW_APPROVED);

  // 24 hour cooldown & deterministic daily eventKey dedup check
  if (now - lastSentTime < 24 * 60 * 60 * 1000 || state.sentEventKeys?.[reminder.eventKey]) {
    return;
  }

  // Send the notification (createNotification enforces schemaVersion: 2 + dataGeneration)
  await pushNotification(uid, {
    type: reminder.type,
    category: reminder.category,
    title: reminder.title,
    message: reminder.message,
    priority: reminder.priority,
  });

  // Update localStorage state
  state.lastSent[metric] = now;
  state.dailyCounts[todayStr] = dailyCount + 1;
  state.sentEventKeys = { ...(state.sentEventKeys ?? {}), [reminder.eventKey]: true };
  window.localStorage.setItem(dedupeKey, JSON.stringify(state));
}
