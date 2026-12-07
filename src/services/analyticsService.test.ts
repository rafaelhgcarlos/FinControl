import { describe, expect, it } from "vitest";
import { FirebaseError } from "firebase/app";
import { isOptionalAnalyticsQueryUnavailable, resolvePeriod } from "./analyticsService";

describe("analytics period helpers", () => {
  it("keeps custom period boundaries normalized", () => {
    const period = resolvePeriod("custom", new Date("2026-08-10T15:00:00Z"), new Date("2026-08-14T08:00:00Z"));

    expect(period.startDate.toISOString()).toBe("2026-08-10T03:00:00.000Z");
    expect(period.endDate.toISOString()).toBe("2026-08-15T02:59:59.999Z");
  });

  it("uses Monday through Sunday in São Paulo across a month boundary", () => {
    const period = resolvePeriod("week", undefined, undefined, new Date("2026-02-02T02:59:59Z"));
    expect(period.startDate.toISOString()).toBe("2026-01-26T03:00:00.000Z");
    expect(period.endDate.toISOString()).toBe("2026-02-02T02:59:59.999Z");
  });

  it("uses the historical São Paulo offset, including the midnight skipped on DST entry", () => {
    const january = resolvePeriod("today", undefined, undefined, new Date("2018-01-31T12:00:00Z"));
    expect(january.startDate.toISOString()).toBe("2018-01-31T02:00:00.000Z");
    expect(january.endDate.toISOString()).toBe("2018-02-01T01:59:59.999Z");
    const november = resolvePeriod("today", undefined, undefined, new Date("2018-11-04T12:00:00Z"));
    expect(november.startDate.toISOString()).toBe("2018-11-04T03:00:00.000Z");
    expect(november.endDate.toISOString()).toBe("2018-11-05T01:59:59.999Z");
  });

  it("uses the complete civil month", () => {
    const period = resolvePeriod("month");
    expect(period.startDate.toISOString()).toMatch(/-01T03:00:00\.000Z$/);
    expect(period.endDate.toISOString()).toMatch(/-01T02:59:59\.999Z$/);
  });

  it("falls back while optional analytics indexes are unavailable", () => {
    expect(isOptionalAnalyticsQueryUnavailable(new FirebaseError("firestore/failed-precondition", "Index is building"))).toBe(true);
    expect(isOptionalAnalyticsQueryUnavailable(new FirebaseError("firestore/permission-denied", "Rules not deployed"))).toBe(true);
    expect(isOptionalAnalyticsQueryUnavailable(new FirebaseError("firestore/unavailable", "Offline"))).toBe(false);
  });
});
