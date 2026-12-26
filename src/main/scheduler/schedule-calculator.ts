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

function hasDayOfMonth(year: number, monthIndex: number, day: number): boolean {
  // 只校验日历日期，避免本地跳时跨过午夜后误判为无效日期。
  return Number.isInteger(day) && day >= 1 && day <= new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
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
        // 按配置日期匹配星期，跳时后的实际触发时刻可能已经是次日。
        const weekday = (now.getDay() + offset) % 7;
        if (schedule.kind === "weekdays" && (weekday === 0 || weekday === 6)) continue;
        if (schedule.kind === "weekly" && weekday !== schedule.dayOfWeek) continue;
        const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, time.hours, time.minutes);
        if (next.getTime() > now.getTime()) return next;
      }
      return null;
    }
    case "monthly": {
      const time = parseTimeOfDay(schedule.timeOfDay);
      if (!time) return null;
      for (let offset = 0; offset <= 1200; offset += 1) {
        const monthIndex = now.getMonth() + offset;
        if (!hasDayOfMonth(now.getFullYear(), monthIndex, schedule.dayOfMonth)) continue;
        const next = new Date(now.getFullYear(), monthIndex, schedule.dayOfMonth, time.hours, time.minutes);
        if (next.getTime() > now.getTime()) return next;
      }
      return null;
    }
    case "yearly": {
      const time = parseTimeOfDay(schedule.timeOfDay);
      if (!time || !Number.isInteger(schedule.month) || schedule.month < 1 || schedule.month > 12) return null;
      for (let offset = 0; offset <= 400; offset += 1) {
        const year = now.getFullYear() + offset;
        if (!hasDayOfMonth(year, schedule.month - 1, schedule.dayOfMonth)) continue;
        const next = new Date(year, schedule.month - 1, schedule.dayOfMonth, time.hours, time.minutes);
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
      // 按本地配置寻找严格晚于本次触发的候选。跳时可能让前一天的任务落到次日凌晨。
      return computeInitialNextFireAt(schedule, scheduledFireAt);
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
