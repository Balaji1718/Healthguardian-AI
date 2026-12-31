import type { QueryClient } from "@tanstack/react-query";

export const healthQueryKeys = {
  checkins: (uid: string | null) => ["checkins", uid] as const,
  checkinsHistory: (uid: string | null, rangeKey: string) =>
    ["checkins", uid, "history", rangeKey] as const,
  reports: (uid: string | null) => ["reports", uid] as const,
  results: (uid: string | null, reportId: string | null) => ["results", uid, reportId] as const,
  healthRecords: (uid: string | null) => ["healthRecords", uid] as const,
  verifiedMedicalResults: (uid: string | null) => ["verifiedMedicalResults", uid] as const,
  verifiedLabHistory: (uid: string | null, rangeKey: string) =>
    ["verifiedMedicalResults", uid, "history", rangeKey] as const,
  goals: (uid: string | null) => ["goals", uid] as const,
  notifications: (uid: string | null) => ["notifications", uid] as const,
  assessments: (uid: string | null) => ["assessments", uid] as const,
  guidance: (uid: string | null) => ["guidance", uid] as const,
  analysis: (uid: string | null) => ["analysis", uid] as const,
  dashboard: (uid: string | null) => ["dashboard", uid] as const,
  risk: (uid: string | null) => ["risk", uid] as const,
  baselines: (uid: string | null) => ["baselines", uid] as const,
  trackerDefinitions: (uid: string | null) => ["trackerDefinitions", uid] as const,
  trackerVersions: (uid: string | null, trackerId: string | null) =>
    ["trackerVersions", uid, trackerId] as const,
  goalScheduleVersions: (uid: string | null, goalId: string | null) =>
    ["goalScheduleVersions", uid, goalId] as const,
  goalPeriodLogs: (uid: string | null, goalId: string | null) =>
    ["goalPeriodLogs", uid, goalId] as const,
  sessions: (uid: string | null) => ["sessions", uid] as const,
  messages: (uid: string | null, sessionId: string | null) => ["messages", uid, sessionId] as const,
};

export async function invalidateReportRelatedQueries(qc: QueryClient, uid: string) {
  await Promise.all([
    qc.invalidateQueries({ queryKey: healthQueryKeys.reports(uid) }),
    qc.invalidateQueries({ queryKey: ["results", uid] }),
    qc.invalidateQueries({ queryKey: healthQueryKeys.verifiedMedicalResults(uid) }),
    qc.invalidateQueries({ queryKey: healthQueryKeys.healthRecords(uid) }),
    qc.invalidateQueries({ queryKey: healthQueryKeys.analysis(uid) }),
    qc.invalidateQueries({ queryKey: healthQueryKeys.dashboard(uid) }),
    qc.invalidateQueries({ queryKey: healthQueryKeys.risk(uid) }),
    qc.invalidateQueries({ queryKey: healthQueryKeys.assessments(uid) }),
  ]);
}
