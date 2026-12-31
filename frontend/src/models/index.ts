import type { Timestamp } from "firebase/firestore";

export type TS = Timestamp | Date | null;

export interface UserRoot {
  uid: string;
  email: string;
  displayName: string;
  role: string;
  accountStatus: string;
  createdAt?: TS | undefined;
  updatedAt?: TS | undefined;
  lastActiveAt?: TS | undefined;
}

export interface Profile {
  firstName: string;
  lastName: string;
  dateOfBirth?: TS | undefined;
  gender?: string | undefined;
  heightCm?: number | null | undefined;
  preferredLanguage: string;
  timezone: string;
  trustedDeviceDefault?: boolean | undefined;
  createdAt?: TS | undefined;
  updatedAt?: TS | undefined;
}

export interface HealthProfile {
  knownConditions: string[];
  allergies: string[];
  familyHistory: string[];
  currentMedications: string[];
  bloodGroup?: string | undefined;
  baselineWeightKg?: number | null | undefined;
  baselineHeightCm?: number | null | undefined;
  healthPreferences: {
    dietType?: string | undefined;
    exercisePreference?: string | undefined;
    preferredReminderTime?: string | undefined;
  };
  emergencyNotes?: string | undefined;
  updatedAt?: TS | undefined;
}

export type CheckinSource =
  "manual" | "quick_checkin" | "voice" | "conversational" | "ocr" | "file_import" | "device_import";

export type CheckinVerificationStatus = "user_verified" | "unverified";

export interface HealthObservation {
  id?: string | undefined;
  category: string;
  label: string;
  valueText?: string | undefined;
  numericValue?: number | null | undefined;
  unit?: string | undefined;
  temporalContext?: string | undefined;
  severity?: string | undefined;
  confidence: "high" | "medium" | "low";
  sourceText: string;
  userConfirmed?: boolean | undefined;
}

export type TrackerValueKind =
  "number" | "duration" | "boolean" | "rating" | "categorical" | "text";

export interface TrackerDefinition {
  id?: string | undefined;
  trackerId: string;
  label: string;
  description?: string | null | undefined;
  currentVersion: number;
  isStandard?: boolean | undefined;
  isSensitive?: boolean | undefined;
  visible: boolean;
  archived: boolean;
  schemaVersion?: number | undefined;
  dataGeneration?: number | undefined;
  createdAt?: TS | undefined;
  updatedAt?: TS | undefined;
}

export interface TrackerVersion {
  id?: string | undefined;
  version: number;
  valueKind: TrackerValueKind;
  unit?: string | null | undefined;
  scaleMin?: number | null | undefined;
  scaleMax?: number | null | undefined;
  categories?: string[] | null | undefined;
  allowMultiplePerDay?: boolean | undefined;
  schemaVersion?: number | undefined;
  dataGeneration?: number | undefined;
  createdAt?: TS | undefined;
}

export interface TrackerDefinitionWithVersion {
  definition: TrackerDefinition;
  activeVersion: TrackerVersion;
}

export interface CustomTrackerValueEntry {
  valueKind: TrackerValueKind;
  definitionVersion: number;
  numericValue?: number | null | undefined;
  booleanValue?: boolean | null | undefined;
  valueText?: string | null | undefined;
  unit?: string | null | undefined;
  updatedAt?: string | undefined;
}

export interface FieldProvenanceEntry {
  source: string;
  verificationStatus: string;
  updatedAt: string;
}

export interface DailyCheckin {
  id?: string | undefined;
  date: TS;
  dateCivil?: string | undefined;
  recordedTimezone?: string | undefined;
  occurrenceId?: string | undefined;
  fieldProvenance?: Record<string, FieldProvenanceEntry> | undefined;
  customValues?: Record<string, CustomTrackerValueEntry | null> | undefined;
  sleepHours?: number | null | undefined;
  waterGlasses?: number | null | undefined;
  exerciseMinutes?: number | null | undefined;
  exerciseType?: string | null | undefined;
  foodQuality?: string | null | undefined;
  weightKg?: number | null | undefined;
  symptoms?: string[] | null | undefined;
  wellbeing?: string | null | undefined;
  systolicBP?: number | null | undefined;
  diastolicBP?: number | null | undefined;
  bloodGlucose?: number | null | undefined;
  bloodGlucoseUnit?: string | null | undefined;
  glucoseContext?: "fasting" | "nonfasting" | "unknown" | null | undefined;
  interpretationSource?: { provider: string; model: string; version: number } | null | undefined;
  notes?: string | null | undefined;
  observations?: HealthObservation[] | undefined;
  tags?: string[] | null | undefined;
  source?: CheckinSource | undefined;
  verificationStatus?: CheckinVerificationStatus | undefined;
  createdAt?: TS | undefined;
  updatedAt?: TS | undefined;
}

export type OcrStatus = "pending" | "processing" | "completed" | "failed";
export type VerificationStatus = "pending" | "verified" | "rejected";

export interface MedicalReport {
  id?: string | undefined;
  reportTitle: string;
  reportType: string;
  documentType: string;
  reportDate: TS;
  laboratoryName?: string | undefined;
  uploadedAt?: TS | undefined;
  ocrStatus: OcrStatus;
  verificationStatus: VerificationStatus;
  verifiedAt?: TS | undefined;
  localFileId: string;
  possibleOmissionsAtExtraction?: number | undefined;
  extractionSource?: { provider: string; model: string; version: number } | undefined;
  pageCount?: number | null | undefined;
  notes?: string | undefined;
}

export interface GroundingStatusRecord {
  testName?: string | undefined;
  resultValue?: string | undefined;
  unit?: string | undefined;
  referenceRange?: string | undefined;
  flag?: string | undefined;
  sourcePageValid?: string | undefined;
  overall?: string | undefined;
}

export interface MedicalResult {
  id?: string | undefined;
  testName: string;
  resultValue: string;
  numericValue?: number | null | undefined;
  unit?: string | undefined;
  referenceLow?: number | null | undefined;
  referenceHigh?: number | null | undefined;
  referenceText?: string | undefined;
  flag?: string | undefined;
  ocrConfidence?: number | null | undefined;
  aiConfidence?: "high" | "medium" | "low" | undefined;
  isAmbiguous?: boolean | undefined;
  ambiguityReason?: string | undefined;
  ambiguousFields?: string[] | undefined;
  groundingStatus?: GroundingStatusRecord | Record<string, string> | undefined;
  section?: string | undefined;
  userVerified: boolean;
  userEdited?: boolean | undefined;
  verifiedAt?: TS | undefined;
  sourcePage?: number | null | undefined;
  createdAt?: TS | undefined;
}

export interface HealthRecord {
  id?: string | undefined;
  metric: string;
  numericValue?: number | null | undefined;
  valueText?: string | undefined;
  unit?: string | undefined;
  referenceLow?: number | null | undefined;
  referenceHigh?: number | null | undefined;
  referenceText?: string | undefined;
  flag?: string | undefined;
  sourceType: "daily_checkin" | "medical_report" | "verified_manual_entry";
  sourceId: string;
  sourceName?: string | undefined;
  sourcePage?: number | null | undefined;
  userVerified?: boolean | undefined;
  recordedAt: TS;
  createdAt?: TS | undefined;
}

export interface RiskAssessment {
  id?: string | undefined;
  assessmentType: string;
  riskCategory: string;
  riskLevel: "low" | "moderate" | "high";
  score: number;
  factors: string[];
  sourceRecordIds: string[];
  algorithmVersion: string;
  generatedBy: string;
  createdAt?: TS | undefined;
}

export type GoalTargetKind = "completion" | "count" | "duration" | "quantity" | "reading";
export type GoalFrequency = "daily" | "weekdays" | "weekly" | "monthly" | "once";
export type GoalComparator = "at_least" | "at_most" | "exact";
export type GoalStatus = "active" | "paused" | "completed" | "archived";

export interface GoalScheduleVersion {
  id?: string | undefined;
  version: number;
  effectiveFrom: string;
  frequency: GoalFrequency;
  weekdays?: number[] | null | undefined;
  targetValue?: number | null | undefined;
  unit?: string | null | undefined;
  comparator?: GoalComparator | undefined;
  schemaVersion?: number | undefined;
  dataGeneration?: number | undefined;
  createdAt?: TS | undefined;
}

export interface GoalPeriodLogEntry {
  state: "completed" | "skipped" | "paused" | "missed";
  value?: number | null | undefined;
  note?: string | undefined;
  updatedAt: string;
}

export interface GoalPeriodLog {
  id?: string | undefined;
  monthKey: string;
  entries: Record<string, GoalPeriodLogEntry>;
  schemaVersion?: number | undefined;
  dataGeneration?: number | undefined;
  updatedAt?: TS | undefined;
}

export interface Goal {
  id?: string | undefined;
  goalType: string;
  title: string;
  description?: string | undefined;
  targetKind?: GoalTargetKind | undefined;
  currentVersion?: number | undefined;
  targetValue?: number | null | undefined;
  unit?: string | undefined;
  frequency: string;
  comparator?: GoalComparator | undefined;
  weekdays?: number[] | null | undefined;
  startDate: TS | string;
  endDate?: string | null | undefined;
  targetDate?: TS | undefined;
  status: GoalStatus | "cancelled";
  progressValue: number;
  lastEvaluatedAt?: TS | string | undefined;
  schemaVersion?: number | undefined;
  dataGeneration?: number | undefined;
  createdAt?: TS | undefined;
  updatedAt?: TS | undefined;
}

export interface AppNotification {
  id?: string | undefined;
  type: string;
  category: string;
  title: string;
  message: string;
  priority: "low" | "medium" | "high";
  status: "pending" | "scheduled" | "delivered" | "read" | "dismissed" | "cancelled";
  scheduledAt?: TS | undefined;
  deliveredAt?: TS | undefined;
  relatedRecordId?: string | undefined;
  createdAt?: TS | undefined;
}

export interface AgentSession {
  id?: string | undefined;
  title: string;
  isTemporary?: boolean | undefined;
  messageCount?: number | undefined;
  expiresAt?: TS | undefined;
  userIntent?: string | undefined;
  status?: "active" | "completed" | "failed" | "cancelled" | undefined;
  contextSummary?: string | undefined;
  startedAt?: TS | undefined;
  lastActivityAt?: TS | undefined;
  createdAt?: TS | undefined;
}

export interface AgentMessage {
  id?: string | undefined;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp?: TS | undefined;
  toolName?: string | undefined;
  toolStatus?: string | undefined;
  relatedRecordIds?: string[] | undefined;
}

export interface SpecialistGuidance {
  id?: string | undefined;
  reason: string;
  suggestedSpecialty: string;
  urgency: string;
  basis: string;
  relatedAssessmentId?: string | undefined;
  userAcknowledged: boolean;
  createdAt?: TS | undefined;
}

export interface SupportRequest {
  id?: string | undefined;
  type: string;
  reason: string;
  message: string;
  status: "open" | "in_progress" | "resolved" | "cancelled";
  priority: "low" | "normal" | "high";
  createdAt?: TS | undefined;
  updatedAt?: TS | undefined;
}
