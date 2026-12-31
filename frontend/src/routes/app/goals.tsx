import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Calendar,
  Check,
  Edit3,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  SkipForward,
  Target,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/layout/AppShell";
import { Disclaimer, EmptyState, ErrorState, LoadingState } from "@/components/common/States";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { useUid } from "@/features/auth/useAuth";
import { healthQueryKeys, useGoals } from "@/features/health/queries";
import {
  GOAL_COMPARATORS,
  GOAL_FREQUENCIES,
  GOAL_TARGET_KINDS,
  goalScheduleRevisionSchema,
  goalSchema,
  todayCivilInTimezone,
} from "@/core/validation/schemas";
import { GOAL_TYPES } from "@/core/constants/health";
import { getCurrentUserIdToken } from "@/services/firebase/auth";
import {
  createGoal,
  evaluateGoalsOnServer,
  setGoalStatus,
  updateGoalSchedule,
  upsertGoalPeriodLogEntry,
} from "@/services/firebase/repositories";
import { ContextualHelp } from "@/features/guide/ContextualHelp";
import { formatGoalProgress, formatGoalTitle } from "@/locales/formatters";
import { useTranslation } from "@/locales/i18n";
import type { GoalComparator, GoalFrequency, GoalTargetKind } from "@/models";

export const Route = createFileRoute("/app/goals")({
  component: GoalsPage,
  head: () => ({
    meta: [
      { title: "Health goals — HealthGuardian AI" },
      {
        name: "description",
        content: "Set realistic lifestyle routines and track deterministic progress.",
      },
      { property: "og:title", content: "Your health goals" },
      {
        property: "og:description",
        content: "Set realistic lifestyle routines and track progress over time.",
      },
    ],
  }),
});

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function addDays(day: string, days: number): string {
  const parts = day.split("-").map(Number);
  const dt = new Date(Date.UTC(parts[0] ?? 2026, (parts[1] ?? 1) - 1, (parts[2] ?? 1) + days));
  return dt.toISOString().slice(0, 10);
}

function GoalsPage() {
  const uid = useUid();
  const qc = useQueryClient();
  const { t } = useTranslation();
  const { data, isLoading, isError, refetch } = useGoals(uid);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [revForm, setRevForm] = useState<{
    effectiveFrom: string;
    frequency: GoalFrequency;
    targetValue: string;
    unit: string;
    comparator: GoalComparator;
    weekdays: number[];
  }>({
    effectiveFrom: todayCivilInTimezone(),
    frequency: "daily",
    targetValue: "30",
    unit: "min",
    comparator: "at_least",
    weekdays: [1, 2, 3, 4, 5],
  });

  const [form, setForm] = useState<{
    title: string;
    goalType: string;
    targetKind: GoalTargetKind;
    targetValue: string;
    unit: string;
    frequency: GoalFrequency;
    comparator: GoalComparator;
    weekdays: number[];
    startDate: string;
    endDate: string;
  }>({
    title: "",
    goalType: "exercise",
    targetKind: "duration",
    targetValue: "30",
    unit: "min",
    frequency: "daily",
    comparator: "at_least",
    weekdays: [1, 2, 3, 4, 5],
    startDate: todayCivilInTimezone(),
    endDate: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  if (isLoading) return <LoadingState label={t("common.loading")} />;
  if (isError) return <ErrorState onRetry={() => void refetch()} />;

  const triggerServerEvaluate = async (goalIds?: string[]) => {
    if (!uid) return;
    const token = await getCurrentUserIdToken();
    if (!token) return;
    await evaluateGoalsOnServer(token, goalIds, todayCivilInTimezone());
    await qc.invalidateQueries({ queryKey: healthQueryKeys.goals(uid) });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid) return;
    const parsed = goalSchema.safeParse({
      ...form,
      weekdays: form.frequency === "weekdays" ? form.weekdays : undefined,
      endDate: form.endDate || undefined,
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[String(issue.path[0])] = issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const goalId = await createGoal(uid, {
        title: parsed.data.title,
        goalType: parsed.data.goalType,
        targetKind: parsed.data.targetKind,
        targetValue: parsed.data.targetValue,
        unit: parsed.data.unit,
        frequency: parsed.data.frequency,
        comparator: parsed.data.comparator,
        weekdays: parsed.data.weekdays,
        startDate: parsed.data.startDate,
        endDate: parsed.data.endDate,
      });
      await triggerServerEvaluate([goalId]).catch(() => {});
      await qc.invalidateQueries({ queryKey: healthQueryKeys.goals(uid) });
      setOpen(false);
      setForm((prev) => ({
        ...prev,
        title: "",
        targetValue: "30",
        endDate: "",
      }));
      toast.success(t("common.success"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveScheduleRevision = async (goalId: string) => {
    if (!uid) return;
    const parsed = goalScheduleRevisionSchema.safeParse({
      ...revForm,
      weekdays: revForm.frequency === "weekdays" ? revForm.weekdays : undefined,
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Invalid schedule revision.");
      return;
    }
    setBusy(true);
    try {
      await updateGoalSchedule(uid, goalId, parsed.data);
      await triggerServerEvaluate([goalId]).catch(() => {});
      await qc.invalidateQueries({ queryKey: healthQueryKeys.goals(uid) });
      setEditingGoalId(null);
      toast.success("Schedule updated (new immutable version created).");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  const handlePeriodLog = async (goalId: string, state: "completed" | "skipped") => {
    if (!uid) return;
    setBusy(true);
    try {
      const today = todayCivilInTimezone();
      await upsertGoalPeriodLogEntry(uid, goalId, { day: today, state });
      await triggerServerEvaluate([goalId]).catch(() => {});
      await qc.invalidateQueries({ queryKey: healthQueryKeys.goals(uid) });
      toast.success(state === "skipped" ? "Marked today as skipped." : "Marked today complete.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  };

  const goals = (data ?? []).filter((g) => g.status !== "archived");

  return (
    <div>
      <PageHeader
        title={t("goals.title")}
        description={t("goals.subtitle")}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <ContextualHelp content="Progress is calculated deterministically by the server from your check-ins, period logs, and immutable schedule versions." />
            <Button
              type="button"
              variant="outline"
              disabled={recalculating || !uid}
              onClick={async () => {
                setRecalculating(true);
                try {
                  await triggerServerEvaluate();
                  toast.success("Routines recalculated.");
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : t("common.error"));
                } finally {
                  setRecalculating(false);
                }
              }}
            >
              <RefreshCw className={`mr-2 size-4 ${recalculating ? "animate-spin" : ""}`} />
              Recalculate
            </Button>
            <Button onClick={() => setOpen((v) => !v)}>
              <Plus className="mr-2 size-4" /> {t("goals.newGoalBtn")}
            </Button>
          </div>
        }
      />

      {open && (
        <form onSubmit={submit} className="surface mb-6 grid gap-4 p-6 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="title">{t("goals.goalTitle")}</Label>
            <Input
              id="title"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Walk 30 minutes on weekdays"
            />
            {errors["title"] && <p className="text-xs text-destructive">{errors["title"]}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="goalType">{t("goals.category")}</Label>
            <select
              id="goalType"
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              value={form.goalType}
              onChange={(e) => setForm({ ...form, goalType: e.target.value })}
            >
              {GOAL_TYPES.map((gt) => (
                <option key={gt} value={gt}>
                  {gt.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="targetKind">Target Kind</Label>
            <select
              id="targetKind"
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              value={form.targetKind}
              onChange={(e) => setForm({ ...form, targetKind: e.target.value as GoalTargetKind })}
            >
              {GOAL_TARGET_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="frequency">{t("goals.frequency")}</Label>
            <select
              id="frequency"
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              value={form.frequency}
              onChange={(e) => setForm({ ...form, frequency: e.target.value as GoalFrequency })}
            >
              {GOAL_FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="comparator">Rule</Label>
            <select
              id="comparator"
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              value={form.comparator}
              onChange={(e) => setForm({ ...form, comparator: e.target.value as GoalComparator })}
            >
              {GOAL_COMPARATORS.map((c) => (
                <option key={c} value={c}>
                  {c.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </div>

          {form.frequency === "weekdays" && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Active Days</Label>
              <div className="flex flex-wrap gap-2">
                {WEEKDAY_LABELS.map((lbl, idx) => {
                  const checked = form.weekdays.includes(idx);
                  return (
                    <label
                      key={lbl}
                      className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setForm((prev) => ({
                            ...prev,
                            weekdays: checked
                              ? prev.weekdays.filter((d) => d !== idx)
                              : [...prev.weekdays, idx].sort(),
                          }))
                        }
                      />
                      {lbl}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="targetValue">{t("goals.targetNumber")}</Label>
            <Input
              id="targetValue"
              type="number"
              value={form.targetValue}
              onChange={(e) => setForm({ ...form, targetValue: e.target.value })}
            />
            {errors["targetValue"] && (
              <p className="text-xs text-destructive">{errors["targetValue"]}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="unit">{t("goals.unitOptional")}</Label>
            <Input
              id="unit"
              value={form.unit}
              onChange={(e) => setForm({ ...form, unit: e.target.value })}
              placeholder="min, glasses, h, kg"
            />
            {errors["unit"] && <p className="text-xs text-destructive">{errors["unit"]}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="startDate">Start Date</Label>
            <Input
              id="startDate"
              type="date"
              value={form.startDate}
              onChange={(e) => setForm({ ...form, startDate: e.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="endDate">End Date (optional)</Label>
              <button
                type="button"
                className="text-xs text-primary hover:underline flex items-center gap-1"
                onClick={() => setForm({ ...form, endDate: addDays(form.startDate, 89) })}
              >
                <Calendar className="size-3" /> 90-Day Plan
              </button>
            </div>
            <Input
              id="endDate"
              type="date"
              value={form.endDate}
              onChange={(e) => setForm({ ...form, endDate: e.target.value })}
            />
            {errors["endDate"] && <p className="text-xs text-destructive">{errors["endDate"]}</p>}
          </div>

          <div className="sm:col-span-2 flex items-center gap-2">
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="mr-2 size-4 animate-spin" />} {t("goals.createGoal")}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {t("goals.cancel")}
            </Button>
          </div>
        </form>
      )}

      {goals.length === 0 ? (
        <EmptyState title={t("goals.emptyTitle")} description={t("goals.emptyDesc")} />
      ) : (
        <ul className="space-y-3">
          {goals.map((g) => (
            <li key={g.id} className="surface p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-medium">
                  <Target className="size-4 text-primary" /> {formatGoalTitle(g.title, t)}
                  {g.currentVersion != null && <Badge variant="outline">v{g.currentVersion}</Badge>}
                  {g.endDate && <Badge variant="outline">Ends {g.endDate}</Badge>}
                </span>
                <Badge
                  variant={g.status === "active" ? "default" : "secondary"}
                  className="capitalize"
                >
                  {t(`goals.status.${g.status}`) || g.status}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">{formatGoalProgress(g, t)}</p>
              {g.targetValue != null && g.targetValue > 0 && (
                <Progress value={Math.min(100, (g.progressValue / g.targetValue) * 100)} />
              )}

              {editingGoalId === g.id && g.id && (
                <div className="space-y-2 rounded-xl border bg-muted/20 p-3 text-xs">
                  <div className="grid gap-2 sm:grid-cols-5">
                    <Input
                      type="date"
                      aria-label="Effective from"
                      value={revForm.effectiveFrom}
                      onChange={(e) => setRevForm({ ...revForm, effectiveFrom: e.target.value })}
                    />
                    <select
                      aria-label="Revised frequency"
                      className="h-9 rounded-md border bg-background px-2"
                      value={revForm.frequency}
                      onChange={(e) =>
                        setRevForm({ ...revForm, frequency: e.target.value as GoalFrequency })
                      }
                    >
                      {GOAL_FREQUENCIES.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Revised comparator"
                      className="h-9 rounded-md border bg-background px-2"
                      value={revForm.comparator}
                      onChange={(e) =>
                        setRevForm({ ...revForm, comparator: e.target.value as GoalComparator })
                      }
                    >
                      {GOAL_COMPARATORS.map((c) => (
                        <option key={c} value={c}>
                          {c.replace("_", " ")}
                        </option>
                      ))}
                    </select>
                    <Input
                      type="number"
                      aria-label="Revised target"
                      value={revForm.targetValue}
                      onChange={(e) => setRevForm({ ...revForm, targetValue: e.target.value })}
                    />
                    <Input
                      aria-label="Revised unit"
                      placeholder="unit"
                      value={revForm.unit}
                      onChange={(e) => setRevForm({ ...revForm, unit: e.target.value })}
                    />
                  </div>
                  {revForm.frequency === "weekdays" && (
                    <div className="flex flex-wrap gap-1.5">
                      {WEEKDAY_LABELS.map((lbl, idx) => {
                        const active = revForm.weekdays.includes(idx);
                        return (
                          <button
                            key={lbl}
                            type="button"
                            onClick={() =>
                              setRevForm({
                                ...revForm,
                                weekdays: active
                                  ? revForm.weekdays.filter((d) => d !== idx)
                                  : [...revForm.weekdays, idx].sort((a, b) => a - b),
                              })
                            }
                            className={`rounded-md border px-2 py-0.5 text-xs ${
                              active
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-border text-muted-foreground"
                            }`}
                          >
                            {lbl}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleSaveScheduleRevision(g.id!)}
                    >
                      Save v{(g.currentVersion ?? 1) + 1}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditingGoalId(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}

              {g.id && (
                <div className="flex flex-wrap gap-2 text-xs">
                  {g.status !== "paused" && (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handlePeriodLog(g.id!, "completed")}
                      >
                        <Check className="mr-1 size-3.5" /> Mark Done Today
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handlePeriodLog(g.id!, "skipped")}
                      >
                        <SkipForward className="mr-1 size-3.5" /> Skip Today
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={async () => {
                      if (!uid) return;
                      setBusy(true);
                      try {
                        await setGoalStatus(
                          uid,
                          g.id!,
                          g.status === "paused" ? "active" : "paused",
                        );
                        await qc.invalidateQueries({ queryKey: healthQueryKeys.goals(uid) });
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : t("common.error"));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {g.status === "paused" ? (
                      <>
                        <Play className="mr-1 size-3.5" /> Resume
                      </>
                    ) : (
                      <>
                        <Pause className="mr-1 size-3.5" /> Pause
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      setEditingGoalId(g.id!);
                      setRevForm({
                        effectiveFrom: todayCivilInTimezone(),
                        frequency: (GOAL_FREQUENCIES.includes(g.frequency as GoalFrequency)
                          ? g.frequency
                          : "daily") as GoalFrequency,
                        targetValue: String(g.targetValue ?? 30),
                        unit: g.unit || "",
                        comparator: (g.comparator ?? "at_least") as GoalComparator,
                        weekdays:
                          Array.isArray(g.weekdays) && g.weekdays.length > 0
                            ? g.weekdays
                            : [1, 2, 3, 4, 5],
                      });
                    }}
                  >
                    <Edit3 className="mr-1 size-3.5" /> Edit Schedule
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive"
                    disabled={busy}
                    onClick={async () => {
                      if (!uid) return;
                      setBusy(true);
                      try {
                        await setGoalStatus(uid, g.id!, "archived");
                        await qc.invalidateQueries({ queryKey: healthQueryKeys.goals(uid) });
                        toast.success("Routine archived.");
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : t("common.error"));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <Archive className="mr-1 size-3.5" /> Archive
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <Disclaimer />
    </div>
  );
}
