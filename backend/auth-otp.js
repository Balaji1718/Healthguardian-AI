import crypto from "node:crypto";
import { getAdminApp } from "./firebase-admin.js";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { safeLog } from "./safe-logger.js";

export const OTP_TTL_MS = 10 * 60 * 1000;
export const RESET_SESSION_TTL_MS = 10 * 60 * 1000;
export const COOLDOWN_MS = 60 * 1000;
export const ACCOUNT_WINDOW_MS = 60 * 60 * 1000;
export const MAX_ACCOUNT_REQUESTS_PER_HOUR = 5;
export const IP_WINDOW_MS = 15 * 60 * 1000;
export const MAX_IP_REQUESTS_PER_WINDOW = 10;
export const MAX_ATTEMPTS = 5;
export const MIN_OTP_SECRET_LENGTH = 32;

/**
 * Requires a persistent, server-controlled OTP HMAC secret (>= 32 chars).
 * Never generates an ephemeral random fallback secret (WP04-FINAL-002).
 */
export function getOtpServerSecret(deps = {}) {
  const secret = deps.otpSecret !== undefined ? deps.otpSecret : process.env.OTP_HMAC_SECRET;
  if (typeof secret !== "string" || secret.trim().length < MIN_OTP_SECRET_LENGTH) {
    return null;
  }
  return secret;
}

export function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email));
}

export function hashEmailKey(email) {
  return crypto.createHash("sha256").update(normalizeEmail(email)).digest("hex");
}

export function hashIpKey(ip) {
  return crypto.createHash("sha256").update(String(ip || "unknown")).digest("hex");
}

export function hashOtp(otp, salt, secret) {
  return crypto.createHmac("sha256", secret).update(`${otp}:${salt}`).digest("hex");
}

export function hashResetToken(token, secret) {
  return crypto.createHmac("sha256", secret).update(String(token)).digest("hex");
}

async function defaultDeliverOtpEmail(email, otp) {
  const apiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.SUPPORT_EMAIL_FROM;
  if (!apiKey || !fromEmail) {
    return { delivered: false, reason: "email_service_unconfigured" };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [email],
        subject: "Your HealthGuardian Verification Code",
        text: `Your verification code is: ${otp}\n\nValid for 10 minutes.`,
      }),
    });
    return { delivered: res.ok };
  } catch (err) {
    return { delivered: false, reason: err?.name === "TimeoutError" ? "timeout" : "network_error" };
  }
}

function resolveDependencies(deps = {}) {
  const adminApp = deps.adminApp !== undefined ? deps.adminApp : getAdminApp();
  const auth = deps.auth !== undefined ? deps.auth : (adminApp ? getAuth(adminApp) : null);
  const db = deps.db !== undefined ? deps.db : (adminApp ? getFirestore(adminApp) : null);
  const deliverEmail = deps.deliverEmail ?? defaultDeliverOtpEmail;
  const nowFn = deps.nowFn ?? (() => Date.now());
  const secret = getOtpServerSecret(deps);
  const emailConfigured =
    typeof deps.deliverEmail === "function" ||
    Boolean(process.env.RESEND_API_KEY && process.env.SUPPORT_EMAIL_FROM);
  return { auth, db, deliverEmail, nowFn, secret, emailConfigured };
}

export async function sendPasswordResetOtp(rawEmail, clientIp = "", deps = {}) {
  const email = normalizeEmail(rawEmail);
  if (!isValidEmail(email)) {
    return { ok: false, status: 400, code: "INVALID_EMAIL", error: "Please enter a valid email address." };
  }

  const { auth, db, deliverEmail, nowFn, secret, emailConfigured } = resolveDependencies(deps);
  if (!auth || !db || !secret || !emailConfigured) {
    return {
      ok: false,
      status: 503,
      code: "SERVICE_UNAVAILABLE",
      error: "Password reset service is temporarily unavailable.",
    };
  }

  let uid = null;
  try {
    const userRecord = await auth.getUserByEmail(email);
    uid = userRecord.uid;
  } catch (err) {
    if (err?.code !== "auth/user-not-found") {
      safeLog("warn", "otp_auth_lookup_error", { code: err?.code || "SERVICE_UNAVAILABLE" });
      return {
        ok: false,
        status: 503,
        code: "SERVICE_UNAVAILABLE",
        error: "Password reset service is temporarily unavailable.",
      };
    }
  }

  const now = nowFn();
  const emailKey = hashEmailKey(email);
  const challengeRef = db.collection("otpSessions").doc(`otp_${emailKey}`);
  const rateRef = db.collection("otpSessions").doc(`otpRate_${emailKey}`);
  const ipRef = clientIp ? db.collection("otpSessions").doc(`otpIp_${hashIpKey(clientIp)}`) : null;

  const otp = crypto.randomInt(100000, 1000000).toString();
  const salt = crypto.randomBytes(16).toString("hex");
  const otpHash = hashOtp(otp, salt, secret);

  let txOutcome;
  try {
    txOutcome = await db.runTransaction(async (tx) => {
      const rateSnap = await tx.get(rateRef);
      const rate = rateSnap.exists ? rateSnap.data() : null;

      if (rate?.cooldownUntil && now < rate.cooldownUntil) {
        const remainingSec = Math.ceil((rate.cooldownUntil - now) / 1000);
        return {
          ok: false,
          status: 429,
          code: "COOLDOWN_ACTIVE",
          error: `Please wait ${remainingSec} seconds before requesting a new code.`,
          cooldownRemainingSeconds: remainingSec,
        };
      }

      const acctWindowStart =
        rate?.windowStart && now - rate.windowStart < ACCOUNT_WINDOW_MS ? rate.windowStart : now;
      const acctCount =
        rate?.windowStart && now - rate.windowStart < ACCOUNT_WINDOW_MS ? (rate.count || 0) : 0;
      if (acctCount >= MAX_ACCOUNT_REQUESTS_PER_HOUR) {
        return {
          ok: false,
          status: 429,
          code: "RATE_LIMITED",
          error: "Too many verification requests. Please try again later.",
        };
      }

      let nextIpStart = now;
      let nextIpCount = 1;
      if (ipRef) {
        const ipSnap = await tx.get(ipRef);
        const ipData = ipSnap.exists ? ipSnap.data() : null;
        if (ipData?.windowStart && now - ipData.windowStart < IP_WINDOW_MS) {
          if ((ipData.count || 0) >= MAX_IP_REQUESTS_PER_WINDOW) {
            return {
              ok: false,
              status: 429,
              code: "RATE_LIMITED",
              error: "Too many verification requests from this source. Please try again later.",
            };
          }
          nextIpStart = ipData.windowStart;
          nextIpCount = (ipData.count || 0) + 1;
        }
      }

      tx.set(rateRef, {
        type: "otp_rate",
        emailHash: emailKey,
        cooldownUntil: now + COOLDOWN_MS,
        windowStart: acctWindowStart,
        count: acctCount + 1,
        expiresAt: now + ACCOUNT_WINDOW_MS,
      });

      if (ipRef) {
        tx.set(ipRef, {
          type: "otp_ip_rate",
          windowStart: nextIpStart,
          count: nextIpCount,
          expiresAt: now + IP_WINDOW_MS,
        });
      }

      tx.set(challengeRef, {
        type: "otp",
        uid,
        emailHash: emailKey,
        otpHash,
        salt,
        expiresAt: now + OTP_TTL_MS,
        attemptsLeft: MAX_ATTEMPTS,
        lastSentAt: now,
        consumed: false,
      });

      return { ok: true };
    });
  } catch {
    safeLog("error", "otp_issue_transaction_failed", { code: "SERVICE_UNAVAILABLE" });
    return {
      ok: false,
      status: 503,
      code: "SERVICE_UNAVAILABLE",
      error: "Password reset service is temporarily unavailable.",
    };
  }

  if (!txOutcome.ok) return txOutcome;

  if (uid) {
    try {
      const delivery = await deliverEmail(email, otp);
      if (!delivery?.delivered) {
        safeLog("warn", "otp_email_delivery_failed", { reason: delivery?.reason || "delivery_failed" });
      }
    } catch {
      safeLog("warn", "otp_email_delivery_failed", { reason: "delivery_exception" });
    }
  }

  safeLog("info", "otp_challenge_issued", { uidPresent: Boolean(uid) });
  return {
    ok: true,
    status: 200,
    message: "If an account exists with this email, a 6-digit verification code has been sent.",
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
  };
}

export async function verifyPasswordResetOtp(rawEmail, rawOtp, deps = {}) {
  const email = normalizeEmail(rawEmail);
  const otp = String(rawOtp || "").trim();

  if (!isValidEmail(email)) {
    return { ok: false, status: 400, code: "INVALID_EMAIL", error: "Please enter a valid email address." };
  }
  if (!/^\d{6}$/.test(otp)) {
    return { ok: false, status: 400, code: "INVALID_OTP", error: "Verification code must be exactly 6 digits." };
  }

  const { db, nowFn, secret } = resolveDependencies(deps);
  if (!db || !secret) {
    return {
      ok: false,
      status: 503,
      code: "SERVICE_UNAVAILABLE",
      error: "Password reset service is temporarily unavailable.",
    };
  }

  const now = nowFn();
  const docRef = db.collection("otpSessions").doc(`otp_${hashEmailKey(email)}`);

  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        return { ok: false, status: 400, code: "OTP_EXPIRED", error: "The verification code has expired. Please request a new one." };
      }
      const record = snap.data();
      if (record.consumed || now > record.expiresAt) {
        tx.delete(docRef);
        return { ok: false, status: 400, code: "OTP_EXPIRED", error: "The verification code has expired. Please request a new one." };
      }
      if (record.attemptsLeft <= 0) {
        tx.delete(docRef);
        return { ok: false, status: 429, code: "OTP_ATTEMPTS_EXCEEDED", error: "Too many incorrect attempts. Please request a new code." };
      }

      const candidateHash = hashOtp(otp, record.salt, secret);
      const isMatch = crypto.timingSafeEqual(
        Buffer.from(candidateHash, "hex"),
        Buffer.from(record.otpHash, "hex"),
      );

      if (!isMatch) {
        const nextAttempts = record.attemptsLeft - 1;
        if (nextAttempts <= 0) {
          tx.delete(docRef);
          return { ok: false, status: 429, code: "OTP_ATTEMPTS_EXCEEDED", error: "Too many incorrect attempts. Please request a new code." };
        }
        tx.update(docRef, { attemptsLeft: nextAttempts });
        return {
          ok: false,
          status: 400,
          code: "OTP_MISMATCH",
          error: `Incorrect verification code. You have ${nextAttempts} ${nextAttempts === 1 ? "attempt" : "attempts"} remaining.`,
          attemptsLeft: nextAttempts,
        };
      }

      if (!record.uid) {
        tx.delete(docRef);
        return { ok: false, status: 400, code: "OTP_INVALID", error: "Unable to reset password for this email. Please request a new code." };
      }

      const genRef = db.collection("otpSessions").doc(`otpGen_${record.uid}`);
      const genSnap = await tx.get(genRef);
      const recoveryGeneration = genSnap.exists ? (genSnap.data()?.generation || 1) : 1;

      tx.delete(docRef);

      const resetSessionToken = crypto.randomBytes(32).toString("hex");
      const sessionRef = db.collection("otpSessions").doc(`sess_${hashResetToken(resetSessionToken, secret)}`);
      tx.set(sessionRef, {
        type: "reset_session",
        uid: record.uid,
        emailHash: record.emailHash,
        recoveryGeneration,
        expiresAt: now + RESET_SESSION_TTL_MS,
        consumed: false,
      });

      return { ok: true, status: 200, resetSessionToken, message: "Code verified successfully." };
    });
  } catch {
    safeLog("error", "otp_verify_transaction_failed", { code: "SERVICE_UNAVAILABLE" });
    return {
      ok: false,
      status: 503,
      code: "SERVICE_UNAVAILABLE",
      error: "Password reset service is temporarily unavailable.",
    };
  }
}

export async function resetPasswordWithToken(resetSessionToken, newPassword, deps = {}) {
  if (!resetSessionToken || typeof resetSessionToken !== "string") {
    return { ok: false, status: 400, code: "INVALID_TOKEN", error: "Invalid or missing reset token." };
  }
  const password = String(newPassword || "").trim();
  if (password.length < 8) {
    return { ok: false, status: 400, code: "WEAK_PASSWORD", error: "Password must be at least 8 characters long." };
  }

  const { auth, db, nowFn, secret } = resolveDependencies(deps);
  if (!auth || !db || !secret) {
    return {
      ok: false,
      status: 503,
      code: "SERVICE_UNAVAILABLE",
      error: "Password reset service is temporarily unavailable.",
    };
  }

  const now = nowFn();
  const sessionRef = db.collection("otpSessions").doc(`sess_${hashResetToken(resetSessionToken, secret)}`);

  let consumed;
  try {
    consumed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(sessionRef);
      if (!snap.exists) {
        return { ok: false, status: 400, code: "SESSION_EXPIRED", error: "Your reset session has expired." };
      }
      const session = snap.data();
      const genRef = db.collection("otpSessions").doc(`otpGen_${session.uid}`);
      const genSnap = await tx.get(genRef);
      const currentGen = genSnap.exists ? (genSnap.data()?.generation || 1) : 1;

      tx.delete(sessionRef);
      if (session.consumed || now > session.expiresAt || session.recoveryGeneration !== currentGen) {
        return { ok: false, status: 400, code: "SESSION_EXPIRED", error: "Your reset session has expired or was invalidated." };
      }

      // Advance account-bound recovery generation so all other outstanding recovery sessions invalidate immediately
      tx.set(genRef, {
        type: "otp_recovery_gen",
        uid: session.uid,
        generation: currentGen + 1,
        updatedAt: now,
      });
      return { ok: true, uid: session.uid };
    });
  } catch {
    return {
      ok: false,
      status: 503,
      code: "SERVICE_UNAVAILABLE",
      error: "Password reset service is temporarily unavailable.",
    };
  }

  if (!consumed.ok) return consumed;

  try {
    await auth.updateUser(consumed.uid, { password });
    safeLog("info", "otp_password_reset_completed", { uid: consumed.uid });
    return {
      ok: true,
      status: 200,
      message: "Your password has been reset successfully. You can now log in.",
    };
  } catch (err) {
    safeLog("error", "otp_password_update_failed", { code: err?.code || "PASSWORD_UPDATE_FAILED" });
    return {
      ok: false,
      status: 500,
      code: "PASSWORD_UPDATE_FAILED",
      error: "Failed to update password. Please request a new code.",
    };
  }
}
