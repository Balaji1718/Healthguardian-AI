import { useMemo } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { DocumentData, QueryDocumentSnapshot } from "firebase/firestore";
import {
  listCheckins,
  listCheckinsPage,
  listGoals,
  listNotifications,
  listReports,
  listReportsPage,
  listResults,
  listAssessments,
  listGuidance,
  listSupportRequests,
  getProfile,
  getHealthProfile,
  listSessions,
  listMessages,
  listHealthRecords,
  listAllVerifiedResults,
  listVerifiedLabRecordsPage,
  listTrackerDefinitions,
  listTrackerVersions,
  listGoalScheduleVersions,
  listGoalPeriodLogs,
} from "@/services/firebase/repositories";
import { calculateHealthScore, detectPatterns } from "@/features/healthRisk/engine";
import type { HistoryDateWindow } from "./historyHelpers";
import { healthQueryKeys, invalidateReportRelatedQueries } from "./queryKeys";

export { healthQueryKeys, invalidateReportRelatedQueries };

const opts = { staleTime: 30_000, retry: 1 } as const;

export const useCheckins = (uid: string | null, max = 60) =>
  useQuery({
    networkMode: "always",
    queryKey: [...healthQueryKeys.checkins(uid), max],
    queryFn: () => listCheckins(uid!, max),
    enabled: !!uid,
    ...opts,
  });

export const useCheckinsHistory = (uid: string | null, window: HistoryDateWindow) =>
  useInfiniteQuery({
    networkMode: "always",
    queryKey: healthQueryKeys.checkinsHistory(uid, window.rangeKey),
    initialPageParam: null as unknown,
    queryFn: ({ pageParam }) =>
      listCheckinsPage(uid!, {
        pageSize: 30,
        cursor: pageParam,
        ...(window.startDate ? { startDate: window.startDate } : {}),
        ...(window.endDate ? { endDate: window.endDate } : {}),
      }),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
    enabled: !!uid && window.ok,
    ...opts,
  });

export const useVerifiedLabHistory = (uid: string | null, window: HistoryDateWindow) =>
  useInfiniteQuery({
    networkMode: "always",
    queryKey: healthQueryKeys.verifiedLabHistory(uid, window.rangeKey),
    initialPageParam: null as unknown,
    queryFn: ({ pageParam }) =>
      listVerifiedLabRecordsPage(uid!, {
        pageSize: 30,
        cursor: pageParam,
        ...(window.startDate ? { startDate: window.startDate } : {}),
        ...(window.endDate ? { endDate: window.endDate } : {}),
      }),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
    enabled: !!uid && window.ok,
    ...opts,
  });

export const useReports = (uid: string | null) =>
  useQuery({
    queryKey: healthQueryKeys.reports(uid),
    queryFn: () => listReports(uid!),
    enabled: !!uid,
    ...opts,
  });

export const useReportsInfinite = (uid: string | null) =>
  useInfiniteQuery({
    queryKey: [...healthQueryKeys.reports(uid), "infinite"],
    initialPageParam: undefined as QueryDocumentSnapshot<DocumentData> | undefined,
    queryFn: ({ pageParam }) => listReportsPage(uid!, 20, pageParam),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
    enabled: !!uid,
    ...opts,
  });

export const useResults = (uid: string | null, reportId: string | null) =>
  useQuery({
    queryKey: healthQueryKeys.results(uid, reportId),
    queryFn: () => listResults(uid!, reportId!),
    enabled: !!uid && !!reportId,
    ...opts,
  });

export const useHealthRecords = (uid: string | null, metric?: string, limit = 100) =>
  useQuery({
    networkMode: "always",
    queryKey: [...healthQueryKeys.healthRecords(uid), metric, limit],
    queryFn: () => listHealthRecords(uid!, metric, limit),
    enabled: !!uid,
    ...opts,
  });

export const useAllVerifiedResults = (uid: string | null) =>
  useQuery({
    queryKey: healthQueryKeys.verifiedMedicalResults(uid),
    queryFn: () => listAllVerifiedResults(uid!),
    enabled: !!uid,
    ...opts,
  });

export const useGoals = (uid: string | null) =>
  useQuery({
    queryKey: healthQueryKeys.goals(uid),
    queryFn: () => listGoals(uid!),
    enabled: !!uid,
    ...opts,
  });

export const useNotifications = (uid: string | null) =>
  useQuery({
    queryKey: healthQueryKeys.notifications(uid),
    queryFn: () => listNotifications(uid!),
    enabled: !!uid,
    ...opts,
  });

export const useNotificationsQuery = useNotifications;

export const useAssessments = (uid: string | null) =>
  useQuery({
    queryKey: healthQueryKeys.assessments(uid),
    queryFn: () => listAssessments(uid!),
    enabled: !!uid,
    ...opts,
  });

export const useGuidance = (uid: string | null) =>
  useQuery({
    queryKey: healthQueryKeys.guidance(uid),
    queryFn: () => listGuidance(uid!),
    enabled: !!uid,
    ...opts,
  });

export const useSupportRequests = (uid: string | null) =>
  useQuery({
    queryKey: ["supportRequests", uid],
    queryFn: () => listSupportRequests(uid!),
    enabled: !!uid,
    ...opts,
  });

export const useProfile = (uid: string | null) =>
  useQuery({
    queryKey: ["profile", uid],
    queryFn: () => getProfile(uid!),
    enabled: !!uid,
    ...opts,
  });

export const useHealthProfile = (uid: string | null) =>
  useQuery({
    queryKey: ["healthProfile", uid],
    queryFn: () => getHealthProfile(uid!),
    enabled: !!uid,
    ...opts,
  });

export const useSessions = (uid: string | null) =>
  useQuery({
    queryKey: healthQueryKeys.sessions(uid),
    queryFn: () => listSessions(uid!),
    enabled: !!uid,
    ...opts,
  });

export const useMessages = (uid: string | null, sessionId: string | null) =>
  useQuery({
    queryKey: healthQueryKeys.messages(uid, sessionId),
    queryFn: () => listMessages(uid!, sessionId!),
    enabled: !!uid && !!sessionId,
    ...opts,
  });

export const useTrackerDefinitions = (uid: string | null) =>
  useQuery({
    networkMode: "always",
    queryKey: healthQueryKeys.trackerDefinitions(uid),
    queryFn: () => listTrackerDefinitions(uid!),
    enabled: !!uid,
    ...opts,
  });

export const useTrackerVersions = (uid: string | null, trackerId: string | null) =>
  useQuery({
    networkMode: "always",
    queryKey: healthQueryKeys.trackerVersions(uid, trackerId),
    queryFn: () => listTrackerVersions(uid!, trackerId!),
    enabled: !!uid && !!trackerId,
    ...opts,
  });

export const useGoalScheduleVersions = (uid: string | null, goalId: string | null) =>
  useQuery({
    networkMode: "always",
    queryKey: healthQueryKeys.goalScheduleVersions(uid, goalId),
    queryFn: () => listGoalScheduleVersions(uid!, goalId!),
    enabled: !!uid && !!goalId,
    ...opts,
  });

export const useGoalPeriodLogs = (uid: string | null, goalId: string | null) =>
  useQuery({
    networkMode: "always",
    queryKey: healthQueryKeys.goalPeriodLogs(uid, goalId),
    queryFn: () => listGoalPeriodLogs(uid!, goalId!),
    enabled: !!uid && !!goalId,
    ...opts,
  });

/** Deterministic analysis derived from check-ins and canonical verified lab results. */
export function useAnalysis(uid: string | null) {
  const q = useCheckins(uid);
  const qLabs = useAllVerifiedResults(uid);
  const checkins = q.data ?? [];
  const verifiedResults = qLabs.data ?? [];
  const patterns = useMemo(
    () => detectPatterns(q.data ?? [], qLabs.data ?? []),
    [q.data, qLabs.data],
  );
  const score = useMemo(() => calculateHealthScore(q.data ?? [], patterns), [q.data, patterns]);
  return {
    ...q,
    isLoading: q.isLoading || qLabs.isLoading,
    isError: q.isError || qLabs.isError,
    error: q.error ?? qLabs.error,
    refetch: () => Promise.all([q.refetch(), qLabs.refetch()]),
    checkins,
    verifiedResults,
    patterns,
    score,
  };
}
