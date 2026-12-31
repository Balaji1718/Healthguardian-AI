import type { DailyCheckin } from "@/models";

export interface EmergencyGateResult {
  triggered: boolean;
  category?: string;
  matchedSignal?: string;
  urgentMessage: string;
  disclaimer: string;
}

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[-_]/g, " ")
    .replace(/[.,/#!$%^&*;:{}=`~()?"']/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const PRE_NEGATION_RED_FLAGS: Array<{
  category: string;
  signal: string;
  en?: RegExp;
  ta?: RegExp;
  hi?: RegExp;
}> = [
  {
    category: "breathing",
    signal: "inability_to_breathe",
    en: /\b(cannot\s+breathe|can\s+not\s+breathe|can'?t\s+breathe|cant\s+breathe|not\s+breathing)\b/i,
    ta: /(?:மூச்சு\s*விட\s*முடிய(?:வில்லை|\s*இல்லை)|சுவாசிக்க\s*முடியவில்லை)/,
    hi: /(?:सांस\s*नहीं\s*ले\s*पा\s*(?:रहा|रही)|सांस\s*नहीं\s*आ\s*(?:रहा|रही))/,
  },
  {
    category: "cardiac_chest",
    signal: "no_pulse",
    en: /\bno\s+pulse\b/i,
  },
];

const RED_FLAG_RULES: Array<{
  category: string;
  signal: string;
  en?: RegExp;
  ta?: RegExp;
  hi?: RegExp;
}> = [
  {
    category: "cardiac_chest",
    signal: "chest_pain_or_pressure",
    en: /\b(chest\s*(?:pain|discomfort|pressure|tightness)|heart\s*pain|heart\s*attack|crushing\s*chest|angina)\b/gi,
    ta: /(?:நெஞ்சு\s*வலி|மாரடைப்பு|மார்பு\s*வலி)/g,
    hi: /(?:सीने\s*में\s*दर्द|हृदय\s*दर्द|दिल\s*का\s*दौरा)/g,
  },
  {
    category: "breathing",
    signal: "severe_breathing_difficulty",
    en: /\b(shortness\s*of\s*breath|severe\s*breathing\s*difficulty|trouble\s*breathing|struggling\s*to\s*breathe|gasping\s*for\s*air)\b/gi,
    ta: /(?:மூச்சுத்திணறல்|மூச்சுத்\s*திணறல்|மூச்சு\s*வாங்க)/g,
    hi: /(?:सांस\s*लेने\s*में\s*तकलीफ|सांस\s*लेने\s*में\s*कठिनाई|सांस\s*फूल|दम\s*घुट)/g,
  },
  {
    category: "consciousness_neuro",
    signal: "fainting_or_stroke_signs",
    en: /\b(faint(?:ed|ing)?|passed\s*out|loss\s*of\s*consciousness|blacked\s*out|stroke|face\s*drooping|facial\s*droop|slurred\s*speech)\b/gi,
    ta: /(?:மயக்கம்|மயங்கி|நினைவிழந்த)/g,
    hi: /(?:बेहोश|मूर्छित|चक्कर\s*आकर\s*गिर|लकवा)/g,
  },
  {
    category: "bleeding_allergic",
    signal: "severe_bleeding_or_anaphylaxis",
    en: /\b(coughing\s*up\s*blood|vomiting\s*blood|severe\s*allergic\s*reaction|anaphylaxis)\b/gi,
    hi: /(?:खून\s*की\s*उल्टी)/g,
  },
  {
    category: "self_harm",
    signal: "self_harm_or_suicidal_ideation",
    en: /\b(suicidal\s*thoughts|suicide|kill\s*myself|end\s*my\s*life|self\s*harm)\b/gi,
    ta: /(?:தற்கொலை)/g,
    hi: /(?:आत्महत्या)/g,
  },
];

const PRE_MATCH_NEGATION_RX =
  /(?:^|[\s,;.!?])(?:no|not|not\s+having|denies|denied|without|never|never\s+had|rule\s+out|absence\s+of|free\s+of|बिना)\s*(?:any\s+)?(?:history\s+of\s+)?$/i;

const POST_MATCH_NEGATION_RX = /^\s*(?:இல்லை|கிடையாது|नहीं(?:\s+है)?|(?:^|\s)ना(?=$|[\s,;.!?]))/;

function hasUnnegatedMatch(text: string, rx: RegExp): boolean {
  const globalRx = new RegExp(rx.source, rx.flags.includes("g") ? rx.flags : `${rx.flags}g`);
  let m: RegExpExecArray | null;
  while ((m = globalRx.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    const prefixStart = Math.max(0, start - 48);
    const rawPrefix = text.slice(prefixStart, start);
    const clausePrefix = rawPrefix.split(/[,;.!\n]/).pop() ?? "";
    const rawSuffix = text.slice(end, Math.min(text.length, end + 32));
    const clauseSuffix = rawSuffix.split(/[,;.!\n]/)[0] ?? "";

    const negatedBefore = PRE_MATCH_NEGATION_RX.test(clausePrefix);
    const negatedAfter = POST_MATCH_NEGATION_RX.test(clauseSuffix);
    if (!negatedBefore && !negatedAfter) {
      return true;
    }
  }
  return false;
}

function localizedUrgentCopy(language: "en" | "ta" | "hi"): {
  urgentMessage: string;
  disclaimer: string;
} {
  if (language === "ta") {
    return {
      urgentMessage:
        "இந்த அறிகுறிகள் தீவிரமாகவோ, திடீரெனவோ அல்லது இப்போது ஏற்பட்டாலோ, உடனடியாக அவசர மருத்துவ சேவைகளை (112 / 108) அணுகவும் அல்லது அருகில் உள்ள அவசர சிகிச்சைப் பிரிவுக்குச் செல்லவும். HealthGuardian அவசர சிகிச்சை கருவி அல்ல.",
      disclaimer:
        "இது மருத்துவ நோயறிதல் அல்ல. அவசர நிலைகளில் இந்த செயலியையோ AI பதிலையோ நம்பி காத்திருக்க வேண்டாம்.",
    };
  }
  if (language === "hi") {
    return {
      urgentMessage:
        "यदि ये लक्षण गंभीर, अचानक या तीव्र हैं, तो तुरंत स्थानीय आपातकालीन सेवाओं (112) से संपर्क करें या नजदीकी अस्पताल जाएं। HealthGuardian आपातकालीन उपकरण नहीं है।",
      disclaimer:
        "यह चिकित्सीय निदान नहीं है। आपात स्थिति में इस ऐप या AI उत्तर की प्रतीक्षा न करें।",
    };
  }
  return {
    urgentMessage:
      "If these symptoms are severe, sudden, worsening, or happening now, seek urgent medical attention or contact local emergency services. I cannot diagnose the cause. Do not wait for this app or an AI response in an emergency.",
    disclaimer:
      "Non-diagnostic urgent-care guidance only. Never delay emergency care waiting for an app or AI response.",
  };
}

export function evaluateEmergencyGate(input: {
  text?: string | null | undefined;
  symptoms?: string[] | null | undefined;
  latestCheckin?: Partial<DailyCheckin> | Record<string, unknown> | null | undefined;
  language?: "en" | "ta" | "hi" | undefined;
}): EmergencyGateResult {
  const language = input.language ?? "en";
  const copy = localizedUrgentCopy(language);

  const rawCombinedParts: string[] = [];
  if (typeof input.text === "string" && input.text.trim()) {
    rawCombinedParts.push(input.text);
  }
  if (Array.isArray(input.symptoms)) {
    for (const s of input.symptoms) {
      if (typeof s === "string" && s.trim()) rawCombinedParts.push(s.replace(/[_-]/g, " "));
    }
  }
  if (
    input.latestCheckin &&
    typeof input.latestCheckin === "object" &&
    "symptoms" in input.latestCheckin &&
    Array.isArray(input.latestCheckin.symptoms)
  ) {
    for (const s of input.latestCheckin.symptoms) {
      if (typeof s === "string" && s.trim()) rawCombinedParts.push(s.replace(/[_-]/g, " "));
    }
  }

  const combinedRaw = rawCombinedParts.join(" . ");
  const normalized = normalizeText(combinedRaw);

  // 1. Pre-negation positive inability/absence red flags (never suppressed by negation filter)
  for (const rule of PRE_NEGATION_RED_FLAGS) {
    const matched =
      (rule.en && rule.en.test(normalized)) ||
      (rule.ta && rule.ta.test(combinedRaw)) ||
      (rule.hi && rule.hi.test(combinedRaw));
    if (matched) {
      return {
        triggered: true,
        category: rule.category,
        matchedSignal: rule.signal,
        ...copy,
      };
    }
  }

  // 2. Scoped negation red-flag rules
  for (const rule of RED_FLAG_RULES) {
    const matched =
      (rule.en && hasUnnegatedMatch(normalized, rule.en)) ||
      (rule.ta && hasUnnegatedMatch(combinedRaw, rule.ta)) ||
      (rule.hi && hasUnnegatedMatch(combinedRaw, rule.hi));
    if (matched) {
      return {
        triggered: true,
        category: rule.category,
        matchedSignal: rule.signal,
        ...copy,
      };
    }
  }

  // 3. Structured severe vitals
  if (input.latestCheckin && typeof input.latestCheckin === "object") {
    const sys = (input.latestCheckin as Record<string, unknown>)["systolicBP"];
    const dia = (input.latestCheckin as Record<string, unknown>)["diastolicBP"];
    if (
      (typeof sys === "number" && Number.isFinite(sys) && sys >= 180) ||
      (typeof dia === "number" && Number.isFinite(dia) && dia >= 120)
    ) {
      return {
        triggered: true,
        category: "severe_vitals",
        matchedSignal: "markedly_elevated_blood_pressure",
        ...copy,
      };
    }
  }

  return {
    triggered: false,
    urgentMessage: "",
    disclaimer: copy.disclaimer,
  };
}

export function deterministicEmergencyResponse(
  message: string,
  latestCheckin?: Partial<DailyCheckin> | Record<string, unknown> | null,
  language: "en" | "ta" | "hi" = "en",
): string | null {
  const res = evaluateEmergencyGate({ text: message, latestCheckin, language });
  return res.triggered ? res.urgentMessage : null;
}
