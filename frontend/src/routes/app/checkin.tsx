import { trackCheckin, refreshReadings } from "@/features/checkin/pending";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, FileText, Mic, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/AppShell";
import { Disclaimer, OfflineNotice } from "@/components/common/States";
import { Button } from "@/components/ui/button";
import {
  checkinSchema,
  isFutureCivilDate,
  isValidCivilDate,
  todayCivilInTimezone,
  validateCustomTrackerValue,
} from "@/core/validation/schemas";
import { useTrackerDefinitions } from "@/features/health/queries";
import { checkinIdForDate, getCheckin, submitCheckin } from "@/services/firebase/repositories";
import { useUid } from "@/features/auth/useAuth";
import { useAppStore } from "@/store/app";
import { CaptureReview } from "@/features/checkin/CaptureReview";
import {
  extractCheckinFromText,
  type CheckinExtractionResult,
} from "@/services/ai/conversational-checkin";
import type { HealthInterpretationResult } from "@/services/ai/interpretation";
import { UnifiedCheckinComposer } from "@/features/checkin/UnifiedCheckinComposer";
import { ConnectedFolderPanel } from "@/features/checkin/ConnectedFolderPanel";
import { runOcr } from "@/services/ocr/ocr";
import { validateFile } from "@/services/localStorage/documents";
import { translate, useTranslation } from "@/locales/i18n";
import { evaluateEmergencyGate } from "@/core/emergency";
import type { CheckinSource, CustomTrackerValueEntry, DailyCheckin } from "@/models";

export const Route = createFileRoute("/app/checkin")({
  validateSearch: (search: Record<string, unknown>): { date?: string } =>
    typeof search["date"] === "string" ? { date: search["date"] } : {},
  component: Checkin,
  head: () => ({
    meta: [
      { title: "Daily Check-in — HealthGuardian AI" },
      {
        name: "description",
        content:
          "Compact unified check-in workspace: natural typing, voice dictation, connected health folder discovery, and clinical verification.",
      },
      { property: "og:title", content: "Daily Health Check-in" },
      {
        property: "og:description",
        content: "Log sleep, hydration, activity and symptoms with verified accuracy.",
      },
    ],
  }),
});

type FormState = Record<string, string>;
const EMPTY: FormState = {
  sleepHours: "",
  waterGlasses: "",
  exerciseMinutes: "",
  exerciseType: "",
  foodQuality: "",
  weightKg: "",
  wellbeing: "",
  systolicBP: "",
  diastolicBP: "",
  bloodGlucose: "",
  bloodGlucoseUnit: "mg/dL",
  notes: "",
};

function Checkin() {
  const uid = useUid();
  const navigate = useNavigate();
  const { date: searchDate } = Route.useSearch();
  const qc = useQueryClient();
  const online = useAppStore((s) => s.online);
  const { t, language } = useTranslation();

  const hasValidSearchDate = Boolean(
    searchDate && isValidCivilDate(searchDate) && !isFutureCivilDate(searchDate),
  );
  // Check-in workspace: "composer" | "review"
  const [mode, setMode] = useState<"composer" | "review">(() =>
    hasValidSearchDate ? "review" : "composer",
  );
  const [activeSource, setActiveSource] = useState<CheckinSource>("conversational");
  const [date, setDate] = useState(() =>
    hasValidSearchDate && searchDate ? searchDate : checkinIdForDate(new Date()),
  );
  const [reviewResetVersion, setReviewResetVersion] = useState(0);
  const [glucoseContext, setGlucoseContext] =
    useState<NonNullable<DailyCheckin["glucoseContext"]>>("unknown");
  const [interpretationSource, setInterpretationSource] =
    useState<DailyCheckin["interpretationSource"]>(null);
  const captureVersion = useRef(0);
  const captureDate = useRef("");
  const [form, setForm] = useState<FormState>(EMPTY);
  const [symptoms, setSymptoms] = useState<string[]>([]);
  const [observations, setObservations] = useState<DailyCheckin["observations"]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [customInputs, setCustomInputs] = useState<Record<string, string | boolean>>({});
  const [customClears, setCustomClears] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  const { data: customTrackers = [] } = useTrackerDefinitions(uid);
  const visibleTrackers = customTrackers.filter(
    (tr) => tr.definition.visible && !tr.definition.archived,
  );

  // Extraction & safety warning state
  const [extracting, setExtracting] = useState(false);
  const [emergencyWarning, setEmergencyWarning] = useState<string | null>(null);
  const [ambiguityWarning, setAmbiguityWarning] = useState<string | null>(null);
  const [sourceDoc, setSourceDoc] = useState<{ name?: string; page?: number } | undefined>();
  const [fieldConfidenceMap, setFieldConfidenceMap] = useState<
    Record<string, "high" | "medium" | "low">
  >({});
  const [ambiguityReasonsList, setAmbiguityReasonsList] = useState<string[]>([]);
  const [rawInputUtterance, setRawInputUtterance] = useState<string>("");
  const [analysisResult, setAnalysisResult] = useState<
    CheckinExtractionResult["analysis"] | undefined
  >();
  const [interpretationResult, setInterpretationResult] = useState<
    HealthInterpretationResult | undefined
  >();

  const resetCaptureStateForDate = (nextDate: string) => {
    captureVersion.current++;
    captureDate.current = "";
    setDate(nextDate);
    setForm(EMPTY);
    setSelectedTags([]);
    setSymptoms([]);
    setObservations([]);
    setGlucoseContext("unknown");
    setSourceDoc(undefined);
    setFieldConfidenceMap({});
    setRawInputUtterance("");
    setAmbiguityWarning(null);
    setAmbiguityReasonsList([]);
    setInterpretationSource(null);
    setInterpretationResult(undefined);
    setAnalysisResult(undefined);
    setCustomInputs({});
    setCustomClears({});
    setReviewResetVersion((v) => v + 1);
  };

  useEffect(() => {
    if (!searchDate) return;
    if (isValidCivilDate(searchDate) && !isFutureCivilDate(searchDate)) {
      if (searchDate !== date) {
        resetCaptureStateForDate(searchDate);
      }
      setMode("review");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchDate]);

  const handleDateChange = (nextDate: string) => {
    if (!isValidCivilDate(nextDate)) {
      toast.error("Enter a valid calendar date (YYYY-MM-DD).");
      return;
    }
    if (isFutureCivilDate(nextDate)) {
      toast.error("Future-dated health observations are not allowed.");
      return;
    }
    resetCaptureStateForDate(nextDate);
  };

  // Pre-fill when an entry already exists for the chosen date
  useEffect(() => {
    if (!uid) return;
    if (captureDate.current === date) return;
    if (!isValidCivilDate(date) || isFutureCivilDate(date)) return;
    const version = captureVersion.current;
    let cancelled = false;
    void (async () => {
      const existing = await getCheckin(uid, checkinIdForDate(new Date(`${date}T00:00:00`)));
      if (cancelled || captureVersion.current !== version || !existing) return;

      setInterpretationSource(existing.interpretationSource ?? null);
      setGlucoseContext(existing.glucoseContext ?? "unknown");
      setForm({
        sleepHours: existing.sleepHours != null ? existing.sleepHours.toString() : "",
        waterGlasses: existing.waterGlasses != null ? existing.waterGlasses.toString() : "",
        exerciseMinutes:
          existing.exerciseMinutes != null ? existing.exerciseMinutes.toString() : "",
        exerciseType: existing.exerciseType ?? "",
        foodQuality: existing.foodQuality ?? "",
        weightKg: existing.weightKg != null ? existing.weightKg.toString() : "",
        wellbeing: existing.wellbeing ?? "",
        systolicBP: existing.systolicBP != null ? existing.systolicBP.toString() : "",
        diastolicBP: existing.diastolicBP != null ? existing.diastolicBP.toString() : "",
        bloodGlucose: existing.bloodGlucose != null ? existing.bloodGlucose.toString() : "",
        bloodGlucoseUnit: existing.bloodGlucoseUnit ?? "",
        notes: existing.notes ?? "",
      });
      setSymptoms(existing.symptoms ?? []);
      setSelectedTags(existing.tags ?? []);
      setObservations(existing.observations ?? []);
      if (existing.customValues && typeof existing.customValues === "object") {
        const loaded: Record<string, string | boolean> = {};
        for (const [tId, entry] of Object.entries(existing.customValues)) {
          if (!entry) continue;
          if (entry.booleanValue != null) loaded[tId] = entry.booleanValue;
          else if (entry.numericValue != null) loaded[tId] = String(entry.numericValue);
          else if (entry.valueText != null) loaded[tId] = entry.valueText;
        }
        setCustomInputs(loaded);
      } else {
        setCustomInputs({});
      }
      setCustomClears({});
      setReviewResetVersion((v) => v + 1);
    })().catch(() => {
      if (!cancelled && captureVersion.current === version)
        toast.error(translate(language, "common.error"));
    });
    return () => {
      cancelled = true;
    };
  }, [uid, date, language]);

  const getParsedData = (): Partial<DailyCheckin> => {
    const parsed = checkinSchema.safeParse({
      ...form,
      tags: selectedTags,
      source: activeSource,
      verificationStatus: "user_verified",
    });

    if (!parsed.success) return {};
    const d = parsed.data;

    return {
      sleepHours: d.sleepHours ?? undefined,
      waterGlasses: d.waterGlasses ?? undefined,
      exerciseMinutes: d.exerciseMinutes ?? undefined,
      exerciseType: form["exerciseType"] || undefined,
      foodQuality: form["foodQuality"] || undefined,
      weightKg: d.weightKg ?? undefined,
      wellbeing: form["wellbeing"] || undefined,
      systolicBP: d.systolicBP ?? undefined,
      diastolicBP: d.diastolicBP ?? undefined,
      bloodGlucose: d.bloodGlucose ?? undefined,
      bloodGlucoseUnit: d.bloodGlucose != null ? form["bloodGlucoseUnit"] : undefined,
      notes: form["notes"] || undefined,
      observations,
      symptoms,
      tags: selectedTags,
      source: activeSource,
      verificationStatus: "user_verified",
    };
  };

  // Conversational / Voice / OCR check-in extraction pipeline
  const executeExtraction = async (
    text: string,
    src: "conversational" | "voice" | "ocr" | "file_import",
    lang = "en",
    docFilename?: string,
    docPage?: number,
  ) => {
    const cleanText = text.trim();
    if (!cleanText) {
      toast.error("Please provide your check-in description first.");
      return;
    }

    // Synchronous pre-network offline emergency gate (GAP-018)
    const gateLang = lang === "ta" || lang === "hi" ? lang : "en";
    const offlineGate = evaluateEmergencyGate({ text: cleanText, language: gateLang });
    if (offlineGate.triggered) {
      setEmergencyWarning(offlineGate.urgentMessage);
      toast.error("Immediate medical attention recommended. Check emergency instructions.");
      return;
    }

    const version = ++captureVersion.current;
    setExtracting(true);
    setRawInputUtterance(cleanText);
    setEmergencyWarning(null);
    setAmbiguityWarning(null);
    setAmbiguityReasonsList([]);
    setAnalysisResult(undefined);
    setInterpretationResult(undefined);
    setSourceDoc(
      docFilename
        ? docPage != null
          ? { name: docFilename, page: docPage }
          : { name: docFilename }
        : undefined,
    );

    try {
      const res = await extractCheckinFromText(
        cleanText,
        lang,
        src === "ocr" || src === "file_import",
      );

      if (version !== captureVersion.current) return;
      if (res.emergency) {
        setEmergencyWarning(res.emergencyMessage || "Urgent medical attention recommended.");
        toast.error("Immediate medical attention recommended. Check emergency instructions.");
        return;
      }

      if (!res.ok || !res.data) {
        toast.error(
          res.error ||
            "I couldn't understand that check-in clearly. Please try speaking or typing with more details.",
        );
        return;
      }

      if (res.interpretation) {
        setInterpretationResult(res.interpretation);
      }

      const extracted = res.data;
      setGlucoseContext("unknown");
      setInterpretationSource(res.interpretationSource ?? null);

      // Populate form state with extracted values (missing remain empty string)
      setForm({
        ...EMPTY,
        sleepHours: extracted.sleepHours != null ? extracted.sleepHours.toString() : "",
        waterGlasses: extracted.waterGlasses != null ? extracted.waterGlasses.toString() : "",
        exerciseMinutes:
          extracted.exerciseMinutes != null ? extracted.exerciseMinutes.toString() : "",
        exerciseType: extracted.exerciseType ?? "",
        foodQuality: extracted.foodQuality ?? "",
        weightKg: extracted.weightKg != null ? extracted.weightKg.toString() : "",
        wellbeing: extracted.wellbeing ?? "",
        systolicBP: extracted.systolicBP != null ? extracted.systolicBP.toString() : "",
        diastolicBP: extracted.diastolicBP != null ? extracted.diastolicBP.toString() : "",
        bloodGlucose: extracted.bloodGlucose != null ? extracted.bloodGlucose.toString() : "",
        bloodGlucoseUnit: extracted.bloodGlucoseUnit ?? "",
        notes: extracted.notes ?? cleanText,
      });
      setObservations(
        (extracted.observations ?? []).map((o) => ({
          ...o,
          valueText: o.valueText || undefined,
          severity: o.severity || undefined,
          unit: o.unit || undefined,
          numericValue: o.numericValue ?? undefined,
          temporalContext: o.temporalContext || undefined,
        })),
      );

      setSelectedTags(Array.isArray(extracted.tags) ? extracted.tags : []);
      setSymptoms(Array.isArray(extracted.symptoms) ? extracted.symptoms : []);
      if (extracted.date) {
        if (isValidCivilDate(extracted.date) && !isFutureCivilDate(extracted.date)) {
          captureDate.current = extracted.date;
          setDate(extracted.date);
        } else {
          toast.warning("Extracted date was invalid or in the future; keeping current date.");
        }
      }

      if (extracted.fieldConfidence) {
        setFieldConfidenceMap(
          extracted.fieldConfidence as Record<string, "high" | "medium" | "low">,
        );
      } else {
        setFieldConfidenceMap({});
      }

      if (extracted.isAmbiguous && extracted.ambiguityReason) {
        setAmbiguityWarning(extracted.ambiguityReason);
        setAmbiguityReasonsList([extracted.ambiguityReason]);
      }

      if (extracted.analysis) {
        setAnalysisResult(extracted.analysis);
      }

      setActiveSource(src);
      setReviewResetVersion((v) => v + 1);
      setMode("review");
      toast.success("Check-in extracted. Please review and confirm your values.");
    } catch {
      toast.error("Extraction error. Please try speaking or typing again.");
    } finally {
      if (version === captureVersion.current) setExtracting(false);
    }
  };

  // Device file upload with on-device OCR
  const handleDeviceFileSelect = async (file: File) => {
    const err = validateFile(file);
    if (err) {
      toast.error(err);
      return;
    }

    setExtracting(true);
    toast.info(`Processing ${file.name} with on-device OCR...`);

    try {
      const outcome = await runOcr(file, file.type);
      const text = outcome.pages
        .map((p) => p.text)
        .join("\n")
        .trim();

      if (!text) {
        toast.warning("No readable text found in this file. Please enter values manually.");
        setMode("composer");
        return;
      }

      await executeExtraction(text, "ocr", "en", file.name, 1);
    } catch (e) {
      console.error("OCR Error:", e);
      toast.error("Could not read file. You can enter values in Detailed Check-in.");
    } finally {
      setExtracting(false);
    }
  };

  // Update a single check-in form field in place without restarting session
  const handleUpdateField = (field: string, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const buildCustomValuesPatch = ():
    | { ok: true; patch: Record<string, CustomTrackerValueEntry | null> }
    | { ok: false; error: string } => {
    const patch: Record<string, CustomTrackerValueEntry | null> = {};
    for (const { definition, activeVersion } of visibleTrackers) {
      const id = definition.trackerId;
      if (customClears[id]) {
        patch[id] = null;
        continue;
      }
      const raw = customInputs[id];
      if (raw === undefined || raw === "") continue;
      const normalizedRaw =
        activeVersion.valueKind === "number" ||
        activeVersion.valueKind === "duration" ||
        activeVersion.valueKind === "rating"
          ? Number(raw)
          : raw;
      const res = validateCustomTrackerValue(activeVersion, normalizedRaw);
      if (!res.ok) {
        return { ok: false, error: `${definition.label}: ${res.error}` };
      }
      patch[id] = res.entry;
    }
    return { ok: true, patch };
  };

  // Confirm and save checkin to Firestore with full cross-screen reactive invalidation
  const handleConfirmSave = async (includedData?: Partial<DailyCheckin>) => {
    if (!uid || busy) return;
    setBusy(true);

    try {
      const customCheck = buildCustomValuesPatch();
      if (!customCheck.ok) {
        toast.error(customCheck.error);
        return;
      }
      const hasCustom = Object.keys(customCheck.patch).length > 0;
      const fallbackData = getParsedData();
      const dataToSave = includedData || fallbackData;
      if ((!dataToSave || Object.keys(dataToSave).length === 0) && !hasCustom) {
        toast.error("No valid check-in data to save. Please review your entries.");
        return;
      }

      const validation = checkinSchema.safeParse({ ...(dataToSave || {}), dateCivil: date });
      if (!validation.success) {
        const issue = validation.error.issues[0];
        toast.error(issue ? issue.path.join(".") + " — " + issue.message : t("common.error"));
        return;
      }
      const normalized = validation.data;

      // Synchronous offline emergency gate on manual check-in & review paths (GAP-018)
      const safeLang = language === "ta" || language === "hi" ? language : "en";
      const manualGate = evaluateEmergencyGate({
        text: normalized.notes,
        symptoms: normalized.symptoms,
        latestCheckin: normalized,
        language: safeLang,
      });
      if (manualGate.triggered) {
        setEmergencyWarning(manualGate.urgentMessage);
        toast.error("Immediate medical attention recommended. Check emergency instructions.");
      }
      await submitCheckin(
        uid,
        new Date(`${date}T00:00:00`),
        {
          ...normalized,
          dateCivil: date,
          ...(hasCustom ? { customValues: customCheck.patch } : {}),
          interpretationSource: interpretationSource ?? null,
          observations: dataToSave?.observations?.map((o) => ({
            ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)),
            category: o.category,
            label: o.label,
            confidence: o.confidence,
            sourceText: o.sourceText,
            userConfirmed: true,
          })),
          ...(normalized.bloodGlucose != null ? { glucoseContext } : {}),
          source: activeSource,
          verificationStatus: "user_verified",
        },
        (day, token) => trackCheckin(uid, day, token),
      );
      if (useAppStore.getState().user?.uid !== uid) return;
      refreshReadings(qc, uid);
      if (!manualGate.triggered) {
        await navigate({ to: "/app/dashboard" });
      }
    } catch (err) {
      console.error("Failed to save check-in:", err);
      toast.error("Could not save your check-in. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      {!online && <OfflineNotice />}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
        <PageHeader
          title={mode === "review" ? t("checkin.reviewTitle") : t("checkin.title")}
          description={mode === "review" ? t("checkin.reviewSubtitle") : t("checkin.subtitle")}
        />

        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>{t("history.tableDate")}</span>
            <input
              type="date"
              aria-label="Check-in date"
              max={todayCivilInTimezone()}
              value={date}
              onChange={(e) => handleDateChange(e.target.value)}
              disabled={extracting || busy}
              className="h-8 rounded-md border bg-background px-2 text-xs text-foreground"
            />
          </label>
          {mode !== "composer" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setMode("composer")}
              className="text-xs h-8 touch-press"
            >
              ← {t("checkin.backToQuick")}
            </Button>
          )}
        </div>
      </div>

      {/* Emergency Safety Banner */}
      {emergencyWarning && (
        <div
          role="alert"
          className="flex items-start gap-3 p-4 rounded-2xl bg-destructive/10 border-2 border-destructive text-destructive animate-pulse"
        >
          <AlertTriangle className="size-5 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h3 className="font-bold text-sm">{t("emergency.warningTitle")}</h3>
            <p className="text-xs leading-relaxed font-medium">{emergencyWarning}</p>
            <p className="text-xs text-muted-foreground pt-1">{t("emergency.disclaimer")}</p>
          </div>
        </div>
      )}

      {/* Ambiguity Warning Banner */}
      {ambiguityWarning && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle className="size-4 shrink-0 mt-0.5 text-amber-500" />
          <div className="space-y-0.5">
            <span className="font-semibold block">{t("review.verifyNotice")}</span>
            <p className="leading-relaxed">{ambiguityWarning}</p>
          </div>
        </div>
      )}

      {/* OAD-004 Deterministic Local Mode Disclosure */}
      {(mode === "composer" || interpretationSource?.provider === "local") && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-2.5 p-3 rounded-xl bg-muted/50 border text-xs text-muted-foreground"
        >
          <Sparkles className="size-4 shrink-0 mt-0.5 text-primary" />
          <div className="space-y-0.5">
            <span className="font-semibold text-foreground block">
              {t("aiQualification.localModeTitle")}
            </span>
            <p className="leading-relaxed">{t("aiQualification.localModeBanner")}</p>
            <p className="leading-relaxed text-[11px]">{t("aiQualification.privacyGuarantee")}</p>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 1. UNIFIED COMPACT COMPOSER WORKSPACE (PRIMARY MODE)                      */}
      {/* ========================================================================= */}
      {mode === "composer" && (
        <div className="space-y-5 pt-2">
          <Button
            type="button"
            variant="outline"
            disabled={extracting || busy}
            onClick={() => {
              const today = checkinIdForDate(new Date());
              if (date === today) {
                // Open a fresh partial entry for today, never reuse an earlier extraction or attribution.
                captureVersion.current++;
                captureDate.current = today;
                setForm(EMPTY);
                setSelectedTags([]);
                setSymptoms([]);
                setObservations([]);
                setGlucoseContext("unknown");
                setSourceDoc(undefined);
                setFieldConfidenceMap({});
                setRawInputUtterance("");
                setAmbiguityWarning(null);
                setAmbiguityReasonsList([]);
                setInterpretationSource(null);
                setInterpretationResult(undefined);
                setAnalysisResult(undefined);
                setCustomInputs({});
                setCustomClears({});
              }
              setReviewResetVersion((v) => v + 1);
              setActiveSource("quick_checkin");
              setMode("review");
            }}
          >
            {t("dashboard.quickCheckin")}
          </Button>
          {/* Main Unified Input Bar */}
          <UnifiedCheckinComposer
            onTextSubmit={(text) => executeExtraction(text, "conversational", language)}
            onEnhanceSubmit={(text) => executeExtraction(text, "conversational", language)}
            onVoiceTranscriptReady={(transcript, lang) => {
              const cleanLang = lang.startsWith("ta") ? "ta" : lang.startsWith("hi") ? "hi" : "en";
              void executeExtraction(transcript, "voice", cleanLang);
            }}
            onFileSelect={handleDeviceFileSelect}
            onFolderConnected={() => {
              window.dispatchEvent(new Event("healthguardian:folder-updated"));
            }}
            extracting={extracting}
          />

          {/* Connected Folder Panel (underneath the composer) */}
          <ConnectedFolderPanel
            onCheckinExtracted={(text, src) => executeExtraction(text, src, language)}
            onNavigateToReports={() => navigate({ to: "/app/reports" })}
          />

          {/* Quick Context & Guide Tips */}
          <div className="grid gap-3 sm:grid-cols-3 pt-4 text-xs text-muted-foreground">
            <div className="p-3 rounded-xl border bg-card/40 space-y-1">
              <span className="font-semibold text-foreground flex items-center gap-1.5">
                <Mic className="size-3.5 text-primary" />{" "}
                {t("checkin.features.multilingualVoiceTitle")}
              </span>
              <p className="text-[11px] leading-relaxed">
                {t("checkin.features.multilingualVoiceDesc")}
              </p>
            </div>

            <div className="p-3 rounded-xl border bg-card/40 space-y-1">
              <span className="font-semibold text-foreground flex items-center gap-1.5">
                <Sparkles className="size-3.5 text-primary" />{" "}
                {t("checkin.features.naturalTypingTitle")}
              </span>
              <p className="text-[11px] leading-relaxed">
                {t("checkin.features.naturalTypingDesc")}
              </p>
            </div>

            <div className="p-3 rounded-xl border bg-card/40 space-y-1">
              <span className="font-semibold text-foreground flex items-center gap-1.5">
                <FileText className="size-3.5 text-primary" />{" "}
                {t("checkin.features.folderOcrTitle")}
              </span>
              <p className="text-[11px] leading-relaxed">{t("checkin.features.folderOcrDesc")}</p>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 2. UNIVERSAL CAPTURE REVIEW GATE (Phase 10A Verification Gate)             */}
      {/* ========================================================================= */}
      {mode === "review" && form["bloodGlucose"] && (
        <label className="flex items-center gap-3">
          Glucose measurement timing
          <select
            value={glucoseContext}
            onChange={(e) => setGlucoseContext(e.target.value as typeof glucoseContext)}
          >
            <option value="unknown">Unknown</option>
            <option value="fasting">Fasting</option>
            <option value="nonfasting">Nonfasting</option>
          </select>
        </label>
      )}
      {mode === "review" && visibleTrackers.length > 0 && (
        <section className="surface rounded-2xl border p-4 space-y-3 max-w-xl mx-auto">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Personal Custom Trackers</h3>
            <span className="text-[11px] text-muted-foreground">Private configurable fields</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {visibleTrackers.map(({ definition, activeVersion }) => {
              const id = definition.trackerId;
              const isCleared = Boolean(customClears[id]);
              const val = customInputs[id];
              return (
                <div key={id} className="rounded-xl border p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">
                      {definition.label}
                      {activeVersion.unit ? ` (${activeVersion.unit})` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCustomClears((prev) => ({ ...prev, [id]: !prev[id] }))}
                      className={`text-[11px] underline ${
                        isCleared ? "text-destructive font-semibold" : "text-muted-foreground"
                      }`}
                    >
                      {isCleared ? "Undo clear" : "Clear"}
                    </button>
                  </div>
                  {!isCleared && activeVersion.valueKind === "boolean" && (
                    <div className="flex gap-2">
                      {[true, false].map((b) => (
                        <Button
                          key={String(b)}
                          type="button"
                          size="sm"
                          variant={val === b ? "default" : "outline"}
                          onClick={() => setCustomInputs((prev) => ({ ...prev, [id]: b }))}
                        >
                          {b ? "Yes" : "No"}
                        </Button>
                      ))}
                    </div>
                  )}
                  {!isCleared && activeVersion.valueKind === "categorical" && (
                    <select
                      aria-label={definition.label}
                      value={typeof val === "string" ? val : ""}
                      onChange={(e) =>
                        setCustomInputs((prev) => ({ ...prev, [id]: e.target.value }))
                      }
                      className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                    >
                      <option value="">Select…</option>
                      {(activeVersion.categories ?? []).map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  )}
                  {!isCleared &&
                    (activeVersion.valueKind === "number" ||
                      activeVersion.valueKind === "duration" ||
                      activeVersion.valueKind === "rating") && (
                      <input
                        type="number"
                        aria-label={definition.label}
                        min={
                          activeVersion.valueKind === "rating" ? (activeVersion.scaleMin ?? 1) : 0
                        }
                        max={
                          activeVersion.valueKind === "rating"
                            ? (activeVersion.scaleMax ?? 5)
                            : undefined
                        }
                        value={typeof val === "string" ? val : ""}
                        onChange={(e) =>
                          setCustomInputs((prev) => ({ ...prev, [id]: e.target.value }))
                        }
                        className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                      />
                    )}
                  {!isCleared && activeVersion.valueKind === "text" && (
                    <input
                      type="text"
                      aria-label={definition.label}
                      maxLength={500}
                      value={typeof val === "string" ? val : ""}
                      onChange={(e) =>
                        setCustomInputs((prev) => ({ ...prev, [id]: e.target.value }))
                      }
                      className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                    />
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
      {mode === "review" && (
        <CaptureReview
          date={date}
          data={getParsedData()}
          source={activeSource}
          fieldConfidence={fieldConfidenceMap}
          isAmbiguous={Boolean(ambiguityWarning || ambiguityReasonsList.length > 0)}
          ambiguityReasons={
            ambiguityReasonsList.length > 0
              ? ambiguityReasonsList
              : ambiguityWarning
                ? [ambiguityWarning]
                : []
          }
          sourceDocument={sourceDoc?.name}
          sourcePage={sourceDoc?.page}
          inputUtterance={rawInputUtterance}
          analysis={analysisResult}
          interpretation={interpretationResult}
          onUpdateField={handleUpdateField}
          onConfirm={handleConfirmSave}
          resetVersion={reviewResetVersion}
          hasCustomChanges={
            Object.values(customClears).some(Boolean) ||
            Object.values(customInputs).some((v) => v !== undefined && v !== "")
          }
          busy={busy}
        />
      )}

      <Disclaimer />
    </div>
  );
}
