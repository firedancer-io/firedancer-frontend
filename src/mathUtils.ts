import { nsPerMs } from "./consts";

export function logRatio(a: number, b: number, base = Math.E) {
  if (b === 0) return Infinity;
  if (a === 0) return 0;

  if (a <= 0 || b <= 0) {
    console.error(a, b);
    console.error("Logarithms are only defined for positive numbers.");
  }

  if (base === Math.E) {
    return Math.log(a) - Math.log(b);
  } else {
    return Math.log(a) / Math.log(base) - Math.log(b) / Math.log(base);
  }
}

export function logBase(value: number, base = Math.E) {
  if (base === Math.E) return Math.log(value);
  return Math.log(value) / Math.log(base);
}

export function logRatio2(a: number, b: number, base = Math.E) {
  if (a === 0 || b === 0) {
    return 0;
  }
  if (a <= 0 || b <= 0) {
    console.error(a, b);
    console.error("Logarithms are only defined for positive numbers.");
  }

  return logBase(a, base) / logBase(b, base);
}

export function safeDivide(a: number, b: number) {
  if (Math.trunc(a) !== a) {
    let count = 0;
    while (Math.trunc(a) !== a) {
      a *= 10;
      count++;
    }
    return a / (Math.pow(10, count) * b);
  } else {
    return a / b;
  }
}

export function clampNonZeroValue(value: number, lower: number, upper: number) {
  if (value === 0) return 0;
  return clamp(value, lower, upper);
}

export function bigIntMin(first: bigint, ...rest: bigint[]): bigint {
  let min = first;
  for (const value of rest) if (value < min) min = value;
  return min;
}

export function bigIntMax(first: bigint, ...rest: bigint[]): bigint {
  let max = first;
  for (const value of rest) if (value > max) max = value;
  return max;
}

/**
 * Convert ms timestamp to ns timestamp while keeping as much
 * precision as possible
 */
export function convertToNsTimestamp(msTimestamp: number): bigint {
  const wholeMs = Math.trunc(msTimestamp);
  const fracNs = Math.round((msTimestamp - wholeMs) * nsPerMs);
  return BigInt(wholeMs) * BigInt(nsPerMs) + BigInt(fracNs);
}

export function clamp(value: number, lower: number, upper: number) {
  return Math.max(Math.min(value, upper), lower);
}

export function sum(values: readonly number[]) {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

export function sumBy<T>(items: readonly T[], getValue: (item: T) => number) {
  let total = 0;
  for (const item of items) total += getValue(item);
  return total;
}

export function mean(values: readonly number[]) {
  return sum(values) / values.length;
}

export function max(values: readonly number[]): number | undefined {
  let result: number | undefined;
  for (const value of values) {
    if (result === undefined || value > result) result = value;
  }
  return result;
}

/** Shifts by exponent instead of multiplying to avoid float errors */
export function round(value: number, precision: number) {
  if (!precision || !Number.isFinite(value)) return Math.round(value);

  const [mantissa, exponent = "0"] = `${value}e`.split("e");
  const rounded = Math.round(
    Number(`${mantissa}e${Number(exponent) + precision}`),
  );
  const [roundedMantissa, roundedExponent = "0"] = `${rounded}e`.split("e");
  return Number(`${roundedMantissa}e${Number(roundedExponent) - precision}`);
}
