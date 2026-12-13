import type { ScheduleConfig } from "./types";

function parseTimeOfDay(timeOfDay: string): { hours: number; minutes: number } | null {
  const match = /^(\d{2}):(\d{2})$/.exec(timeOfDay);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return { hours, minutes };
}

function intervalMs(schedule: Extract<ScheduleConfig, { kind: "interval" }>): number {
  const unitMs = schedule.unit === "minutes" ? 60_000 : 3_600_000;
  return schedule.every * unitMs;
}

function normalizeOverdueInterval(
  schedule: Extract<ScheduleConfig, { kind: "interval" }>,
  currentNextFireAt: Date,
  now: Date,
): Date | null {
  const step = intervalMs(schedule);
  if (step <= 0) return null;
  const missed = Math.floor((now.getTime() - currentNextFireAt.getTime()) / step) + 1;
  return new Date(currentNextFireAt.getTime() + missed * step);
}

export function computeInitialNextFireAt(schedule: ScheduleConfig, now: Date): Date | null {
  switch (schedule.kind) {
    case "once": {
      const runAt = new Date(schedule.runAt);
      if (Number.isNaN(runAt.getTime()) || runAt.getTime() <= now.getTime()) return null;
      return runAt;
    }
    case "daily":
    case "weekdays":
    case "weekly": {
      const time = parseTimeOfDay(schedule.timeOfDay);
      if (!time) return null;
      for (let offset = 0; offset <= 7; offset++) {
        const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, time.hours, time.minutes);
        if (schedule.kind === "weekdays" && (next.getDay() === 0 || next.getDay() === 6)) continue;
        if (schedule.kind === "weekly" && next.getDay() !== schedule.dayOfWeek) continue;
        if (next.getTime() > now.getTime()) return next;
      }
      return null;
    }
    case "monthly": {
      const time = parseTimeOfDay(schedule.timeOfDay);
      if (!time) return null;
      for (let offset = 0; offset <= 1200; offset += 1) {
        const next = new Date(now.getFullYear(), now.getMonth() + offset, schedule.dayOfMonth, time.hours, time.minutes);
        if (next.getMonth() !== (now.getMonth() + offset) % 12) continue;
        if (next.getTime() > now.getTime()) return next;
      }
      return null;
    }
    case "yearly": {
      const time = parseTimeOfDay(schedule.timeOfDay);
      if (!time) return null;
      for (let offset = 0; offset <= 400; offset += 1) {
        const year = now.getFullYear() + offset;
        const next = new Date(year, schedule.month - 1, schedule.dayOfMonth, time.hours, time.minutes);
        if (next.getFullYear() !== year || next.getMonth() !== schedule.month - 1 || next.getDate() !== schedule.dayOfMonth) continue;
        if (next.getTime() > now.getTime()) return next;
      }
      return null;
    }
    case "interval": {
      if (!Number.isInteger(schedule.every) || schedule.every <= 0) return null;
      return new Date(now.getTime() + intervalMs(schedule));
    }
  }
}

export function computeNextFireAtAfter(schedule: ScheduleConfig, scheduledFireAt: Date): Date | null {
  switch (schedule.kind) {
    case "once":
      return null;
    case "daily":
    case "weekdays":
    case "weekly":
    case "monthly":
    case "yearly": {
      // 从这次触发所在日期之后重新按配置排程，不继承夏令时跳时产生的偏移。
      const endOfDay = new Date(scheduledFireAt);
      endOfDay.setHours(23, 59, 59, 999);
      return computeInitialNextFireAt(schedule, endOfDay);
    }
    case "interval": {
      if (!Number.isInteger(schedule.every) || schedule.every <= 0) return null;
      return new Date(scheduledFireAt.getTime() + intervalMs(schedule));
    }
  }
}

export function normalizeOverdueNextFireAt(
  schedule: ScheduleConfig,
  currentNextFireAt: Date,
  now: Date,
): Date | null {
  if (currentNextFireAt.getTime() > now.getTime()) return currentNextFireAt;
  if (schedule.kind === "once") return null;
  if (schedule.kind === "interval") return normalizeOverdueInterval(schedule, currentNextFireAt, now);

  let cursor: Date | null = currentNextFireAt;
  let guard = 0;
  while (cursor && cursor.getTime() <= now.getTime() && guard < 10_000) {
    cursor = computeNextFireAtAfter(schedule, cursor);
    guard += 1;
  }
  return cursor && cursor.getTime() > now.getTime() ? cursor : computeInitialNextFireAt(schedule, now);
}
