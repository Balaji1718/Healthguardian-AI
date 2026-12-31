import type { DailyCheckin } from "@/models";

/** Missing or unfamiliar units cannot be compared across records. */
export function glucoseMgDl(reading: Pick<DailyCheckin, "bloodGlucose" | "bloodGlucoseUnit">) {
  const value = reading.bloodGlucose;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  switch (reading.bloodGlucoseUnit?.trim().toLowerCase()) {
    case "mg/dl":
      return value;
    case "mmol/l":
      return Math.round(value * 18 * 100) / 100;
    default:
      return null;
  }
}
