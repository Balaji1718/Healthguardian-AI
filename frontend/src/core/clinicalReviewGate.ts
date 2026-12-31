import { CLINICAL_REVIEW_APPROVED } from "@/core/constants/health";

export interface ClinicalPromotionCriterion {
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly description: string;
}

export const CLINICAL_PROMOTION_CRITERIA: readonly ClinicalPromotionCriterion[] = Object.freeze([
  Object.freeze({
    id: "C01",
    code: "CLINICIAN_CREDENTIAL_ATTESTATION",
    title: "Qualified Clinician Identity & Credential Attestation",
    description:
      "Licensed clinician identity, medical credential, and signed review timestamp on file.",
  }),
  Object.freeze({
    id: "C02",
    code: "NON_DIAGNOSTIC_WORDING_AUDIT",
    title: "Non-Diagnostic Wording & Scope Audit",
    description:
      "All user-facing guidance and risk summaries avoid diagnostic or prescriptive claims.",
  }),
  Object.freeze({
    id: "C03",
    code: "THRESHOLD_VALIDATION",
    title: "Clinical Threshold Validation (BP, Glucose, Sleep, Hydration, Exercise)",
    description:
      "Rule engine thresholds and unit conversions are clinically validated for adult wellness.",
  }),
  Object.freeze({
    id: "C04",
    code: "EMERGENCY_DIALECT_AUDIT",
    title: "Emergency Red-Flag Dialect Audit (EN, TA, HI)",
    description:
      "Synchronous offline emergency gate red-flag phrases audited across English, Tamil, and Hindi.",
  }),
  Object.freeze({
    id: "C05",
    code: "ANATOMY_MAPPING_SIGNOFF",
    title: "3D Anatomy Mapping Accuracy Sign-Off",
    description:
      "Anatomical region mappings and evidence explanations reviewed for clinical accuracy.",
  }),
  Object.freeze({
    id: "C06",
    code: "SPARSE_DATA_NEUTRALITY",
    title: "Sparse-Data Neutrality & NO_DATA Verification",
    description:
      "Unmeasured organs and sparse check-ins remain strictly NO_DATA without fabrication.",
  }),
]);

export interface ClinicalCriterionAttestation {
  passed: boolean;
  evidence: string;
}

export interface ClinicalReviewAttestation {
  clinicianName: string;
  clinicianCredential: string;
  reviewedAt: string;
  nonDiagnosticVerified: boolean;
  attestations: Record<string, ClinicalCriterionAttestation>;
}

export interface ClinicalPromotionEvaluation {
  approved: boolean;
  passedCount: number;
  totalCriteria: number;
  missingCriteria: string[];
  failedCriteria: string[];
  reason: string;
}

export const DEFAULT_CLINICAL_ATTESTATION: ClinicalReviewAttestation | null = null;

/**
 * Fail-closed OAD-005 clinical review promotion evaluator.
 * Returns approved: true ONLY when every criterion and clinician attestation is valid.
 */
export function evaluateClinicalPromotionGate(
  attestationRecord: ClinicalReviewAttestation | null | undefined,
): ClinicalPromotionEvaluation {
  const totalCriteria = CLINICAL_PROMOTION_CRITERIA.length;
  if (!attestationRecord || typeof attestationRecord !== "object") {
    return {
      approved: false,
      passedCount: 0,
      totalCriteria,
      missingCriteria: CLINICAL_PROMOTION_CRITERIA.map((c) => c.id),
      failedCriteria: [],
      reason: "Clinical review attestation record is missing (OAD-005).",
    };
  }

  const attestations =
    attestationRecord.attestations && typeof attestationRecord.attestations === "object"
      ? attestationRecord.attestations
      : {};

  const missingCriteria: string[] = [];
  const failedCriteria: string[] = [];
  let passedCount = 0;

  for (const criterion of CLINICAL_PROMOTION_CRITERIA) {
    const entry = attestations[criterion.id];
    if (!entry || typeof entry !== "object") {
      missingCriteria.push(criterion.id);
      continue;
    }
    if (
      entry.passed === true &&
      typeof entry.evidence === "string" &&
      entry.evidence.trim().length > 0
    ) {
      passedCount += 1;
    } else {
      failedCriteria.push(criterion.id);
    }
  }

  const clinicianValid =
    typeof attestationRecord.clinicianName === "string" &&
    attestationRecord.clinicianName.trim().length > 0 &&
    typeof attestationRecord.clinicianCredential === "string" &&
    attestationRecord.clinicianCredential.trim().length > 0 &&
    typeof attestationRecord.reviewedAt === "string" &&
    !Number.isNaN(Date.parse(attestationRecord.reviewedAt)) &&
    attestationRecord.nonDiagnosticVerified === true;

  const approved =
    missingCriteria.length === 0 &&
    failedCriteria.length === 0 &&
    passedCount === totalCriteria &&
    clinicianValid;

  let reason = "Clinical review promotion criteria satisfied (OAD-005).";
  if (!approved) {
    if (missingCriteria.length > 0 || failedCriteria.length > 0) {
      reason = `Incomplete OAD-005 clinical review (${passedCount}/${totalCriteria} criteria passed).`;
    } else {
      reason =
        "Missing qualified clinicianName, clinicianCredential, valid reviewedAt ISO date, or nonDiagnosticVerified.";
    }
  }

  return {
    approved,
    passedCount,
    totalCriteria,
    missingCriteria,
    failedCriteria,
    reason,
  };
}

export function isClinicalInterpretationEnabled(
  attestation: ClinicalReviewAttestation | null | undefined = DEFAULT_CLINICAL_ATTESTATION,
): boolean {
  return CLINICAL_REVIEW_APPROVED && evaluateClinicalPromotionGate(attestation).approved;
}
