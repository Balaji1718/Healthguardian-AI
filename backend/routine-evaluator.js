const VALID_FREQUENCIES = new Set(["daily", "weekdays", "weekly", "monthly", "once"]);

export function isValidCivilDate(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function addDaysCivil(day, deltaDays) {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function weekdayOfCivil(day) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
}

export function monthBoundsOfCivil(day) {
  const [y, m] = day.split("-").map(Number);
  const first = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
  const lastDt = new Date(Date.UTC(y, m, 0));
  const last = lastDt.toISOString().slice(0, 10);
  return { monthKey: first.slice(0, 7), first, last };
}

export function selectScheduleVersionForDate(day, scheduleVersions = []) {
  const sorted = [...scheduleVersions]
    .filter((v) => v && typeof v.version === "number" && typeof v.effectiveFrom === "string")
    .sort((a, b) => a.version - b.version);
  if (sorted.length === 0) return null;
  let chosen = sorted[0];
  for (const v of sorted) {
    if (v.effectiveFrom <= day) {
      chosen = v;
    }
  }
  return chosen;
}

function getPeriodLogEntry(day, periodLogsByMonth = {}) {
  const monthKey = day.slice(0, 7);
  const log = periodLogsByMonth[monthKey];
  if (!log || !log.entries || typeof log.entries !== "object") return null;
  return log.entries[day] || null;
}

function extractCheckinMetricValue(goalType, checkin) {
  if (!checkin || typeof checkin !== "object") return null;
  switch (goalType) {
    case "exercise":
      return typeof checkin.exerciseMinutes === "number" && Number.isFinite(checkin.exerciseMinutes)
        ? checkin.exerciseMinutes
        : null;
    case "water":
      return typeof checkin.waterGlasses === "number" && Number.isFinite(checkin.waterGlasses)
        ? checkin.waterGlasses
        : null;
    case "sleep":
      return typeof checkin.sleepHours === "number" && Number.isFinite(checkin.sleepHours)
        ? checkin.sleepHours
        : null;
    case "weight":
      return typeof checkin.weightKg === "number" && Number.isFinite(checkin.weightKg)
        ? checkin.weightKg
        : null;
    case "checkin_consistency":
      return 1;
    default: {
      if (goalType.startsWith("custom:")) {
        const trackerId = goalType.slice("custom:".length);
        const entry = checkin.customValues?.[trackerId];
        if (!entry) return null;
        if (typeof entry.numericValue === "number" && Number.isFinite(entry.numericValue)) {
          return entry.numericValue;
        }
        if (typeof entry.booleanValue === "boolean") {
          return entry.booleanValue ? 1 : 0;
        }
        return entry.valueText ? 1 : null;
      }
      return null;
    }
  }
}

function compareTarget(value, targetValue, comparator = "at_least") {
  if (typeof targetValue !== "number" || !Number.isFinite(targetValue) || targetValue <= 0) {
    return false;
  }
  if (value === null || typeof value !== "number" || !Number.isFinite(value)) {
    return false;
  }
  switch (comparator) {
    case "at_most":
      return value <= targetValue;
    case "exact":
      return Math.abs(value - targetValue) < 1e-9;
    case "at_least":
    default:
      return value >= targetValue;
  }
}

function enumerateDays(startDay, endDay) {
  const out = [];
  let cur = startDay;
  let guard = 0;
  while (cur <= endDay && guard < 2000) {
    out.push(cur);
    cur = addDaysCivil(cur, 1);
    guard++;
  }
  return out;
}

function isWeekdayActive(day, version) {
  const dow = weekdayOfCivil(day);
  if (Array.isArray(version?.weekdays) && version.weekdays.length > 0) {
    return version.weekdays.includes(dow);
  }
  return dow >= 1 && dow <= 5;
}

/**
 * Pure, idempotent routine evaluation across all 5 cadences, bounded [startDate, endDate]
 * plans (e.g. 90-day plans), immutable scheduleVersions/{v}, and periodLogs/{YYYY-MM}.
 */
export function evaluateGoalProgress({
  goal,
  scheduleVersions = [],
  periodLogsByMonth = {},
  checkinsByDay = {},
  todayCivil,
}) {
  const startDate =
    typeof goal.startDate === "string" && isValidCivilDate(goal.startDate)
      ? goal.startDate
      : todayCivil;
  const endDate =
    typeof goal.endDate === "string" && isValidCivilDate(goal.endDate) ? goal.endDate : null;

  const effectiveToday = endDate && todayCivil > endDate ? endDate : todayCivil;
  const fallbackVersion = {
    version: 1,
    effectiveFrom: startDate,
    frequency: VALID_FREQUENCIES.has(goal.frequency) ? goal.frequency : "daily",
    targetValue: typeof goal.targetValue === "number" ? goal.targetValue : 1,
    comparator: "at_least",
  };
  const activeVersion = selectScheduleVersionForDate(effectiveToday, scheduleVersions) || fallbackVersion;
  const frequency = VALID_FREQUENCIES.has(activeVersion.frequency)
    ? activeVersion.frequency
    : "daily";
  const comparator = activeVersion.comparator || "at_least";
  const targetValue =
    typeof activeVersion.targetValue === "number" && Number.isFinite(activeVersion.targetValue)
      ? activeVersion.targetValue
      : typeof goal.targetValue === "number"
        ? goal.targetValue
        : 1;

  if (effectiveToday < startDate) {
    return {
      progressValue: 0,
      status: goal.status === "paused" || goal.status === "archived" ? goal.status : "active",
      isCompleted: false,
      evaluatedVersion: activeVersion.version,
    };
  }

  let progressValue = 0;
  let hasObservation = false;
  let evalTargetValue = targetValue;
  let evalComparator = comparator;
  let evaluatedVersion = activeVersion.version;

  if (frequency === "daily" || frequency === "weekdays") {
    let evalDay = frequency === "daily" ? effectiveToday : null;
    if (frequency === "weekdays") {
      // Walk back up to 6 days to find the most recent scheduled weekday >= startDate
      for (let i = 0; i < 7; i++) {
        const candidate = addDaysCivil(effectiveToday, -i);
        if (candidate < startDate) break;
        const ver = selectScheduleVersionForDate(candidate, scheduleVersions) || activeVersion;
        if (isWeekdayActive(candidate, ver)) {
          evalDay = candidate;
          break;
        }
      }
      if (evalDay === null) {
        return {
          progressValue: 0,
          status: goal.status === "paused" || goal.status === "archived" ? goal.status : "active",
          isCompleted: false,
          evaluatedVersion: activeVersion.version,
        };
      }
    }
    const verForDay = selectScheduleVersionForDate(evalDay, scheduleVersions) || activeVersion;
    evaluatedVersion = verForDay.version;
    evalComparator = verForDay.comparator || comparator;
    evalTargetValue =
      typeof verForDay.targetValue === "number" && Number.isFinite(verForDay.targetValue)
        ? verForDay.targetValue
        : targetValue;
    const logEntry = getPeriodLogEntry(evalDay, periodLogsByMonth);
    if (logEntry?.state === "completed") {
      progressValue =
        typeof logEntry.value === "number" && Number.isFinite(logEntry.value)
          ? logEntry.value
          : typeof verForDay.targetValue === "number"
            ? verForDay.targetValue
            : 1;
      hasObservation = true;
    } else if (logEntry?.state === "skipped" || logEntry?.state === "paused") {
      progressValue = 0;
      hasObservation = false;
    } else {
      const val = extractCheckinMetricValue(goal.goalType, checkinsByDay[evalDay]);
      if (val !== null) {
        progressValue = val;
        hasObservation = true;
      }
    }
  } else if (frequency === "weekly" || frequency === "monthly" || frequency === "once") {
    let windowStart = startDate;
    let windowEnd = effectiveToday;
    if (frequency === "weekly") {
      const sevenDaysAgo = addDaysCivil(effectiveToday, -6);
      windowStart = sevenDaysAgo > startDate ? sevenDaysAgo : startDate;
    } else if (frequency === "monthly") {
      const { first, last } = monthBoundsOfCivil(effectiveToday);
      windowStart = first > startDate ? first : startDate;
      windowEnd = endDate && endDate < last ? endDate : last < effectiveToday ? last : effectiveToday;
    }

    const days = enumerateDays(windowStart, windowEnd);
    const values = [];
    for (const day of days) {
      const logEntry = getPeriodLogEntry(day, periodLogsByMonth);
      if (logEntry?.state === "skipped" || logEntry?.state === "paused") continue;
      if (logEntry?.state === "completed") {
        values.push(typeof logEntry.value === "number" ? logEntry.value : 1);
        continue;
      }
      const val = extractCheckinMetricValue(goal.goalType, checkinsByDay[day]);
      if (val !== null) {
        values.push(val);
      }
    }

    if (values.length > 0) {
      hasObservation = true;
      if (goal.goalType === "sleep") {
        const avg = values.reduce((s, v) => s + v, 0) / values.length;
        progressValue = Math.round(avg * 10) / 10;
      } else if (goal.goalType === "weight") {
        progressValue = values[values.length - 1];
      } else {
        progressValue = values.reduce((s, v) => s + v, 0);
      }
    }
  }

  const isCompleted = hasObservation && compareTarget(progressValue, evalTargetValue, evalComparator);
  const nextStatus =
    goal.status === "paused" || goal.status === "archived"
      ? goal.status
      : isCompleted
        ? "completed"
        : "active";

  return {
    progressValue,
    status: nextStatus,
    isCompleted,
    evaluatedVersion,
  };
}
