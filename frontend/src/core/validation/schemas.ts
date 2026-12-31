import { z } from "zod";

const optionalNumber = (min: number, max: number) =>
  z
    // Null/empty branches must come BEFORE z.coerce.number() — coerce.number() evaluates
    // Number("") === 0 which passes min(0), incorrectly storing 0 for blank fields.
    .union([z.literal(""), z.undefined(), z.null(), z.coerce.number().min(min).max(max)])
    .transform((v) => (v === "" || v === undefined || v === null ? null : Number(v)))
    .optional();

export const BLOOD_GLUCOSE_UNITS = ["mg/dL", "mmol/L"] as const;
export const GLUCOSE_CONTEXTS = ["fasting", "nonfasting", "unknown"] as const;

export function isValidCivilDate(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const parts = day.split("-").map(Number);
  const y = parts[0] ?? 0;
  const m = parts[1] ?? 0;
  const d = parts[2] ?? 0;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function todayCivilInTimezone(timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function isFutureCivilDate(day: string, timeZone?: string): boolean {
  if (!isValidCivilDate(day)) return false;
  return day > todayCivilInTimezone(timeZone);
}

export const authSchema = z.object({
  email: z.string().email("Enter a valid email address"),
  password: z.string().min(8, "Use at least 8 characters"),
});

export const registerSchema = authSchema.extend({
  displayName: z.string().min(2, "Enter your name").max(60),
});

/** Every check-in field is optional: unknown values stay unknown, never fake zeros. */
export const checkinSchema = z
  .object({
    dateCivil: z
      .string()
      .refine((v) => isValidCivilDate(v), "Enter a valid calendar date (YYYY-MM-DD)")
      .refine((v) => !isFutureCivilDate(v), "Future-dated health observations are not allowed")
      .optional(),
    sleepHours: optionalNumber(0, 24),
    waterGlasses: optionalNumber(0, 30),
    exerciseMinutes: optionalNumber(0, 600),
    exerciseType: z.string().max(40).nullable().optional(),
    foodQuality: z.string().nullable().optional(),
    weightKg: optionalNumber(20, 400),
    wellbeing: z.string().nullable().optional(),
    systolicBP: optionalNumber(60, 260),
    diastolicBP: optionalNumber(30, 200),
    bloodGlucose: optionalNumber(1, 900),
    bloodGlucoseUnit: z.union([z.literal(""), z.enum(BLOOD_GLUCOSE_UNITS), z.null()]).optional(),
    glucoseContext: z.union([z.enum(GLUCOSE_CONTEXTS), z.null()]).optional(),
    notes: z.string().max(1000).nullable().optional(),
    symptoms: z.array(z.string()).nullable().optional(),
    tags: z.array(z.string()).nullable().optional(),
    occurrenceId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,40}$/, "Invalid occurrenceId")
      .optional(),
    source: z
      .enum([
        "manual",
        "quick_checkin",
        "voice",
        "conversational",
        "ocr",
        "file_import",
        "device_import",
      ])
      .optional(),
    verificationStatus: z.enum(["user_verified", "unverified"]).optional(),
  })
  .superRefine((data, ctx) => {
    const hasSys = data.systolicBP != null;
    const hasDia = data.diastolicBP != null;
    if (hasSys !== hasDia) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasSys ? "diastolicBP" : "systolicBP"],
        message: "Enter both systolic and diastolic blood pressure, or clear both",
      });
    } else if (hasSys && hasDia && data.systolicBP! <= data.diastolicBP!) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["systolicBP"],
        message: "Systolic BP must be greater than diastolic BP",
      });
    }
  });

export const profileSchema = z.object({
  firstName: z.string().max(60),
  lastName: z.string().max(60),
  dateOfBirth: z.string().optional(),
  gender: z.string().optional(),
  heightCm: optionalNumber(50, 260),
  preferredLanguage: z.string().default("en"),
  timezone: z.string().default("Asia/Kolkata"),
});

export const healthProfileSchema = z.object({
  knownConditions: z.string().optional(),
  allergies: z.string().optional(),
  familyHistory: z.string().optional(),
  currentMedications: z.string().optional(),
  bloodGroup: z.string().optional(),
  baselineWeightKg: optionalNumber(20, 400),
  baselineHeightCm: optionalNumber(50, 260),
  dietType: z.string().optional(),
  exercisePreference: z.string().optional(),
  preferredReminderTime: z.string().optional(),
  emergencyNotes: z.string().max(500).optional(),
});

export const GOAL_TARGET_KINDS = [
  "completion",
  "count",
  "duration",
  "quantity",
  "reading",
] as const;
export const GOAL_FREQUENCIES = ["daily", "weekdays", "weekly", "monthly", "once"] as const;
export const GOAL_COMPARATORS = ["at_least", "at_most", "exact"] as const;
export const GOAL_LOG_STATES = ["completed", "skipped", "paused", "missed"] as const;

const GOAL_COMPATIBLE_UNITS: Record<string, Set<string>> = {
  exercise: new Set(["", "min", "minutes", "h", "hours"]),
  water: new Set(["", "glasses", "ml", "l"]),
  sleep: new Set(["", "h", "hours"]),
  weight: new Set(["", "kg", "lbs"]),
  checkin_consistency: new Set(["", "days", "check-ins"]),
};

export function goalMetricUnitCompatible(goalType: string, unit?: string | null): boolean {
  const cleanUnit = (unit ?? "").trim().toLowerCase();
  if (!cleanUnit) return true;
  const allowed = GOAL_COMPATIBLE_UNITS[goalType];
  if (!allowed) return true; // custom trackers define their own units
  return allowed.has(cleanUnit);
}

export const goalSchema = z
  .object({
    title: z.string().trim().min(3, "Give the goal a short title").max(80),
    goalType: z.string().min(1),
    targetKind: z.enum(GOAL_TARGET_KINDS).default("duration"),
    description: z.string().max(300).optional(),
    targetValue: z.coerce.number().positive("Target must be greater than 0").max(100000),
    unit: z.string().trim().max(20).optional(),
    frequency: z.enum(GOAL_FREQUENCIES),
    comparator: z.enum(GOAL_COMPARATORS).default("at_least"),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    startDate: z
      .string()
      .refine((v) => isValidCivilDate(v), "Enter a valid start date (YYYY-MM-DD)"),
    endDate: z
      .string()
      .refine((v) => v === "" || isValidCivilDate(v), "Enter a valid end date (YYYY-MM-DD)")
      .optional(),
    targetDate: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.endDate && data.endDate < data.startDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endDate"],
        message: "End date must be on or after start date",
      });
    }
    if (!goalMetricUnitCompatible(data.goalType, data.unit)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["unit"],
        message: `Unit '${data.unit}' is incompatible with ${data.goalType}`,
      });
    }
  });

export const goalScheduleRevisionSchema = z.object({
  effectiveFrom: z
    .string()
    .refine((v) => isValidCivilDate(v), "Enter a valid effective date (YYYY-MM-DD)"),
  frequency: z.enum(GOAL_FREQUENCIES),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  targetValue: z.coerce.number().positive("Target must be greater than 0").max(100000),
  unit: z.string().trim().max(20).optional(),
  comparator: z.enum(GOAL_COMPARATORS).default("at_least"),
});

export const goalPeriodLogEntrySchema = z.object({
  monthKey: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Invalid monthKey (YYYY-MM)"),
  day: z.string().refine((v) => isValidCivilDate(v), "Invalid day (YYYY-MM-DD)"),
  state: z.enum(GOAL_LOG_STATES),
  value: z.number().finite().nullable().optional(),
  note: z.string().max(200).optional(),
});

export const reportMetaSchema = z.object({
  reportTitle: z.string().min(2, "Add a title").max(100),
  reportType: z.string().min(1),
  reportDate: z.string().min(1, "Select the report date"),
  laboratoryName: z.string().max(100).optional(),
  notes: z.string().max(500).optional(),
});

export const SUPPORT_TYPES = [
  "question",
  "bug",
  "data_correction",
  "account",
  "feedback",
  "feature",
] as const;

export const supportSchema = z.object({
  type: z.enum(SUPPORT_TYPES),
  reason: z.string().min(3, "Tell us briefly why").max(120),
  message: z.string().max(1000).optional(),
  priority: z.enum(["low", "normal", "high"]),
});

/** Comma-separated text field → clean array (never [""]). */
export const toList = (v?: string) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export const TRACKER_VALUE_KINDS = [
  "number",
  "duration",
  "boolean",
  "rating",
  "categorical",
  "text",
] as const;

export const trackerDefinitionInputSchema = z
  .object({
    trackerId: z
      .string()
      .trim()
      .regex(
        /^[a-z][a-z0-9_-]{1,39}$/,
        "Tracker ID must be 2–40 lowercase letters, digits, _ or -",
      ),
    label: z.string().trim().min(1, "Enter a tracker label").max(60),
    description: z.string().trim().max(200).nullable().optional(),
    valueKind: z.enum(TRACKER_VALUE_KINDS),
    unit: z.string().trim().max(24).nullable().optional(),
    scaleMin: z.number().int().min(0).max(99).nullable().optional(),
    scaleMax: z.number().int().min(1).max(100).nullable().optional(),
    categories: z.array(z.string().trim().min(1).max(40)).max(20).nullable().optional(),
    allowMultiplePerDay: z.boolean().optional(),
    isSensitive: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.valueKind === "rating") {
      if (data.scaleMin == null || data.scaleMax == null || data.scaleMin >= data.scaleMax) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["scaleMax"],
          message: "Rating trackers require scaleMin < scaleMax",
        });
      }
    }
    if (data.valueKind === "categorical") {
      const unique = new Set((data.categories ?? []).map((c) => c.trim()).filter(Boolean));
      if (unique.size === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["categories"],
          message: "Categorical trackers require at least one option",
        });
      }
    }
  });

export function validateCustomTrackerValue(
  version: {
    version: number;
    valueKind: (typeof TRACKER_VALUE_KINDS)[number];
    unit?: string | null | undefined;
    scaleMin?: number | null | undefined;
    scaleMax?: number | null | undefined;
    categories?: string[] | null | undefined;
  },
  rawValue: unknown,
):
  | {
      ok: true;
      entry: {
        valueKind: (typeof TRACKER_VALUE_KINDS)[number];
        definitionVersion: number;
        numericValue: number | null;
        booleanValue: boolean | null;
        valueText: string | null;
        unit: string | null;
      };
    }
  | { ok: false; error: string } {
  const unit = version.unit ? String(version.unit).trim() : null;
  switch (version.valueKind) {
    case "number": {
      if (typeof rawValue !== "number" || !Number.isFinite(rawValue)) {
        return { ok: false, error: "Enter a valid number." };
      }
      return {
        ok: true,
        entry: {
          valueKind: "number",
          definitionVersion: version.version,
          numericValue: rawValue,
          booleanValue: null,
          valueText: null,
          unit,
        },
      };
    }
    case "duration": {
      if (
        typeof rawValue !== "number" ||
        !Number.isFinite(rawValue) ||
        rawValue < 0 ||
        rawValue > 1440
      ) {
        return { ok: false, error: "Duration must be between 0 and 1440 minutes." };
      }
      return {
        ok: true,
        entry: {
          valueKind: "duration",
          definitionVersion: version.version,
          numericValue: rawValue,
          booleanValue: null,
          valueText: null,
          unit: unit || "min",
        },
      };
    }
    case "boolean": {
      if (typeof rawValue !== "boolean") {
        return { ok: false, error: "Select Yes or No." };
      }
      return {
        ok: true,
        entry: {
          valueKind: "boolean",
          definitionVersion: version.version,
          numericValue: null,
          booleanValue: rawValue,
          valueText: null,
          unit: null,
        },
      };
    }
    case "rating": {
      const min = version.scaleMin ?? 1;
      const max = version.scaleMax ?? 5;
      if (
        typeof rawValue !== "number" ||
        !Number.isFinite(rawValue) ||
        rawValue < min ||
        rawValue > max
      ) {
        return { ok: false, error: `Rating must be between ${min} and ${max}.` };
      }
      return {
        ok: true,
        entry: {
          valueKind: "rating",
          definitionVersion: version.version,
          numericValue: rawValue,
          booleanValue: null,
          valueText: null,
          unit: null,
        },
      };
    }
    case "categorical": {
      const allowed = new Set((version.categories ?? []).map((c) => c.trim()).filter(Boolean));
      if (typeof rawValue !== "string" || !allowed.has(rawValue.trim())) {
        return { ok: false, error: "Select a valid category option." };
      }
      return {
        ok: true,
        entry: {
          valueKind: "categorical",
          definitionVersion: version.version,
          numericValue: null,
          booleanValue: null,
          valueText: rawValue.trim(),
          unit: null,
        },
      };
    }
    case "text": {
      if (
        typeof rawValue !== "string" ||
        rawValue.trim().length === 0 ||
        rawValue.trim().length > 500
      ) {
        return { ok: false, error: "Enter text (1–500 characters)." };
      }
      return {
        ok: true,
        entry: {
          valueKind: "text",
          definitionVersion: version.version,
          numericValue: null,
          booleanValue: null,
          valueText: rawValue.trim(),
          unit: null,
        },
      };
    }
  }
}
