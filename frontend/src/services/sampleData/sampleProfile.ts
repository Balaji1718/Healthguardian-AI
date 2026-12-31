import type { DailyCheckin, Goal } from "@/models";

export const SAMPLE_STORAGE_KEY = "healthguardian_is_sample_profile";
export const DEMO_SANDBOX_KEY_PREFIX = "hg_demo_sandbox_v2:";

export interface DemoSandboxState {
  active: boolean;
  uid: string;
  loadedAt: string;
  checkins: DailyCheckin[];
  goals: Goal[];
}

/**
 * Isolated UID-namespaced in-memory demo sandbox.
 * Demo state is intentionally non-persistent across full page reloads so browser
 * storage failures (e.g., localStorage.removeItem throwing) can never resurrect
 * cleared demo state or contaminate personal records.
 */
const memorySandboxes = new Map<string, DemoSandboxState>();

export function demoSandboxStorageKey(uid: string): string {
  return `${DEMO_SANDBOX_KEY_PREFIX}${uid}`;
}

export function isSampleProfileActive(uid?: string | null): boolean {
  if (!uid) return false;
  return Boolean(memorySandboxes.get(uid)?.active);
}

export function getSampleCheckins(uid?: string | null): DailyCheckin[] {
  if (!uid) return [];
  const sandbox = memorySandboxes.get(uid);
  return sandbox?.active ? sandbox.checkins : [];
}

export function getSampleGoals(uid?: string | null): Goal[] {
  if (!uid) return [];
  const sandbox = memorySandboxes.get(uid);
  return sandbox?.active ? sandbox.goals : [];
}

/** Read-only check for pre-WP-01 legacy sample flag; never mutates or deletes legacy Firestore records. */
export function hasLegacySampleFlag(): boolean {
  try {
    return (
      typeof localStorage !== "undefined" && localStorage.getItem(SAMPLE_STORAGE_KEY) === "true"
    );
  } catch {
    return false;
  }
}

/**
 * Pure selector enforcing complete demo visualization isolation:
 * when demo mode is active, real check-ins, real verified medical results,
 * real goals, and notification sync side effects are completely excluded.
 */
export function selectDashboardDemoScope<TVerified = unknown>(params: {
  isSampleActive: boolean;
  sampleCheckins: DailyCheckin[];
  sampleGoals: Goal[];
  realCheckins: DailyCheckin[];
  realVerifiedResults: TVerified[];
  realGoals: Goal[];
}) {
  if (params.isSampleActive) {
    return {
      checkins: params.sampleCheckins,
      verifiedResults: [] as TVerified[],
      goals: params.sampleGoals,
      allowNotificationSync: false,
    };
  }
  return {
    checkins: params.realCheckins,
    verifiedResults: params.realVerifiedResults,
    goals: params.realGoals,
    allowNotificationSync: true,
  };
}

/**
 * Generates 7 realistic days of synthetic sample check-ins and an initial wellness goal
 * strictly inside the UID-namespaced in-memory demo sandbox (zero Firestore writes).
 */
export async function loadSampleHealthProfile(uid: string): Promise<void> {
  if (!uid) {
    throw new Error("Authenticated user ID is required for demo sandbox.");
  }

  const sampleHabits = [
    {
      sleep: 7.5,
      water: 7,
      exercise: 30,
      type: "Walking",
      sys: 120,
      dia: 80,
      bg: 92,
      mood: "great" as const,
    },
    {
      sleep: 7.0,
      water: 6,
      exercise: 25,
      type: "Jogging",
      sys: 118,
      dia: 78,
      bg: 95,
      mood: "good" as const,
    },
    {
      sleep: 6.5,
      water: 8,
      exercise: 40,
      type: "Cycling",
      sys: 122,
      dia: 82,
      bg: 96,
      mood: "good" as const,
    },
    {
      sleep: 7.0,
      water: 7,
      exercise: 30,
      type: "Walking",
      sys: 121,
      dia: 80,
      bg: 94,
      mood: "great" as const,
    },
    {
      sleep: 8.0,
      water: 6,
      exercise: 35,
      type: "Yoga",
      sys: 119,
      dia: 79,
      bg: 90,
      mood: "great" as const,
    },
    {
      sleep: 7.5,
      water: 8,
      exercise: 30,
      type: "Walking",
      sys: 120,
      dia: 80,
      bg: 93,
      mood: "good" as const,
    },
    {
      sleep: 7.5,
      water: 7,
      exercise: 30,
      type: "Walking",
      sys: 120,
      dia: 80,
      bg: 92,
      mood: "great" as const,
    },
  ];

  const now = new Date();
  const checkins: DailyCheckin[] = [];

  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const data = sampleHabits[6 - i]!;
    checkins.unshift({
      id: `demo-checkin-${i}`,
      date: d,
      sleepHours: data.sleep,
      waterGlasses: data.water,
      exerciseMinutes: data.exercise,
      exerciseType: data.type,
      systolicBP: data.sys,
      diastolicBP: data.dia,
      bloodGlucose: data.bg,
      symptoms: [],
      wellbeing: data.mood,
      notes: i === 0 ? "Felt energized after morning walk." : undefined,
      source: "manual",
      verificationStatus: "user_verified",
    });
  }

  const goals: Goal[] = [
    {
      id: "demo-goal-1",
      goalType: "sleep",
      title: "Daily Hydration & Sleep Rhythm",
      description: "Maintain 7+ hours of sleep and at least 6 glasses of water daily.",
      targetValue: 7,
      progressValue: 7,
      unit: "hours",
      frequency: "daily",
      startDate: now,
      status: "active",
    },
  ];

  memorySandboxes.set(uid, {
    active: true,
    uid,
    loadedAt: now.toISOString(),
    checkins,
    goals,
  });
}

/**
 * Clears ONLY the specified user's isolated in-memory demo sandbox.
 * Never deletes personal Firestore health records, goals, or legacy ambiguous records.
 */
export async function clearSampleHealthProfile(uid: string): Promise<void> {
  if (!uid) return;
  memorySandboxes.delete(uid);
}
