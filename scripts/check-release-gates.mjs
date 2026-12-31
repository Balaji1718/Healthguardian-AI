import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getQualificationStatusSummary } from "../backend/provider-qualification.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

export function evaluateReleaseGates(env = process.env) {
  const wp15Src = fs.readFileSync(path.join(repoRoot, "backend/wp15-routes.js"), "utf8");
  const wp04Src = fs.readFileSync(path.join(repoRoot, "backend/wp04-routes.js"), "utf8");
  const healthSrc = fs.readFileSync(
    path.join(repoRoot, "frontend/src/core/constants/health.ts"),
    "utf8",
  );
  const adapterSrc = fs.readFileSync(
    path.join(repoRoot, "frontend/src/features/backup/destinationAdapter.ts"),
    "utf8",
  );

  const oad004Summary = getQualificationStatusSummary();
  const clinicalApproved = /export const CLINICAL_REVIEW_APPROVED\s*=\s*true\b/.test(healthSrc);
  const supportCodeEnabled = /export const SUPPORT_EMAIL_FORWARDING_ENABLED\s*=\s*true\b/.test(
    wp04Src,
  );
  const retentionSecretSet = Boolean(env.BACKUP_RETENTION_SECRET || env.FCM_INTERNAL_SECRET);
  const otpSecretSet = Boolean(env.OTP_HMAC_SECRET && String(env.OTP_HMAC_SECRET).length >= 32);
  const rulesExist =
    fs.existsSync(path.join(repoRoot, "firestore.rules")) &&
    fs.existsSync(path.join(repoRoot, "firestore.indexes.json"));

  const gates = [
    {
      id: "OAD-001",
      name: "Scheduled Backup Retention Cron",
      codeReady: /\/api\/backup\/process-retention/.test(wp15Src),
      readyForProd: retentionSecretSet,
      status: retentionSecretSet ? "ENV_CONFIGURED_PENDING_CRON_VERIFY" : "OPEN",
    },
    {
      id: "OAD-002",
      name: "External Cloud Backup Destination Adapter",
      codeReady: /ExternalCloudStubAdapter/.test(adapterSrc),
      readyForProd: false,
      status: "OPEN",
    },
    {
      id: "OAD-003",
      name: "Support Email Forwarding",
      codeReady: /sendSupportEmailFn/.test(wp04Src),
      readyForProd:
        supportCodeEnabled &&
        env.SUPPORT_EMAIL_FORWARDING_ENABLED === "true" &&
        Boolean(env.SUPPORT_EMAIL_WEBHOOK_URL || env.RESEND_API_KEY),
      status:
        supportCodeEnabled && env.SUPPORT_EMAIL_FORWARDING_ENABLED === "true" ? "CONFIGURED" : "OPEN",
    },
    {
      id: "OAD-004",
      name: "13-Point AI Provider Qualification",
      codeReady: oad004Summary.criteriaCount === 13,
      readyForProd: oad004Summary.qualifiedCount > 0,
      status: oad004Summary.qualifiedCount > 0 ? "QUALIFIED" : "OPEN",
      qualifiedCount: oad004Summary.qualifiedCount,
    },
    {
      id: "OAD-005",
      name: "Clinical Safety Review & Sign-Off",
      codeReady: fs.existsSync(path.join(repoRoot, "frontend/src/core/clinicalReviewGate.ts")),
      readyForProd: clinicalApproved,
      status: clinicalApproved ? "APPROVED" : "OPEN",
    },
    {
      id: "OAD-006",
      name: "WCAG 2.1 AA Assistive-Tech & Legal/Privacy Sign-Off",
      codeReady: true,
      readyForProd: false,
      status: "OPEN",
    },
    {
      id: "WP-03-RULES",
      name: "Firestore Rules & Composite Indexes Deployment",
      codeReady: rulesExist,
      readyForProd: false,
      status: "OPEN_PENDING_PROD_DEPLOY",
    },
    {
      id: "WP-04-OTP-SECRET",
      name: "Persistent OTP_HMAC_SECRET Configuration",
      codeReady: true,
      readyForProd: otpSecretSet,
      status: otpSecretSet ? "CONFIGURED" : "OPEN",
    },
  ];

  const openCount = gates.filter((g) => !g.readyForProd).length;
  return {
    ok: openCount === 0,
    openCount,
    totalGates: gates.length,
    gates,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const strictProd = process.argv.includes("--strict-prod");
  const report = evaluateReleaseGates();
  console.log(JSON.stringify({ mode: strictProd ? "strict-prod" : "report-only", ...report }, null, 2));
  if (strictProd && !report.ok) {
    process.exit(1);
  }
}
