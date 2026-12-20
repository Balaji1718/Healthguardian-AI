import type { DailyCheckin } from "@/models";

// A review can describe only part of one day. Missing or excluded fields
// must stay absent from the Firestore merge, since null deletes linked records.
export function reviewPatch(values: Partial<DailyCheckin>, include: Record<string, boolean>) {
  const patch: Partial<DailyCheckin> = {};
  for (const key of ["sleepHours", "waterGlasses", "exerciseMinutes", "weightKg"] as const) {
    if (include[key] && values[key] != null) patch[key] = values[key];
  }
  if (patch.exerciseMinutes != null && values.exerciseType)
    patch.exerciseType = values.exerciseType;
  if (include["wellbeing"] && values.wellbeing) patch.wellbeing = values.wellbeing;
  if (values.foodQuality) patch.foodQuality = values.foodQuality;
  if (include["bloodPressure"] && values.systolicBP != null && values.diastolicBP != null) {
    patch.systolicBP = values.systolicBP;
    patch.diastolicBP = values.diastolicBP;
  }
  if (include["bloodGlucose"] && values.bloodGlucose != null) {
    patch.bloodGlucose = values.bloodGlucose;
    patch.bloodGlucoseUnit = values.bloodGlucoseUnit || "";
    patch.glucoseContext = values.glucoseContext ?? "unknown";
  }
  if (include["symptoms"] && values.symptoms?.length) patch.symptoms = values.symptoms;
  if (include["tags"] && values.tags?.length) patch.tags = values.tags;
  if (include["notes"] && values.notes) patch.notes = values.notes;
  if (include["observations"] && values.observations?.length)
    patch.observations = values.observations;
  return patch;
}
