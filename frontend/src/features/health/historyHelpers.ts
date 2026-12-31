import type { HealthRecord } from "@/models";

export type HistoryRangePreset = "30d" | "90d" | "1y" | "5y" | "custom";

export interface HistoryDateWindow {
  ok: boolean;
  startDate?: Date;
  endDate?: Date;
  rangeKey: string;
  error?: string;
}

function isValidCivil(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const parts = day.split("-").map(Number);
  const y = parts[0] ?? 0;
  const m = parts[1] ?? 0;
  const d = parts[2] ?? 0;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function resolveHistoryDateWindow(
  preset: HistoryRangePreset,
  customStart = "",
  customEnd = "",
  now = new Date(),
): HistoryDateWindow {
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);

  if (preset === "custom") {
    if (!isValidCivil(customStart) || !isValidCivil(customEnd)) {
      return {
        ok: false,
        rangeKey: `custom:${customStart}:${customEnd}`,
        error: "Enter valid start and end dates (YYYY-MM-DD).",
      };
    }
    if (customStart > customEnd) {
      return {
        ok: false,
        rangeKey: `custom:${customStart}:${customEnd}`,
        error: "Start date must be on or before end date.",
      };
    }
    const startDate = new Date(`${customStart}T00:00:00.000Z`);
    const endDate = new Date(`${customEnd}T23:59:59.999Z`);
    return {
      ok: true,
      startDate,
      endDate,
      rangeKey: `custom:${customStart}:${customEnd}`,
    };
  }

  const daysBack =
    preset === "30d" ? 30 : preset === "90d" ? 90 : preset === "1y" ? 365 : 365 * 5 + 2;
  const startDate = new Date(now);
  startDate.setHours(0, 0, 0, 0);
  startDate.setDate(startDate.getDate() - daysBack);
  return {
    ok: true,
    startDate,
    endDate: endOfToday,
    rangeKey: preset,
  };
}

export interface UnitSafeBiomarkerSeries {
  compatible: boolean;
  unit: string | null;
  units: string[];
  points: Array<{ date: string; value: number }>;
}

export function groupUnitSafeBiomarkerSeries(
  records: HealthRecord[],
  formatDate: (d: Date) => string = (d) =>
    d.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
): UnitSafeBiomarkerSeries {
  const validNumeric = records.filter(
    (r) => typeof r?.numericValue === "number" && Number.isFinite(r.numericValue),
  );
  const rawUnits = validNumeric.map((r) => (typeof r.unit === "string" ? r.unit.trim() : ""));
  const concreteUnits = Array.from(new Set(rawUnits.filter((u) => u.length > 0)));
  const hasMissingUnit = rawUnits.some((u) => u.length === 0);

  if (concreteUnits.length > 1 || (concreteUnits.length === 1 && hasMissingUnit)) {
    return {
      compatible: false,
      unit: null,
      units: hasMissingUnit ? [...concreteUnits, "unspecified"] : concreteUnits,
      points: [],
    };
  }
  if (concreteUnits.length === 0) {
    return { compatible: true, unit: null, units: [], points: [] };
  }
  const units = concreteUnits;

  const points: Array<{ date: string; value: number }> = [];
  for (const r of [...validNumeric].reverse()) {
    const raw = r.recordedAt as unknown;
    const d =
      raw instanceof Date
        ? raw
        : raw && typeof (raw as { toDate?: () => Date }).toDate === "function"
          ? (raw as { toDate: () => Date }).toDate()
          : null;
    if (!(d instanceof Date) || isNaN(d.getTime())) continue;
    points.push({
      date: formatDate(d),
      value: r.numericValue as number,
    });
  }

  return { compatible: true, unit: units[0] ?? null, units, points };
}
