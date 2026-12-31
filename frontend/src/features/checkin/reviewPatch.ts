import type { DailyCheckin } from "@/models";

// A review can describe only part of one day. Missing or excluded fields
// must stay absent from the Firestore merge, while explicitly cleared fields
// emit `null` to delete stored values and linked healthRecords atomically.
export function reviewPatch(
  values: Partial<DailyCheckin>,
  include: Record<string, boolean>,
  cleared: Record<string, boolean> = {},
) {
  const patch: Partial<DailyCheckin> = {};
  for (const key of ["sleepHours", "waterGlasses", "exerciseMinutes", "weightKg"] as const) {
    if (cleared[key]) {
      patch[key] = null;
      if (key === "exerciseMinutes") patch.exerciseType = null;
    } else if (include[key] && values[key] != null) {
      patch[key] = values[key];
    }
  }
  if (!cleared["exerciseMinutes"] && patch.exerciseMinutes != null && values.exerciseType) {
    patch.exerciseType = values.exerciseType;
  }
  if (cleared["wellbeing"]) {
    patch.wellbeing = null;
  } else if (include["wellbeing"] && values.wellbeing) {
    patch.wellbeing = values.wellbeing;
  }
  if (cleared["foodQuality"]) {
    patch.foodQuality = null;
  } else if (values.foodQuality) {
    patch.foodQuality = values.foodQuality;
  }
  if (cleared["bloodPressure"]) {
    patch.systolicBP = null;
    patch.diastolicBP = null;
  } else if (include["bloodPressure"] && values.systolicBP != null && values.diastolicBP != null) {
    patch.systolicBP = values.systolicBP;
    patch.diastolicBP = values.diastolicBP;
  }
  if (cleared["bloodGlucose"]) {
    patch.bloodGlucose = null;
    patch.bloodGlucoseUnit = null;
    patch.glucoseContext = null;
  } else if (include["bloodGlucose"] && values.bloodGlucose != null) {
    patch.bloodGlucose = values.bloodGlucose;
    patch.bloodGlucoseUnit = values.bloodGlucoseUnit || "";
    patch.glucoseContext = values.glucoseContext ?? "unknown";
  }
  if (cleared["symptoms"]) {
    patch.symptoms = null;
  } else if (include["symptoms"] && values.symptoms?.length) {
    patch.symptoms = values.symptoms;
  }
  if (cleared["tags"]) {
    patch.tags = null;
  } else if (include["tags"] && values.tags?.length) {
    patch.tags = values.tags;
  }
  if (cleared["notes"]) {
    patch.notes = null;
  } else if (include["notes"] && values.notes) {
    patch.notes = values.notes;
  }
  if (include["observations"] && values.observations?.length) {
    patch.observations = values.observations;
  }
  return patch;
}
