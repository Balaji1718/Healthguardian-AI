import type { DailyCheckin, Goal, MedicalResult } from "@/models";

export type EvidenceCoverageLevel = "insufficient" | "low" | "moderate" | "high";

export interface EvidenceCoverageSummary {
  distinctDays30d: number;
  verifiedLabsCount: number;
  activeRoutinesCount: number;
  coverageLevel: EvidenceCoverageLevel;
  label: string;
  summary: string;
}

function toCivilDay(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === "string") {
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString().slice(0, 10);
  }
  if (
    typeof val === "object" &&
    "toDate" in val &&
    typeof (val as { toDate: () => Date }).toDate === "function"
  ) {
    const d = (val as { toDate: () => Date }).toDate();
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  if (
    typeof val === "object" &&
    "seconds" in val &&
    typeof (val as { seconds: number }).seconds === "number"
  ) {
    return new Date((val as { seconds: number }).seconds * 1000).toISOString().slice(0, 10);
  }
  return null;
}

function resolveTodayCivil(nowMs: number, timeZone?: string): string {
  try {
    const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) {
      return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(nowMs));
    }
  } catch {
    /* fallback below */
  }
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDaysCivil(day: string, deltaDays: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function computeEvidenceCoverage(input: {
  checkins: DailyCheckin[];
  verifiedResults: MedicalResult[];
  goals: Goal[];
  nowMs?: number;
  timeZone?: string;
  todayCivil?: string;
}): EvidenceCoverageSummary {
  const nowMs = input.nowMs ?? Date.now();
  const todayCivil =
    input.todayCivil && /^\d{4}-\d{2}-\d{2}$/.test(input.todayCivil)
      ? input.todayCivil
      : resolveTodayCivil(nowMs, input.timeZone);
  const cutoffCivil = addDaysCivil(todayCivil, -29);

  const distinctDays = new Set<string>();
  for (const c of input.checkins) {
    const day =
      typeof c.dateCivil === "string" && /^\d{4}-\d{2}-\d{2}$/.test(c.dateCivil)
        ? c.dateCivil
        : toCivilDay(c.date);
    if (day && day >= cutoffCivil && day <= todayCivil) {
      distinctDays.add(day);
    }
  }

  const distinctDays30d = distinctDays.size;
  const verifiedLabsCount = input.verifiedResults.filter((r) => r.userVerified !== false).length;
  const activeRoutinesCount = input.goals.filter((g) => g.status === "active").length;

  let coverageLevel: EvidenceCoverageLevel;
  let label: string;
  let summary: string;

  if (distinctDays30d < 3) {
    coverageLevel = "insufficient";
    label = "Insufficient Data";
    summary =
      "Insufficient Data — fewer than 3 distinct calendar days logged in the last 30 days. This reflects missing data, not a healthy or unhealthy status.";
  } else if (distinctDays30d < 7) {
    coverageLevel = "low";
    label = "Low Coverage";
    summary = `${distinctDays30d} distinct day(s) logged in the last 30 days. Log more days for reliable personal baselines.`;
  } else if (distinctDays30d < 15) {
    coverageLevel = "moderate";
    label = "Moderate Coverage";
    summary = `${distinctDays30d} distinct day(s) logged in the last 30 days.`;
  } else {
    coverageLevel = "high";
    label = "High Coverage";
    summary = `${distinctDays30d} distinct day(s) logged in the last 30 days.`;
  }

  return {
    distinctDays30d,
    verifiedLabsCount,
    activeRoutinesCount,
    coverageLevel,
    label,
    summary,
  };
}
