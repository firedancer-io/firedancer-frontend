import { expect, describe, it } from "vitest";
import { clamp, max, mean, round, sum, sumBy } from "../mathUtils";

describe("clamp", () => {
  it("clamps to the bounds", () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp(NaN, 0, 10)).toBeNaN();
    expect(clamp(5, 10, 0)).toBe(10);
  });
});

describe("sum", () => {
  it("adds values", () => {
    expect(sum([1, 2, 3.5])).toBe(6.5);
    expect(sum([])).toBe(0);
  });
});

describe("sumBy", () => {
  it("adds mapped values", () => {
    expect(sumBy([{ n: 1 }, { n: 2 }], ({ n }) => n)).toBe(3);
    expect(sumBy([], () => 1)).toBe(0);
  });
});

describe("mean", () => {
  it("averages values", () => {
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    expect(mean([])).toBeNaN();
  });
});

describe("max", () => {
  it("returns the largest value", () => {
    expect(max([3, -1, 7, 2])).toBe(7);
    expect(max([-3, -1])).toBe(-1);
    expect(max([])).toBeUndefined();
  });
});

describe("round", () => {
  it("rounds to precision without float errors", () => {
    expect(round(1.005, 2)).toBe(1.01);
    expect(round(1234.5678, 1)).toBe(1234.6);
    expect(round(1234.5678, -2)).toBe(1200);
    expect(round(2.5, 0)).toBe(3);
    expect(round(-2.5, 0)).toBe(-2);
    expect(round(1.234e-7, 8)).toBe(1.2e-7);
    expect(round(1e21, 2)).toBe(1e21);
    expect(round(Infinity, 2)).toBe(Infinity);
    expect(round(NaN, 2)).toBeNaN();
  });
});
