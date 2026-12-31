import type { StructuredBiomarkerCandidate } from "@/services/ai/document-understanding";

export interface ReportReviewDraft {
  uid: string;
  reportId: string;
  reportTitle: string;
  reportType: string;
  reportDate: string;
  laboratoryName?: string | undefined;
  localFileId: string;
  candidates: StructuredBiomarkerCandidate[];
  sections: string[];
  warnings: string[];
  updatedAt: number;
}

const DRAFT_PREFIX = "hg:report-draft:";
const INDEX_PREFIX = "hg:report-drafts:";
const memoryDrafts = new Map<string, ReportReviewDraft>();

function draftKey(uid: string, reportId: string) {
  return `${DRAFT_PREFIX}${uid}:${reportId}`;
}

function indexKey(uid: string) {
  return `${INDEX_PREFIX}${uid}`;
}

function readIndex(uid: string): string[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(indexKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeIndex(uid: string, ids: string[]) {
  try {
    if (typeof localStorage === "undefined") return;
    if (ids.length === 0) localStorage.removeItem(indexKey(uid));
    else localStorage.setItem(indexKey(uid), JSON.stringify(ids));
  } catch {
    /* Ignore restricted storage */
  }
}

export function saveReportDraft(uid: string, draft: ReportReviewDraft): void {
  if (!uid || !draft.reportId) return;
  const normalized: ReportReviewDraft = { ...draft, uid, updatedAt: Date.now() };
  memoryDrafts.set(draftKey(uid, draft.reportId), normalized);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(draftKey(uid, draft.reportId), JSON.stringify(normalized));
      const ids = readIndex(uid);
      if (!ids.includes(draft.reportId)) {
        writeIndex(uid, [draft.reportId, ...ids]);
      }
    }
  } catch {
    /* Keep memory fallback */
  }
}

export function getReportDraft(uid: string, reportId: string): ReportReviewDraft | null {
  if (!uid || !reportId) return null;
  const key = draftKey(uid, reportId);
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as ReportReviewDraft;
        if (parsed && parsed.uid === uid && parsed.reportId === reportId) {
          return parsed;
        }
      }
    }
  } catch {
    /* Ignore malformed storage */
  }
  const mem = memoryDrafts.get(key);
  return mem && mem.uid === uid ? mem : null;
}

export function listReportDrafts(uid: string): ReportReviewDraft[] {
  if (!uid) return [];
  const out = new Map<string, ReportReviewDraft>();
  for (const id of readIndex(uid)) {
    const d = getReportDraft(uid, id);
    if (d) out.set(id, d);
  }
  for (const d of memoryDrafts.values()) {
    if (d.uid === uid && !out.has(d.reportId)) {
      out.set(d.reportId, d);
    }
  }
  return Array.from(out.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function deleteReportDraft(uid: string, reportId: string): void {
  if (!uid || !reportId) return;
  const key = draftKey(uid, reportId);
  memoryDrafts.delete(key);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(key);
      writeIndex(
        uid,
        readIndex(uid).filter((id) => id !== reportId),
      );
    }
  } catch {
    /* Ignore restricted storage */
  }
}

export function clearAllReportDrafts(uid: string): void {
  if (!uid) return;
  const ids = new Set<string>(readIndex(uid));
  for (const d of memoryDrafts.values()) {
    if (d.uid === uid) ids.add(d.reportId);
  }
  for (const id of ids) {
    deleteReportDraft(uid, id);
  }
  writeIndex(uid, []);
}
