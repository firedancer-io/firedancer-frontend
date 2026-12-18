import type { Duration } from "luxon";
import { DateTime } from "luxon";
import type {
  Cluster,
  Epoch,
  Peer,
  PeerUpdateInfo,
  SlotPublish,
  SlotTransactions,
} from "./api/types";
import { lamportsPerSol, slotsPerLeader } from "./consts";
import {
  clusterMainnetBetaColor,
  clusterTestnetColor,
  clusterDevelopmentColor,
  clusterDevnetColor,
  clusterPythnetColor,
  clusterPythtestColor,
  clusterUnknownColor,
} from "./colors";
import memoize from "micro-memoize";

export function getLeaderSlots(epoch: Epoch, pubkey: string) {
  return epoch.leader_slots.reduce<number[]>((leaderSlots, pubkeyIndex, i) => {
    if (epoch.staked_pubkeys[pubkeyIndex] === pubkey)
      leaderSlots.push(i * slotsPerLeader + epoch.start_slot);
    return leaderSlots;
  }, []);
}

export function getSlotGroupLeader(slot: number) {
  return slot - (slot % slotsPerLeader);
}

export function areInSameGroup(slotA: number, slotB: number) {
  return getSlotGroupLeader(slotA) === getSlotGroupLeader(slotB);
}

const descendingUnits = [
  { unit: "years", suffix: "y" },
  { unit: "months", suffix: "m" },
  { unit: "weeks", suffix: "w" },
  { unit: "days", suffix: "d" },
  { unit: "hours", suffix: "h" },
  { unit: "minutes", suffix: "m" },
  { unit: "seconds", suffix: "s" },
] as const;

export interface DurationOptions {
  showOnlyTwoSignificantUnits?: boolean;
  omitSeconds?: boolean;
}

function getUnitValues(
  duration: Duration,
  options?: DurationOptions,
): [number, string][] {
  if (options?.showOnlyTwoSignificantUnits) {
    const units = options.omitSeconds
      ? descendingUnits.filter(({ unit }) => unit !== "seconds")
      : descendingUnits;
    const firstUnitIndex = units.findIndex(({ unit }) => !!duration[unit]);
    return units
      .slice(firstUnitIndex, firstUnitIndex + 2)
      .map(({ unit, suffix }) => [duration[unit], suffix]);
  }

  return descendingUnits
    .filter(({ unit }) => {
      if (options?.omitSeconds && unit === "seconds") return false;

      // drop zero values
      return !!duration[unit];
    })
    .map(({ unit, suffix }) => [duration[unit], suffix]);
}

export function getDurationValues(
  duration?: Duration,
  options?: DurationOptions,
): [number, string][] | undefined {
  if (!duration) return;

  if (duration.toMillis() === 0) return [[0, "s"]];

  const units = getUnitValues(duration, options);
  if (units.length) return units;
  return options?.omitSeconds ? [[1, "m"]] : [[1, "s"]];
}

export function getDurationText(
  duration?: Duration,
  options?: DurationOptions,
) {
  const values = getDurationValues(duration, options);
  if (!values) return "Never";

  return values.map(([val, suffix]) => `${val}${suffix}`).join(" ");
}

export function getTimeTillText(
  duration?: Duration,
  options: { showSeconds: boolean } = { showSeconds: true },
) {
  if (!duration) return "Never";

  if (duration.toMillis() < 0) return "0s";

  let text = "";

  if (duration.years) {
    if (text) text += " ";
    text += `${duration.years}y`;
  }

  if (duration.months) {
    if (text) text += " ";
    text += `${duration.months}m`;
  }

  if (duration.weeks) {
    if (text) text += " ";
    text += `${duration.weeks}w`;
  }

  if (duration.days) {
    if (text) text += " ";
    text += `${duration.days}d`;
  }

  if (duration.hours) {
    if (text) text += " ";
    text += `${duration.hours}h`;
  }

  if (duration.minutes) {
    if (text) text += " ";
    text += `${duration.minutes}m`;
  }

  if (duration.seconds && options.showSeconds) {
    if (text) text += " ";
    text += `${duration.seconds}s`;
  }

  if (!text) {
    text = "0s";
  }

  return text;
}

export let slowDateTimeNow = DateTime.now();
setInterval(() => {
  slowDateTimeNow = DateTime.now();
}, 1_000);

export function getDateTimeFromNanos(nanos: bigint) {
  return DateTime.fromMillis(Math.trunc(Number(nanos / 1_000_000n)));
}

export function isDefined<T>(item: T | undefined): item is T {
  return item !== undefined;
}

export const fixValue = (val: number) =>
  val >= 18446744073709552000 ? 0 : val;

export function getStake(peer: Peer) {
  return peer.vote.reduce(
    (total, { activated_stake }) => total + activated_stake,
    0n,
  );
}

export function getSolString(
  lamportAmount?: bigint,
  smallValueDecimals?: number,
) {
  if (lamportAmount === undefined) return;

  const solAmount = Number(lamportAmount) / lamportsPerSol;
  if (solAmount < 1) {
    return solAmount.toLocaleString(undefined, {
      maximumFractionDigits: smallValueDecimals,
    });
  }

  if (solAmount < 100) {
    return solAmount.toLocaleString(undefined, {
      maximumFractionDigits: 2,
    });
  }

  return solAmount.toLocaleString(undefined, {
    maximumFractionDigits: 0,
  });
}

export function getFmtStake(stake?: bigint, smallValueDecimals?: number) {
  const solString = getSolString(stake, smallValueDecimals);
  if (solString === undefined) return;

  return `${solString}\xa0SOL`;
}

/** Dumb workaround for Array.isArray type checking with eslint for readonly arrays */
export const isArray = <T>(arg: unknown): arg is ReadonlyArray<T> =>
  Array.isArray(arg);

export const hasModKey = ({
  shiftKey,
  ctrlKey,
  metaKey,
}: KeyboardEvent | React.MouseEvent | WheelEvent) =>
  shiftKey || ctrlKey || metaKey;

export function copyToClipboard(copyValue: string) {
  if (navigator.clipboard) {
    void navigator.clipboard.writeText(copyValue);
    return;
  }

  // Copy fallback for when not https or localhost
  const copyEl = document.createElement("textarea");
  copyEl.value = copyValue;

  // Move el out of the viewport so it's not visible
  copyEl.style.position = "absolute";
  copyEl.style.left = "-999999px";

  document.body.appendChild(copyEl);
  copyEl.select();

  try {
    const successful = document.execCommand("copy");
    if (!successful) {
      console.error("Failed to copy text", copyValue);
    }
  } catch (error) {
    console.error("Failed to copy text", copyValue, error);
  } finally {
    document.body.removeChild(copyEl);
  }
}

export function isElementFullyInView(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  return (
    rect.top >= 0 &&
    rect.left >= 0 &&
    rect.bottom <=
      (window.innerHeight || document.documentElement.clientHeight) &&
    rect.right <= (window.innerWidth || document.documentElement.clientWidth)
  );
}

export function getPaidTxnFees(transactions: SlotTransactions, txnIdx: number) {
  // fees are only paid by landed transactions with a valid fee payer (errors 5, 6 result in an invalid fee payer)
  return transactions.txn_landed[txnIdx] &&
    ![5, 6].includes(transactions.txn_error_code[txnIdx])
    ? transactions.txn_priority_fee[txnIdx] +
        transactions.txn_transaction_fee[txnIdx]
    : 0n;
}

export function getPaidTxnTips(transactions: SlotTransactions, txnIdx: number) {
  return transactions.txn_landed[txnIdx] &&
    transactions.txn_error_code[txnIdx] === 0
    ? transactions.txn_tips[txnIdx]
    : 0n;
}

export function getTxnIncome(transactions: SlotTransactions, txnIdx: number) {
  return (
    getPaidTxnFees(transactions, txnIdx) + getPaidTxnTips(transactions, txnIdx)
  );
}

export function removePortFromIp(ip: string) {
  return ip.split(":")[0];
}

export function getClusterColor(cluster?: Cluster) {
  switch (cluster) {
    case "mainnet-beta":
      return clusterMainnetBetaColor;
    case "testnet":
      return clusterTestnetColor;
    case "development":
      return clusterDevelopmentColor;
    case "devnet":
      return clusterDevnetColor;
    case "pythnet":
      return clusterPythnetColor;
    case "pythtest":
      return clusterPythtestColor;
    case "unknown":
    case undefined:
      return clusterUnknownColor;
  }
}

export function formatBytesAsBits(bytes: number): {
  value: number;
  unit: string;
} {
  const bits = bytes * 8;
  if (bits < 1_000) return { value: getRoundedBitsValue(bits), unit: "b" };
  if (bits < 1_000_000)
    return { value: getRoundedBitsValue(bits / 1_000), unit: "Kb" };
  if (bits < 1_000_000_000) {
    return { value: getRoundedBitsValue(bits / 1_000_000), unit: "Mb" };
  }

  return { value: getRoundedBitsValue(bits / 1_000_000_000), unit: "Gb" };
}

export type ValueWithUnit<U extends string = string> = {
  value: string;
  unit: U;
};

export type UnitInfo<U extends string = string> = {
  unit: U;
  divisor: number;
  threshold: number;
};

export type UnitFormatter<U extends string = string> = (
  value: number,
  precision?: number,
  unit?: U,
  noDecimalForZero?: boolean,
) => ValueWithUnit<U>;

export type CountUnit = "" | "k" | "M" | "B" | "T";
const countUnits: readonly UnitInfo<CountUnit>[] = [
  { unit: "", divisor: 1, threshold: 1_000 },
  { unit: "k", divisor: 1_000, threshold: 1_000_000 },
  { unit: "M", divisor: 1_000_000, threshold: 1_000_000_000 },
  { unit: "B", divisor: 1_000_000_000, threshold: 1_000_000_000_000 },
  { unit: "T", divisor: 1_000_000_000_000, threshold: Infinity },
];
const indexCountUnits: readonly UnitInfo<CountUnit>[] = [
  { unit: "", divisor: 1, threshold: 10_000 },
  { unit: "k", divisor: 1_000, threshold: 10_000_000 },
  { unit: "M", divisor: 1_000_000, threshold: 10_000_000_000 },
  { unit: "B", divisor: 1_000_000_000, threshold: 10_000_000_000_000 },
  { unit: "T", divisor: 1_000_000_000_000, threshold: Infinity },
];

export type SIByteUnit = "B" | "kB" | "MB" | "GB" | "TB";
const siByteUnits: readonly UnitInfo<SIByteUnit>[] = [
  { unit: "B", divisor: 1, threshold: 1_000 },
  { unit: "kB", divisor: 1_000, threshold: 1_000_000 },
  { unit: "MB", divisor: 1_000_000, threshold: 1_000_000_000 },
  { unit: "GB", divisor: 1_000_000_000, threshold: 1_000_000_000_000 },
  { unit: "TB", divisor: 1_000_000_000_000, threshold: Infinity },
];

export type IECByteUnit = "B" | "KiB" | "MiB" | "GiB" | "TiB";
const iecByteUnits: readonly UnitInfo<IECByteUnit>[] = [
  { unit: "B", divisor: 1, threshold: 1_024 },
  { unit: "KiB", divisor: 1_024, threshold: 1_048_576 },
  { unit: "MiB", divisor: 1_048_576, threshold: 1_073_741_824 },
  { unit: "GiB", divisor: 1_073_741_824, threshold: 1_099_511_627_776 },
  { unit: "TiB", divisor: 1_099_511_627_776, threshold: Infinity },
];

export function createUnitFormatter<U extends string>(
  units: readonly UnitInfo<U>[],
): UnitFormatter<U> {
  return (value, precision = 1, unit, noDecimalForZero = true) => {
    if (value === 0 && noDecimalForZero)
      return { value: "0", unit: unit ?? units[0].unit };
    const entry =
      units.find((u) => u.unit === unit) ??
      units.find((u) => value < u.threshold) ??
      units[units.length - 1];
    return {
      value: (value / entry.divisor).toFixed(precision),
      unit: entry.unit,
    };
  };
}

export const formatCount = createUnitFormatter(countUnits);
export const formatIndexCount = createUnitFormatter(indexCountUnits);
export const formatSIBytes = createUnitFormatter(siByteUnits);
export const formatIECBytes = createUnitFormatter(iecByteUnits);

// If the two values naturally land on neighbouring units (e.g. MB vs GB),
// the numerator is re-formatted using the denominator's unit.
export function formatSIBytesFraction(
  num: number,
  den: number,
  precision?: number,
): {
  numerator: ValueWithUnit<SIByteUnit>;
  denominator: ValueWithUnit<SIByteUnit>;
} {
  const numerator = formatSIBytes(num, precision);
  const denominator = formatSIBytes(den, precision);
  const numIdx = siByteUnits.findIndex((u) => u.unit === numerator.unit);
  const denIdx = siByteUnits.findIndex((u) => u.unit === denominator.unit);
  if (denIdx === numIdx + 1)
    return {
      numerator: formatSIBytes(num, precision, denominator.unit),
      denominator,
    };
  return { numerator, denominator };
}

export type FormattedSIBytes = ValueWithUnit<SIByteUnit>;

// If the two values naturally land on neighbouring units (e.g. MB vs GB),
// the numerator is re-formatted using the denominator's unit.
export function formatIECBytesFraction(
  num: number,
  den: number,
  precision?: number,
): {
  numerator: ValueWithUnit<IECByteUnit>;
  denominator: ValueWithUnit<IECByteUnit>;
} {
  const numerator = formatIECBytes(num, precision);
  const denominator = formatIECBytes(den, precision);
  const numIdx = iecByteUnits.findIndex((u) => u.unit === numerator.unit);
  const denIdx = iecByteUnits.findIndex((u) => u.unit === denominator.unit);
  if (denIdx === numIdx + 1)
    return {
      numerator: formatIECBytes(num, precision, denominator.unit),
      denominator,
    };
  return { numerator, denominator };
}

/**
 * Round to 1 decimal place if value is <= 10, otherwise round to nearest integer
 */
function getRoundedBitsValue(value: number) {
  if (value >= 9.5) return Math.round(value);

  // 1 decimal place
  return Math.round(value * 10) / 10;
}

export const getCountryFlagEmoji = memoize(
  (countryCode?: string | null) => {
    // Unicode offset for Regional Indicator Symbol Letter A
    const OFFSET = 0x1f1e6;
    // ASCII code for uppercase letter
    const ASCII_A = 65;

    if (!countryCode) return;
    return countryCode
      .toUpperCase()
      .split("")
      .map((char) =>
        String.fromCodePoint(char.charCodeAt(0) - ASCII_A + OFFSET),
      )
      .join("");
  },
  { maxSize: 100 },
);

export function roundToDPR(x: number) {
  const dpr = window.devicePixelRatio || 1;
  return Math.round(x * dpr) / dpr;
}

const baseFormatOptions: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
};

const dateTimeFormatters = {
  local: new Intl.DateTimeFormat(undefined, {
    ...baseFormatOptions,
    timeZoneName: "short",
  }),
  localNoTz: new Intl.DateTimeFormat(undefined, baseFormatOptions),
  utc: new Intl.DateTimeFormat(undefined, {
    ...baseFormatOptions,
    timeZone: "UTC",
    timeZoneName: "short",
  }),
  utcNoTz: new Intl.DateTimeFormat(undefined, {
    ...baseFormatOptions,
    timeZone: "UTC",
  }),
};

export function formatTimeNanos(
  time: bigint,
  formatOptions?: {
    timezone?: "local" | "utc";
    showTimezoneName?: boolean;
  },
) {
  const millis = Number(time / 1_000_000n);
  const remainderNanos = Number(time % 1_000_000n);
  const date = new Date(millis);

  const timezone = formatOptions?.timezone ?? "local";
  const showTimezoneName = formatOptions?.showTimezoneName ?? true;
  const formatter =
    timezone === "utc"
      ? showTimezoneName
        ? dateTimeFormatters.utc
        : dateTimeFormatters.utcNoTz
      : showTimezoneName
        ? dateTimeFormatters.local
        : dateTimeFormatters.localNoTz;

  const formattedParts = formatter.formatToParts(date);
  const zeroPrefixedNanos = remainderNanos.toString().padStart(6, "0");

  let inMillis = "";
  let inNanos = "";

  for (const part of formattedParts) {
    inMillis += part.value;
    inNanos += part.value;

    if (part.type === "fractionalSecond") {
      inNanos += zeroPrefixedNanos;
    }
  }

  return { inMillis, inNanos };
}

export function hasMissedVote(publish: SlotPublish) {
  return publish.is_voter && publish.vote_rewarded === false;
}

export function getPeerIconUrl(peerInfo: PeerUpdateInfo | null | undefined) {
  return (
    peerInfo?.icon_url ||
    (peerInfo?.keybase_username
      ? `https://keybase.io/${peerInfo.keybase_username}/picture`
      : undefined) ||
    undefined
  );
}

export function getSafePct(numerator: number, denominator: number) {
  return denominator ? Math.abs(numerator / denominator) * 100 : 0;
}

// truncate instead of round hit rate values
export function formatHitRate(fraction: number, precision = 2) {
  const pct = fraction * 100;
  const factor = 10 ** precision;
  return (Math.trunc(pct * factor) / factor).toFixed(precision);
}

export function formatRate(value: number, showZero = false) {
  if (value === 0) return showZero ? "0" : "-";
  if (value < 10) return value.toFixed(1);
  return Math.round(value).toLocaleString();
}

export function formatSIBytesStr(value: number) {
  if (value === 0) return "-";
  const bytes = formatSIBytes(value);
  return `${bytes.value} ${bytes.unit}`;
}

export function formatSIBytesRate(value: number) {
  if (value === 0) return "-";
  return `${formatSIBytesStr(value)}/s`;
}

export interface ThrottleSettings {
  leading?: boolean;
  trailing?: boolean;
}

export interface Throttled<T extends (...args: never[]) => unknown> {
  (...args: Parameters<T>): void;
  cancel: () => void;
}

/** Calls at most once per `wait` ms */
export function throttle<T extends (...args: never[]) => unknown>(
  func: T,
  wait: number,
  { leading = true, trailing = true }: ThrottleSettings = {},
): Throttled<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let pendingArgs: Parameters<T> | undefined;

  const endWindow = () => {
    timeoutId = undefined;
    const args = pendingArgs;
    pendingArgs = undefined;
    if (trailing && args) {
      timeoutId = setTimeout(endWindow, wait);
      func(...args);
    }
  };

  const throttled = (...args: Parameters<T>) => {
    if (timeoutId === undefined) {
      timeoutId = setTimeout(endWindow, wait);
      if (leading) {
        func(...args);
        return;
      }
    }
    pendingArgs = args;
  };

  throttled.cancel = () => {
    clearTimeout(timeoutId);
    timeoutId = undefined;
    pendingArgs = undefined;
  };

  return throttled;
}

/** Deep equality for primitives, arrays, typed arrays, Maps, Sets, Dates and plain objects */
export function isEqual(a: unknown, b: unknown): boolean {
  if (a === b || (Number.isNaN(a) && Number.isNaN(b))) return true;
  if (
    typeof a !== "object" ||
    typeof b !== "object" ||
    a === null ||
    b === null ||
    Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)
  ) {
    return false;
  }

  if (Array.isArray(a) || ArrayBuffer.isView(a)) {
    const arrA = a as ArrayLike<unknown>;
    const arrB = b as ArrayLike<unknown>;
    if (arrA.length !== arrB.length) return false;
    for (let i = 0; i < arrA.length; i++) {
      if (!isEqual(arrA[i], arrB[i])) return false;
    }
    return true;
  }

  if (a instanceof Date) return a.getTime() === (b as Date).getTime();

  if (a instanceof Set || a instanceof Map) {
    const collectionB = b as Set<unknown> | Map<unknown, unknown>;
    if (a.size !== collectionB.size) return false;
    // Map entries are [key, value] arrays, so keys and values are compared deeply
    const unmatchedB: unknown[] = [...collectionB];
    for (const itemA of a) {
      const matchIdx = unmatchedB.findIndex((itemB) => isEqual(itemA, itemB));
      if (matchIdx === -1) return false;
      unmatchedB.splice(matchIdx, 1);
    }
    return true;
  }

  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  for (const key of keysA) {
    if (
      !Object.hasOwn(b, key) ||
      !isEqual(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
      )
    ) {
      return false;
    }
  }
  return true;
}

export function groupBy<T>(
  items: readonly T[],
  getKey: (item: T) => PropertyKey = String,
): Record<string, T[]> {
  const groups = Object.create(null) as Record<PropertyKey, T[]>;
  for (const item of items) {
    const key = getKey(item);
    (groups[key] ??= []).push(item);
  }
  return groups;
}

export function countBy<T>(
  items: readonly T[] | undefined,
  getKey: (item: T) => PropertyKey,
): Record<string, number> {
  const counts = Object.create(null) as Record<PropertyKey, number>;
  if (!items) return counts;
  for (const item of items) {
    const key = getKey(item);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export function sortBy<T>(
  items: readonly T[],
  getKey: (item: T) => number | string,
): T[] {
  return [...items].sort((a, b) => {
    const keyA = getKey(a);
    const keyB = getKey(b);
    return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
  });
}

export function partition<T>(
  items: readonly T[],
  predicate: (item: T) => boolean,
): [T[], T[]] {
  const pass: T[] = [];
  const fail: T[] = [];
  for (const item of items) (predicate(item) ? pass : fail).push(item);
  return [pass, fail];
}

/** Fisher-Yates */
export function shuffle<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** Lowest index at which `value` can be inserted into sorted `items` to keep it sorted */
export function sortedIndex(items: readonly number[], value: number) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (items[mid] < value) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function omit<T extends object, K extends keyof T>(
  obj: T,
  ...keys: K[]
): Omit<T, K> {
  const result = { ...obj };
  for (const key of keys) delete result[key];
  return result;
}

export function startCase(snakeCase = "") {
  return snakeCase
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function kebabCase(camelCase: string) {
  return (camelCase.match(/[A-Z]?[a-z]+|[A-Z]+(?![a-z])|[0-9]+/g) ?? [])
    .join("-")
    .toLowerCase();
}

export const uniqueId = (() => {
  let lastId = 0;
  return (prefix = "") => `${prefix}${++lastId}`;
})();
