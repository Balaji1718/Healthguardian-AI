import { getFirestore } from "firebase-admin/firestore";
import { getAdminApp } from "./firebase-admin.js";

// These are application spending ceilings, independent of a vendor's account balance.
// Reserve the full estimated cost before dispatch, including failed attempts.
export function budgetFor(provider, request, borrowed, now = new Date()) {
  const prefix = "AI_" + provider.toUpperCase();
  const day = now.toISOString().slice(0, 10);
  const month = day.slice(0, 7);
  const configuredLimit = (name, fallback) => {
    const value = Number(process.env[prefix + name] ?? fallback);
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
  };
  const headroom = borrowed ? 0.8 : 1;
  const inputBytes = Buffer.byteLength(JSON.stringify(request.messages), "utf8");
  return [
    { id: provider + "-" + day, cost: 1, limit: Math.floor(configuredLimit("_DAILY_CALLS", 100) * headroom) },
    { id: provider + "-" + month, cost: inputBytes + (request.maxTokens ?? 900) + 128,
      limit: Math.floor(configuredLimit("_MONTHLY_TOKENS", provider === "fluxrouter" ? 100000 : 1000000) * headroom) },
  ];
}

export async function reserveBudget(entries, remainingMs = 5000) {
  const db = getFirestore(getAdminApp());
  const expires = Date.now() + remainingMs;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Budget reservation timed out.")), remainingMs);
  });
  const transaction = db.runTransaction(async (tx) => {
    const refs = entries.map((entry) => db.collection("aiUsage").doc(entry.id));
    const snapshots = await tx.getAll(...refs);
    const totals = snapshots.map((snap, i) => {
      const previous = snap.get("window") === entries[i].window ? snap.get("used") ?? 0 : 0;
      return previous + entries[i].cost;
    });
    if (Date.now() >= expires) return false;
    if (totals.some((total, i) => total > entries[i].limit)) return false;
    refs.forEach((ref, i) => tx.set(ref, { used: totals[i], ...(entries[i].window !== undefined && { window: entries[i].window }) }));
    return true;
  }, { maxAttempts: 2 });
  try { return await Promise.race([transaction, timeout]); }
  finally { clearTimeout(timer); }
}
