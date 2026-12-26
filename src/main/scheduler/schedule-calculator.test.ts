import { describe, expect, it, vi } from "vitest";
import {
  computeInitialNextFireAt,
  computeNextFireAtAfter,
  normalizeOverdueNextFireAt,
} from "./schedule-calculator";
import type { ScheduleConfig } from "./types";

const iso = (value: Date | null): string | null => value ? value.toISOString() : null;

describe("schedule calculator", () => {
  it("uses the once runAt when it is in the future", () => {
    const now = new Date("2026-06-22T08:00:00.000Z");
    const schedule: ScheduleConfig = { kind: "once", runAt: "2026-06-22T09:00:00.000Z" };
    expect(iso(computeInitialNextFireAt(schedule, now))).toBe("2026-06-22T09:00:00.000Z");
  });

  it("returns null for once runAt in the past", () => {
    const now = new Date("2026-06-22T10:00:00.000Z");
    const schedule: ScheduleConfig = { kind: "once", runAt: "2026-06-22T09:00:00.000Z" };
    expect(computeInitialNextFireAt(schedule, now)).toBeNull();
  });

  it("computes daily today when time has not passed", () => {
    const now = new Date(2026, 5, 22, 7, 30, 0, 0);
    const next = computeInitialNextFireAt({ kind: "daily", timeOfDay: "08:00" }, now);
    expect(next?.getFullYear()).toBe(2026);
    expect(next?.getMonth()).toBe(5);
    expect(next?.getDate()).toBe(22);
    expect(next?.getHours()).toBe(8);
    expect(next?.getMinutes()).toBe(0);
  });

  it("computes daily tomorrow when time has passed", () => {
    const now = new Date(2026, 5, 22, 8, 30, 0, 0);
    const next = computeInitialNextFireAt({ kind: "daily", timeOfDay: "08:00" }, now);
    expect(next?.getDate()).toBe(23);
    expect(next?.getHours()).toBe(8);
  });

  it("computes weekly next matching weekday", () => {
    const monday = new Date(2026, 5, 22, 7, 0, 0, 0);
    expect(monday.getDay()).toBe(1);
    const next = computeInitialNextFireAt({ kind: "weekly", dayOfWeek: 3, timeOfDay: "09:30" }, monday);
    expect(next?.getDate()).toBe(24);
    expect(next?.getDay()).toBe(3);
    expect(next?.getHours()).toBe(9);
    expect(next?.getMinutes()).toBe(30);
  });

  it("computes weekdays without firing on a weekend", () => {
    const friday = new Date(2026, 5, 26, 18, 0, 0, 0);
    const next = computeInitialNextFireAt({ kind: "weekdays", timeOfDay: "09:00" }, friday);
    expect(next?.getDay()).toBe(1);
    expect(next?.getDate()).toBe(29);
    expect(next?.getHours()).toBe(9);
  });

  it("computes monthly and yearly calendar schedules", () => {
    const now = new Date(2026, 0, 20, 12, 0, 0, 0);
    const monthly = computeInitialNextFireAt({ kind: "monthly", dayOfMonth: 15, timeOfDay: "08:30" }, now);
    const yearly = computeInitialNextFireAt({ kind: "yearly", month: 3, dayOfMonth: 1, timeOfDay: "10:00" }, now);
    expect(monthly?.getMonth()).toBe(1);
    expect(monthly?.getDate()).toBe(15);
    expect(yearly?.getMonth()).toBe(2);
    expect(yearly?.getDate()).toBe(1);
  });

  it("restores the configured wall clock after the spring-forward gap", () => {
    vi.stubEnv("TZ", "America/New_York");
    try {
      const daily: ScheduleConfig = { kind: "daily", timeOfDay: "02:30" };
      const gapDay = computeNextFireAtAfter(daily, new Date(2026, 2, 7, 2, 30))!;
      expect(iso(gapDay)).toBe("2026-03-08T07:30:00.000Z");
      const monday = "2026-03-09T06:30:00.000Z";
      expect(iso(computeNextFireAtAfter(daily, gapDay))).toBe(monday);
      expect(iso(computeInitialNextFireAt(daily, gapDay))).toBe(monday);
      expect(iso(normalizeOverdueNextFireAt(daily, gapDay, new Date(2026, 2, 9, 2, 35))))
        .toBe("2026-03-10T06:30:00.000Z");
      expect(iso(computeInitialNextFireAt({ kind: "weekdays", timeOfDay: "02:30" }, gapDay))).toBe(monday);
      const weekly: ScheduleConfig = { kind: "weekly", dayOfWeek: 0, timeOfDay: "02:30" };
      expect(iso(computeNextFireAtAfter(weekly, gapDay))).toBe("2026-03-15T06:30:00.000Z");
      const monthly: ScheduleConfig = { kind: "monthly", dayOfMonth: 8, timeOfDay: "02:30" };
      expect(iso(computeNextFireAtAfter(monthly, gapDay))).toBe("2026-04-08T06:30:00.000Z");
      const yearly: ScheduleConfig = { kind: "yearly", month: 3, dayOfMonth: 8, timeOfDay: "02:30" };
      expect(iso(computeNextFireAtAfter(yearly, gapDay))).toBe("2027-03-08T07:30:00.000Z");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(["00:00", "00:30"])("does not skip %s after a jump from 23:00 to midnight", (timeOfDay) => {
    vi.stubEnv("TZ", "America/Nuuk");
    try {
      const daily: ScheduleConfig = { kind: "daily", timeOfDay };
      const prev = new Date(`2026-03-28T${timeOfDay}:00-02:00`);
      const expected = `2026-03-29T01:${timeOfDay.slice(-2)}:00.000Z`;
      expect(iso(computeNextFireAtAfter(daily, prev))).toBe(expected);
      expect(iso(normalizeOverdueNextFireAt(daily, prev, new Date(2026, 2, 28, 22, 55)))).toBe(expected);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("matches the configured weekday before a gap shifts Saturday's run into Sunday", () => {
    vi.stubEnv("TZ", "America/Nuuk");
    try {
      const saturday: ScheduleConfig = { kind: "weekly", dayOfWeek: 6, timeOfDay: "23:30" };
      const previous = new Date(2026, 2, 21, 23, 30);
      const shifted = computeNextFireAtAfter(saturday, previous)!;
      expect(iso(shifted)).toBe("2026-03-29T01:30:00.000Z");
      expect(iso(computeNextFireAtAfter(saturday, shifted))).toBe("2026-04-05T00:30:00.000Z");
      expect(iso(normalizeOverdueNextFireAt(saturday, previous, new Date(2026, 2, 28, 22, 55))))
        .toBe("2026-03-29T01:30:00.000Z");
      const sunday: ScheduleConfig = { ...saturday, dayOfWeek: 0 };
      expect(iso(computeInitialNextFireAt(sunday, new Date(2026, 2, 28, 22, 55))))
        .toBe("2026-03-30T00:30:00.000Z");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps a valid annual date when a gap shifts the configured time past midnight", () => {
    vi.stubEnv("TZ", "America/Nuuk");
    try {
      const yearly: ScheduleConfig = { kind: "yearly", month: 3, dayOfMonth: 28, timeOfDay: "23:30" };
      const shifted = computeNextFireAtAfter(yearly, new Date(2025, 2, 28, 23, 30))!;
      expect(iso(shifted)).toBe("2026-03-29T01:30:00.000Z");
      expect(iso(computeNextFireAtAfter(yearly, shifted))).toBe("2027-03-29T00:30:00.000Z");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("skips invalid calendar dates before assigning the configured time", () => {
    const now = new Date(2026, 0, 31, 10);
    const monthly: ScheduleConfig = { kind: "monthly", dayOfMonth: 31, timeOfDay: "09:00" };
    const leapDay: ScheduleConfig = { kind: "yearly", month: 2, dayOfMonth: 29, timeOfDay: "09:00" };
    expect(computeInitialNextFireAt(monthly, now)).toEqual(new Date(2026, 2, 31, 9));
    expect(computeInitialNextFireAt(leapDay, now)).toEqual(new Date(2028, 1, 29, 9));
  });

  it("keeps the normal evening run after the previous run shifted past midnight", () => {
    vi.stubEnv("TZ", "America/Nuuk");
    try {
      const daily: ScheduleConfig = { kind: "daily", timeOfDay: "23:30" };
      const shifted = computeNextFireAtAfter(daily, new Date(2026, 2, 27, 23, 30))!;
      expect(iso(shifted)).toBe("2026-03-29T01:30:00.000Z");
      expect(iso(computeNextFireAtAfter(daily, shifted))).toBe("2026-03-30T00:30:00.000Z");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("uses scheduledFireAt as interval baseline to avoid drift", () => {
    const scheduledFireAt = new Date("2026-06-22T08:00:00.000Z");
    const schedule: ScheduleConfig = { kind: "interval", every: 1, unit: "hours" };
    expect(iso(computeNextFireAtAfter(schedule, scheduledFireAt))).toBe("2026-06-22T09:00:00.000Z");
  });

  it("normalizes overdue interval by rolling forward without backfilling", () => {
    const now = new Date("2026-06-22T12:15:00.000Z");
    const overdue = new Date("2026-06-22T08:00:00.000Z");
    const schedule: ScheduleConfig = { kind: "interval", every: 1, unit: "hours" };
    expect(iso(normalizeOverdueNextFireAt(schedule, overdue, now))).toBe("2026-06-22T13:00:00.000Z");
  });

  it("normalizes very old minute intervals without returning a still-overdue time", () => {
    const now = new Date("2026-06-22T12:00:00.000Z");
    const overdue = new Date("2025-01-01T00:00:00.000Z");
    const schedule: ScheduleConfig = { kind: "interval", every: 1, unit: "minutes" };
    const next = normalizeOverdueNextFireAt(schedule, overdue, now);
    expect(next?.getTime()).toBeGreaterThan(now.getTime());
    expect(iso(next)).toBe("2026-06-22T12:01:00.000Z");
  });
});
