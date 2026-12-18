import { expect, describe, it, vi, afterEach } from "vitest";
import {
  countBy,
  formatSIBytes,
  formatTimeNanos,
  getDurationText,
  groupBy,
  isEqual,
  kebabCase,
  omit,
  partition,
  shuffle,
  sortBy,
  sortedIndex,
  startCase,
  throttle,
  uniqueId,
} from "../utils";
import { Duration } from "luxon";

describe("formatSIBytes", () => {
  describe("auto unit selection", () => {
    it("returns 0 with unit B for zero bytes (noDecimalForZero default)", () => {
      expect(formatSIBytes(0)).toEqual({ value: "0", unit: "B" });
    });

    it("returns zero with decimal when noDecimalForZero is false", () => {
      expect(formatSIBytes(0, 1, undefined, false)).toEqual({
        value: "0.0",
        unit: "B",
      });
    });

    it("formats bytes below 1000 as B", () => {
      expect(formatSIBytes(500)).toEqual({ value: "500.0", unit: "B" });
    });

    it("formats value at threshold boundary (999) as B", () => {
      expect(formatSIBytes(999)).toEqual({ value: "999.0", unit: "B" });
    });

    it("formats value at 1_000 as kB", () => {
      expect(formatSIBytes(1_000)).toEqual({ value: "1.0", unit: "kB" });
    });

    it("formats bytes in kB range", () => {
      expect(formatSIBytes(1_500)).toEqual({ value: "1.5", unit: "kB" });
    });

    it("formats value at 1_000_000 as MB", () => {
      expect(formatSIBytes(1_000_000)).toEqual({ value: "1.0", unit: "MB" });
    });

    it("formats bytes in MB range", () => {
      expect(formatSIBytes(2_500_000)).toEqual({ value: "2.5", unit: "MB" });
    });

    it("formats value at 1_000_000_000 as GB", () => {
      expect(formatSIBytes(1_000_000_000)).toEqual({
        value: "1.0",
        unit: "GB",
      });
    });

    it("formats bytes in GB range", () => {
      expect(formatSIBytes(3_200_000_000)).toEqual({
        value: "3.2",
        unit: "GB",
      });
    });

    it("formats value at 1_000_000_000_000 as TB", () => {
      expect(formatSIBytes(1_000_000_000_000)).toEqual({
        value: "1.0",
        unit: "TB",
      });
    });

    it("formats bytes in TB range", () => {
      expect(formatSIBytes(4_200_000_000_000)).toEqual({
        value: "4.2",
        unit: "TB",
      });
    });

    it("formats very large values in TB", () => {
      expect(formatSIBytes(1_000_000_000_000_000)).toEqual({
        value: "1000.0",
        unit: "TB",
      });
    });
  });

  describe("explicit unit override", () => {
    it("forces B unit regardless of magnitude", () => {
      expect(formatSIBytes(1_000_000, 1, "B")).toEqual({
        value: "1000000.0",
        unit: "B",
      });
    });

    it("forces kB unit regardless of magnitude", () => {
      expect(formatSIBytes(1_000_000, 1, "kB")).toEqual({
        value: "1000.0",
        unit: "kB",
      });
    });

    it("forces MB unit for small value", () => {
      expect(formatSIBytes(500, 4, "MB")).toEqual({
        value: "0.0005",
        unit: "MB",
      });
    });

    it("forces GB unit for small value", () => {
      expect(formatSIBytes(500, 7, "GB")).toEqual({
        value: "0.0000005",
        unit: "GB",
      });
    });

    it("returns zero with forced unit when bytes is 0 and noDecimalForZero is true", () => {
      expect(formatSIBytes(0, 1, "MB")).toEqual({ value: "0", unit: "MB" });
    });

    it("returns zero with forced unit and decimal when noDecimalForZero is false", () => {
      expect(formatSIBytes(0, 1, "MB", false)).toEqual({
        value: "0.0",
        unit: "MB",
      });
    });
  });

  describe("precision", () => {
    it("uses default precision of 1", () => {
      expect(formatSIBytes(1_500)).toEqual({ value: "1.5", unit: "kB" });
    });

    it("uses precision 0 (no decimal)", () => {
      expect(formatSIBytes(1_500, 0)).toEqual({ value: "2", unit: "kB" });
    });

    it("uses precision 2", () => {
      expect(formatSIBytes(1_234, 2)).toEqual({ value: "1.23", unit: "kB" });
    });

    it("uses precision 3", () => {
      expect(formatSIBytes(1_234_567, 3)).toEqual({
        value: "1.235",
        unit: "MB",
      });
    });
  });
});

describe("getDurationText", () => {
  it("shows Never if duration is not defined", () => {
    expect(getDurationText(undefined)).toEqual("Never");
  });

  it("shows 0s if duration is exactly 0", () => {
    expect(getDurationText(Duration.fromObject({ millisecond: 0 }))).toEqual(
      "0s",
    );
  });

  it("shows 1s if duration is less than a second but not 0", () => {
    expect(getDurationText(Duration.fromObject({ millisecond: 999 }))).toEqual(
      "1s",
    );
  });

  it("shows 1m if duration is less than a minute but not 0 with omitSeconds", () => {
    expect(
      getDurationText(Duration.fromObject({ millisecond: 59999 }), {
        omitSeconds: true,
      }),
    ).toEqual("1m");
    expect(
      getDurationText(Duration.fromObject({ millisecond: 999 }), {
        omitSeconds: true,
      }),
    ).toEqual("1m");
  });

  it("shows full duration", () => {
    expect(
      getDurationText(
        Duration.fromObject({
          years: 1,
          months: 2,
          weeks: 3,
          days: 20,
          hours: 13,
          minutes: 4,
          seconds: 52,
        }),
      ),
    ).toEqual("1y 2m 3w 20d 13h 4m 52s");
  });

  it("shows full duration, omitting zero values", () => {
    expect(
      getDurationText(
        Duration.fromObject({
          years: 1,
          months: 2,
          weeks: 0,
          days: 20,
          hours: 0,
          minutes: 4,
          seconds: 0,
        }),
      ),
    ).toEqual("1y 2m 20d 4m");
  });

  it("shows duration without seconds", () => {
    expect(
      getDurationText(
        Duration.fromObject({
          years: 1,
          months: 2,
          weeks: 3,
          days: 20,
          hours: 13,
          minutes: 4,
          seconds: 52,
        }),
        {
          omitSeconds: true,
        },
      ),
    ).toEqual("1y 2m 3w 20d 13h 4m");
  });

  describe("showTwoSignificantUnits", () => {
    it("shows the two most significant units", () => {
      expect(
        getDurationText(
          Duration.fromObject({
            years: 1,
            months: 2,
            weeks: 3,
            days: 20,
            hours: 13,
            minutes: 4,
            seconds: 52,
          }),
          {
            showOnlyTwoSignificantUnits: true,
          },
        ),
      ).toEqual("1y 2m");

      expect(
        getDurationText(
          Duration.fromObject({
            years: 0,
            months: 0,
            weeks: 3,
            days: 20,
            hours: 13,
            minutes: 4,
            seconds: 52,
          }),
          {
            showOnlyTwoSignificantUnits: true,
          },
        ),
      ).toEqual("3w 20d");
    });

    it("shows zero second most significant unit value", () => {
      expect(
        getDurationText(
          Duration.fromObject({
            years: 0,
            months: 2,
            weeks: 0,
            days: 20,
            hours: 13,
            minutes: 4,
            seconds: 52,
          }),
          {
            showOnlyTwoSignificantUnits: true,
          },
        ),
      ).toEqual("2m 0w");
    });

    it("shows only seconds if duration is less than a minute", () => {
      expect(
        getDurationText(
          Duration.fromObject({
            years: 0,
            months: 0,
            weeks: 0,
            days: 0,
            hours: 0,
            minutes: 0,
            seconds: 52,
          }),
          {
            showOnlyTwoSignificantUnits: false,
          },
        ),
      ).toEqual("52s");
    });
  });
});

describe("formatTimeNanos", () => {
  it("formats times correctly", () => {
    expect(formatTimeNanos(1764892025356640223n)).toEqual({
      inMillis: "Dec 4, 05:47:05.356 PM CST",
      inNanos: "Dec 4, 05:47:05.356640223 PM CST",
    });
  });

  it("zero prefixes nanos correctly", () => {
    expect(formatTimeNanos(1764921600000000123n)).toEqual({
      inMillis: "Dec 5, 02:00:00.000 AM CST",
      inNanos: "Dec 5, 02:00:00.000000123 AM CST",
    });
  });

  it("custom format options", () => {
    expect(
      formatTimeNanos(1764892025356640223n, {
        timezone: "local",
        showTimezoneName: false,
      }),
    ).toEqual({
      inMillis: "Dec 4, 05:47:05.356 PM",
      inNanos: "Dec 4, 05:47:05.356640223 PM",
    });

    expect(
      formatTimeNanos(1764892025356640223n, {
        timezone: "utc",
        showTimezoneName: true,
      }),
    ).toEqual({
      inMillis: "Dec 4, 11:47:05.356 PM UTC",
      inNanos: "Dec 4, 11:47:05.356640223 PM UTC",
    });
  });
});

describe("throttle", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(options?: Parameters<typeof throttle>[2]) {
    vi.useFakeTimers({ now: 0 });
    const calls: [number, number][] = [];
    const throttled = throttle(
      (x: number) => calls.push([Date.now(), x]),
      100,
      options,
    );
    return { calls, throttled };
  }

  it("calls immediately, then once at the end of the window with the latest args", () => {
    const { calls, throttled } = setup();
    throttled(1);
    throttled(2);
    vi.advanceTimersByTime(50);
    throttled(3);
    vi.advanceTimersByTime(500);
    expect(calls).toEqual([
      [0, 1],
      [100, 3],
    ]);
  });

  it("starts a new window after a trailing call", () => {
    const { calls, throttled } = setup();
    throttled(1);
    throttled(2);
    vi.advanceTimersByTime(100);
    throttled(3);
    vi.advanceTimersByTime(500);
    expect(calls).toEqual([
      [0, 1],
      [100, 2],
      [200, 3],
    ]);
  });

  it("calls immediately again once a window passes with no calls", () => {
    const { calls, throttled } = setup();
    throttled(1);
    vi.advanceTimersByTime(150);
    throttled(2);
    expect(calls).toEqual([
      [0, 1],
      [150, 2],
    ]);
  });

  it("never calls more than once per wait", () => {
    const { calls, throttled } = setup();
    for (let i = 0; i < 100; i++) {
      throttled(i);
      vi.advanceTimersByTime(7);
    }
    vi.advanceTimersByTime(500);
    for (let i = 1; i < calls.length; i++) {
      expect(calls[i][0] - calls[i - 1][0]).toBeGreaterThanOrEqual(100);
    }
    expect(calls.at(-1)?.[1]).toBe(99);
  });

  it("only calls at the end of the window without leading", () => {
    const { calls, throttled } = setup({ leading: false });
    throttled(1);
    throttled(2);
    vi.advanceTimersByTime(500);
    expect(calls).toEqual([[100, 2]]);
  });

  it("drops calls within the window without trailing", () => {
    const { calls, throttled } = setup({ trailing: false });
    throttled(1);
    throttled(2);
    vi.advanceTimersByTime(150);
    throttled(3);
    vi.advanceTimersByTime(500);
    expect(calls).toEqual([
      [0, 1],
      [150, 3],
    ]);
  });

  it("queues a call made from inside the trailing callback", () => {
    vi.useFakeTimers({ now: 0 });
    const calls: [number, string][] = [];
    const throttled = throttle((x: string) => {
      calls.push([Date.now(), x]);
      if (x === "b") throttled("reentrant");
    }, 100);
    throttled("a");
    throttled("b");
    vi.advanceTimersByTime(500);
    expect(calls).toEqual([
      [0, "a"],
      [100, "b"],
      [200, "reentrant"],
    ]);
  });

  it("cancel from inside the trailing callback drops the next window", () => {
    vi.useFakeTimers({ now: 0 });
    const calls: [number, string][] = [];
    const throttled = throttle((x: string) => {
      calls.push([Date.now(), x]);
      if (x === "b") throttled.cancel();
    }, 100);
    throttled("a");
    throttled("b");
    vi.advanceTimersByTime(110);
    throttled("c");
    expect(calls).toEqual([
      [0, "a"],
      [100, "b"],
      [110, "c"],
    ]);
  });

  it("cancel drops the pending call and resets the window", () => {
    const { calls, throttled } = setup();
    throttled(1);
    throttled(2);
    throttled.cancel();
    vi.advanceTimersByTime(500);
    throttled(3);
    expect(calls).toEqual([
      [0, 1],
      [500, 3],
    ]);
  });
});

describe("isEqual", () => {
  it("compares primitives", () => {
    expect(isEqual(1, 1)).toBe(true);
    expect(isEqual(1, "1")).toBe(false);
    expect(isEqual(NaN, NaN)).toBe(true);
    expect(isEqual(0, -0)).toBe(true);
    expect(isEqual(1n, 1n)).toBe(true);
    expect(isEqual(null, undefined)).toBe(false);
  });

  it("compares nested arrays and objects", () => {
    expect(isEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(isEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] })).toBe(false);
    expect(isEqual([1, 2], [1, 2, 3])).toBe(false);
    expect(isEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(isEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(isEqual([], {})).toBe(false);
  });

  it("compares Set members and Map keys deeply", () => {
    expect(isEqual(new Set([{ id: 1 }]), new Set([{ id: 1 }]))).toBe(true);
    expect(isEqual(new Set([{ id: 1 }]), new Set([{ id: 2 }]))).toBe(false);
    expect(
      isEqual(new Set([{ x: 1 }, { x: 1 }]), new Set([{ x: 1 }, { y: 2 }])),
    ).toBe(false);
    expect(
      isEqual(new Map([[{ k: 1 }, "a"]]), new Map([[{ k: 1 }, "a"]])),
    ).toBe(true);
    expect(
      isEqual(new Map([[{ k: 1 }, "a"]]), new Map([[{ k: 1 }, "b"]])),
    ).toBe(false);
    expect(
      isEqual(
        new Map([
          ["a", 1],
          ["b", 2],
        ]),
        new Map([
          ["b", 2],
          ["a", 1],
        ]),
      ),
    ).toBe(true);
  });

  it("compares typed arrays, Maps, Sets and Dates", () => {
    expect(isEqual(new Float64Array([1, 2]), new Float64Array([1, 2]))).toBe(
      true,
    );
    expect(isEqual(new Float64Array([1, 2]), new Float32Array([1, 2]))).toBe(
      false,
    );
    expect(
      isEqual(new Map([["a", { b: 1 }]]), new Map([["a", { b: 1 }]])),
    ).toBe(true);
    expect(isEqual(new Map([["a", 1]]), new Map([["a", 2]]))).toBe(false);
    expect(isEqual(new Set([1, 2]), new Set([2, 1]))).toBe(true);
    expect(isEqual(new Set([1, 2]), new Set([1, 3]))).toBe(false);
    expect(isEqual(new Date(1), new Date(1))).toBe(true);
    expect(isEqual(new Date(1), new Date(2))).toBe(false);
  });
});

describe("groupBy", () => {
  it("handles keys that exist on Object.prototype", () => {
    expect(groupBy(["constructor", "toString", "__proto__"])).toEqual({
      constructor: ["constructor"],
      toString: ["toString"],
      ["__proto__"]: ["__proto__"],
    });
  });

  it("groups by the value itself by default", () => {
    expect(groupBy([1, 2, 1, 3])).toEqual({ 1: [1, 1], 2: [2], 3: [3] });
  });

  it("groups by key, keeping order", () => {
    const items = [
      { label: "a", i: 0 },
      { label: "b", i: 1 },
      { label: "a", i: 2 },
    ];
    expect(groupBy(items, ({ label }) => label)).toEqual({
      a: [items[0], items[2]],
      b: [items[1]],
    });
  });
});

describe("countBy", () => {
  it("counts by key", () => {
    expect(countBy(["a", "b", "a"], (s) => s)).toEqual({ a: 2, b: 1 });
    expect(countBy([], (s) => s)).toEqual({});
    expect(countBy(undefined, (s: string) => s)).toEqual({});
    expect(countBy(["constructor", "constructor"], (s) => s)).toEqual({
      constructor: 2,
    });
  });
});

describe("sortBy", () => {
  it("sorts a copy by key, stable for ties", () => {
    const items = [
      { k: 2, i: 0 },
      { k: 1, i: 1 },
      { k: 2, i: 2 },
      { k: 0, i: 3 },
    ];
    expect(sortBy(items, ({ k }) => k).map(({ i }) => i)).toEqual([3, 1, 0, 2]);
    expect(items.map(({ i }) => i)).toEqual([0, 1, 2, 3]);
  });

  it("sorts strings", () => {
    expect(sortBy(["b", "c", "a"], (s) => s)).toEqual(["a", "b", "c"]);
  });
});

describe("partition", () => {
  it("splits into passing and failing, keeping order", () => {
    expect(partition([1, 2, 3, 4, 5], (n) => n % 2 === 1)).toEqual([
      [1, 3, 5],
      [2, 4],
    ]);
  });
});

describe("shuffle", () => {
  it("returns a permutation without mutating the input", () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    const shuffled = shuffle(items);
    expect(shuffled).not.toBe(items);
    expect([...shuffled].sort()).toEqual(items);
    expect(items).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe("sortedIndex", () => {
  it("returns the lowest insert index", () => {
    expect(sortedIndex([], 1)).toBe(0);
    expect(sortedIndex([1, 3, 3, 5], 3)).toBe(1);
    expect(sortedIndex([1, 3, 3, 5], 4)).toBe(3);
    expect(sortedIndex([1, 3, 3, 5], 0)).toBe(0);
    expect(sortedIndex([1, 3, 3, 5], 6)).toBe(4);
  });
});

describe("omit", () => {
  it("returns a copy without the keys", () => {
    const obj = { a: 1, b: 2, c: 3 };
    expect(omit(obj, "b", "c")).toEqual({ a: 1 });
    expect(obj).toEqual({ a: 1, b: 2, c: 3 });
  });
});

describe("startCase", () => {
  it("converts snake_case", () => {
    expect(startCase("not_started")).toBe("Not Started");
    expect(startCase("repair_outpacing")).toBe("Repair Outpacing");
    expect(startCase("voting")).toBe("Voting");
    expect(startCase(undefined)).toBe("");
  });
});

describe("kebabCase", () => {
  it("converts camelCase, splitting acronyms and digits", () => {
    expect(kebabCase("failureColor")).toBe("failure-color");
    expect(kebabCase("replayYAxisLabelBackgroundColor")).toBe(
      "replay-y-axis-label-background-color",
    );
    expect(kebabCase("chartColor10")).toBe("chart-color-10");
    expect(kebabCase("tileIDColor")).toBe("tile-id-color");
  });
});

describe("uniqueId", () => {
  it("returns increasing ids", () => {
    const first = Number(uniqueId());
    expect(Number(uniqueId())).toBe(first + 1);
    expect(uniqueId("id_")).toBe(`id_${first + 2}`);
  });
});
