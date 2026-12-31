const HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const VALID_NOTIFICATION_CATEGORIES = new Set([
  "checkin",
  "goal",
  "report",
  "wellness",
  "general",
]);

export const GENERIC_PUSH_TEMPLATES = {
  en: {
    checkin: {
      title: "HealthGuardian Reminder",
      body: "You have a daily wellness check-in reminder waiting in HealthGuardian.",
    },
    goal: {
      title: "HealthGuardian Reminder",
      body: "You have a routine goal update waiting in HealthGuardian.",
    },
    report: {
      title: "HealthGuardian Update",
      body: "Open HealthGuardian to review your latest report status.",
    },
    wellness: {
      title: "HealthGuardian Reminder",
      body: "Open HealthGuardian to view your wellness reminder.",
    },
    general: {
      title: "HealthGuardian Notification",
      body: "You have a new update waiting in HealthGuardian.",
    },
  },
  ta: {
    checkin: {
      title: "HealthGuardian நினைவூட்டல்",
      body: "HealthGuardian-இல் உங்கள் தினசரி நல்வாழ்வு பதிவு நினைவூட்டல் உள்ளது.",
    },
    goal: {
      title: "HealthGuardian நினைவூட்டல்",
      body: "HealthGuardian-இல் உங்கள் வழக்கமான இலக்கு புதுப்பிப்பு உள்ளது.",
    },
    report: {
      title: "HealthGuardian புதுப்பிப்பு",
      body: "உங்கள் சமீபத்திய அறிக்கை நிலையைப் பார்க்க HealthGuardian-ஐத் திறக்கவும்.",
    },
    wellness: {
      title: "HealthGuardian நினைவூட்டல்",
      body: "உங்கள் நல்வாழ்வு நினைவூட்டலைக் காண HealthGuardian-ஐத் திறக்கவும்.",
    },
    general: {
      title: "HealthGuardian அறிவிப்பு",
      body: "HealthGuardian-இல் உங்களுக்குப் புதிய புதுப்பிப்பு உள்ளது.",
    },
  },
  hi: {
    checkin: {
      title: "HealthGuardian अनुस्मारक",
      body: "HealthGuardian में आपका दैनिक कल्याण चेक-इन अनुस्मारक प्रतीक्षा कर रहा है।",
    },
    goal: {
      title: "HealthGuardian अनुस्मारक",
      body: "HealthGuardian में आपका नियमित लक्ष्य अपडेट प्रतीक्षा कर रहा है।",
    },
    report: {
      title: "HealthGuardian अपडेट",
      body: "अपनी नवीनतम रिपोर्ट स्थिति देखने के लिए HealthGuardian खोलें।",
    },
    wellness: {
      title: "HealthGuardian अनुस्मारक",
      body: "अपना कल्याण अनुस्मारक देखने के लिए HealthGuardian खोलें।",
    },
    general: {
      title: "HealthGuardian सूचना",
      body: "HealthGuardian में आपके लिए एक नया अपडेट उपलब्ध है।",
    },
  },
};

export function isValidHhMm(value) {
  return typeof value === "string" && HH_MM_RE.test(value);
}

export function isValidTimezone(tz) {
  if (typeof tz !== "string" || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function hhMmToMinutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function getLocalMinutesInTimezone(nowMs, timezone = "UTC") {
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: safeTz,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(nowMs));
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

export function getLocalDateKey(nowMs, timezone = "UTC") {
  const safeTz = isValidTimezone(timezone) ? timezone : "UTC";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(nowMs));
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export function isWithinQuietHours(nowMs, controls) {
  if (!controls || !controls.quietHoursEnabled) return false;
  if (!isValidHhMm(controls.quietStart) || !isValidHhMm(controls.quietEnd)) return false;
  const start = hhMmToMinutes(controls.quietStart);
  const end = hhMmToMinutes(controls.quietEnd);
  if (start === end) return false;
  const cur = getLocalMinutesInTimezone(nowMs, controls.timezone || "UTC");
  if (start < end) {
    return cur >= start && cur < end;
  }
  return cur >= start || cur < end;
}

export function nextAllowedSendMs(nowMs, controls) {
  if (!isWithinQuietHours(nowMs, controls)) return nowMs;
  const baseMinuteMs = Math.floor(nowMs / 60_000) * 60_000;
  for (let offsetMin = 1; offsetMin <= 24 * 60 + 60; offsetMin += 1) {
    const candidateMs = baseMinuteMs + offsetMin * 60_000;
    if (!isWithinQuietHours(candidateMs, controls)) {
      return candidateMs;
    }
  }
  return nowMs + 60_000;
}

export function buildGenericPushPayload(category = "general", language = "en") {
  const safeLang = language === "ta" || language === "hi" ? language : "en";
  const safeCat = VALID_NOTIFICATION_CATEGORIES.has(category) ? category : "general";
  const template = GENERIC_PUSH_TEMPLATES[safeLang][safeCat];
  return {
    title: template.title,
    body: template.body,
    category: safeCat,
    language: safeLang,
  };
}

const PHI_UNIT_OR_VALUE_RE =
  /\b\d+(\.\d+)?\s*(mg\/dL|mmol\/L|mmHg|bpm|kg|lbs|%|°[CF]|hours?|hrs?)\b/i;
const PHI_BP_RE = /\b\d{2,3}\s*\/\s*\d{2,3}\b/;
const PHI_CLINICAL_TERMS_RE =
  /\b(glucose|a1c|hba1c|cholesterol|creatinine|hemoglobin|systolic|diastolic|chest\s+pain|fainting|diabetes|hypertension|medication|insulin|prescription|diagnosis|symptom|headache|fatigue|dizziness)\b/i;

export function assertNoPhiInPushPayload(payload) {
  const title = typeof payload?.title === "string" ? payload.title : "";
  const body = typeof payload?.body === "string" ? payload.body : "";
  const combined = `${title}\n${body}`;
  if (!title.trim() || !body.trim()) {
    throw new Error("INVALID_PUSH_PAYLOAD: title and body are required.");
  }
  if (
    PHI_UNIT_OR_VALUE_RE.test(combined) ||
    PHI_BP_RE.test(combined) ||
    PHI_CLINICAL_TERMS_RE.test(combined)
  ) {
    throw new Error(
      "PHI_DETECTED_IN_PUSH_PAYLOAD: Lockscreen push payloads must remain strictly generic.",
    );
  }
  return true;
}
