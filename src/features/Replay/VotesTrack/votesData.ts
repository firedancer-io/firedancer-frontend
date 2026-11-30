import type { TimelineVotes } from "../../../api/types";
import { VotesGranularityEnum } from "../../../api/entities";
import { calcRelativeMs } from "../utils";
import {
  CertKind,
  MIN_STEP_FRAC,
  YOUR_VOTE_EVENT_OFFSET,
  PARENT_READY_EVENT,
  REWARD_ACK_EVENT_OFFSET,
  VOTE_BATCH_EVENT_OFFSET,
  VOTE_KIND_COUNT,
  VoteKind,
} from "./consts";

export interface StepCurve {
  ts: number[];
  frac: number[];
}

interface SlotPartial {
  curves: StepCurve[];
  certs: Map<CertKind, number>;
  yourVotes: Map<VoteKind, number>;
  // set on a leader window's first slot
  parentReadyTs: number | undefined;
  rewardAckTs: number | undefined;
}

export type VotesData = Map<number, SlotPartial>;

export interface VotesDataTile {
  startNs: bigint;
  data: VotesData;
}

export interface SlotVotes {
  slot: number;
  notar: StepCurve;
  // null without notar fallback votes
  notarFallback: StepCurve | null;
  finalize: StepCurve;
  // skip + skip fallback
  skip: StepCurve;
  certs: Map<CertKind, number>;
  yourVotes: Map<VoteKind, number>;
  parentReadyTs: number | undefined;
  rewardAckTs: number | undefined;
}

function emptyCurve(): StepCurve {
  return { ts: [], frac: [] };
}

function emptyPartial(): SlotPartial {
  return {
    curves: Array.from({ length: VOTE_KIND_COUNT }, emptyCurve),
    certs: new Map(),
    yourVotes: new Map(),
    parentReadyTs: undefined,
    rewardAckTs: undefined,
  };
}

function toVoteKind(event: number) {
  return event >= VOTE_BATCH_EVENT_OFFSET &&
    event < VOTE_BATCH_EVENT_OFFSET + VOTE_KIND_COUNT
    ? event - VOTE_BATCH_EVENT_OFFSET
    : event;
}

function isCertKind(event: number): event is CertKind {
  return event >= CertKind.Finalize && event <= CertKind.Skip;
}

interface SlotAccumulator {
  partial: SlotPartial;
  total: number;
  stakes: Float64Array;
  keptStakes: Float64Array;
  lastTs: Float64Array;
}

function keepPoint(acc: SlotAccumulator, kind: VoteKind) {
  const curve = acc.partial.curves[kind];
  curve.ts.push(acc.lastTs[kind]);
  curve.frac.push(acc.stakes[kind] / acc.total);
  acc.keptStakes[kind] = acc.stakes[kind];
}

export function parseVotes(res: TimelineVotes, referenceNs: bigint): VotesData {
  const data: VotesData = new Map();
  if (res.reference_slot == null || res.reference_ts == null) return data;

  const totalStake = Number(res.total_stake ?? 0n);
  const nextTotalStake = Number(res.next_total_stake ?? 0n);
  const nextEpochStartSlot = res.next_epoch_start_slot ?? Infinity;
  const accs = new Map<number, SlotAccumulator>();
  // batches are already simplified
  const minStepFrac =
    res.granularity === VotesGranularityEnum.vote_batch ? 0 : MIN_STEP_FRAC;

  for (let i = 0; i < res.event.length; i++) {
    const event = toVoteKind(res.event[i]);
    const isVote = event < VOTE_KIND_COUNT;
    const isParentReady = event === PARENT_READY_EVENT;
    const yourVoteKind = getYourVoteKind(event);
    const isRewardAck =
      event >= REWARD_ACK_EVENT_OFFSET &&
      event < REWARD_ACK_EVENT_OFFSET + VOTE_KIND_COUNT;
    if (
      !isVote &&
      !isParentReady &&
      !isRewardAck &&
      yourVoteKind === undefined &&
      !isCertKind(event)
    ) {
      continue;
    }

    const slot = res.reference_slot + res.slot_delta[i];
    const ts = calcRelativeMs(
      referenceNs,
      res.reference_ts + res.event_ts_delta[i],
    );

    let acc = accs.get(slot);
    if (!acc) {
      acc = {
        partial: emptyPartial(),
        total: slot >= nextEpochStartSlot ? nextTotalStake : totalStake,
        stakes: new Float64Array(VOTE_KIND_COUNT),
        keptStakes: new Float64Array(VOTE_KIND_COUNT),
        lastTs: new Float64Array(VOTE_KIND_COUNT),
      };
      accs.set(slot, acc);
      data.set(slot, acc.partial);
    }

    if (isParentReady) {
      acc.partial.parentReadyTs = minTs(acc.partial.parentReadyTs, ts);
      continue;
    }
    if (isRewardAck) {
      acc.partial.rewardAckTs = minTs(acc.partial.rewardAckTs, ts);
      continue;
    }
    if (yourVoteKind !== undefined) {
      setEarliest(acc.partial.yourVotes, yourVoteKind, ts);
      continue;
    }
    if (!isVote) {
      setEarliest(acc.partial.certs, event, ts);
      continue;
    }
    const stake = res.cumulative_stake[i];
    if (acc.total <= 0 || Number.isNaN(stake)) continue;

    acc.stakes[event] = stake;
    acc.lastTs[event] = ts;
    if ((stake - acc.keptStakes[event]) / acc.total >= minStepFrac) {
      keepPoint(acc, event);
    }
  }

  // keep each curve's final point
  for (const acc of accs.values()) {
    for (let kind = 0; kind < VOTE_KIND_COUNT; kind++) {
      if (acc.stakes[kind] > acc.keptStakes[kind]) keepPoint(acc, kind);
    }
  }

  return data;
}

export function sumCurves(a: StepCurve, b: StepCurve): StepCurve {
  return combineCurves(a, b, (aFrac, bFrac) => aFrac + bFrac);
}

function combineCurves(
  a: StepCurve,
  b: StepCurve,
  combine: (aFrac: number, bFrac: number) => number,
): StepCurve {
  if (!a.ts.length) return b;
  if (!b.ts.length) return a;

  const out = emptyCurve();
  let i = 0;
  let j = 0;
  let aFrac = 0;
  let bFrac = 0;
  while (i < a.ts.length || j < b.ts.length) {
    const ts = Math.min(a.ts[i] ?? Infinity, b.ts[j] ?? Infinity);
    while (i < a.ts.length && a.ts[i] === ts) aFrac = a.frac[i++];
    while (j < b.ts.length && b.ts[j] === ts) bFrac = b.frac[j++];
    out.ts.push(ts);
    out.frac.push(combine(aFrac, bFrac));
  }
  return out;
}

export function mergeVotesData(acc: VotesData, add: VotesData): void {
  for (const [slot, partial] of add) {
    const existing = acc.get(slot);
    if (existing) mergePartial(existing, partial);
    else acc.set(slot, partial);
  }
}

function mergePartial(existing: SlotPartial, partial: SlotPartial) {
  // each tile holds cumulative samples of the same rising curve
  for (let kind = 0; kind < VOTE_KIND_COUNT; kind++) {
    existing.curves[kind] = combineCurves(
      existing.curves[kind],
      partial.curves[kind],
      Math.max,
    );
  }
  existing.parentReadyTs = minTs(existing.parentReadyTs, partial.parentReadyTs);
  existing.rewardAckTs = minTs(existing.rewardAckTs, partial.rewardAckTs);
  for (const [cert, ts] of partial.certs) {
    setEarliest(existing.certs, cert, ts);
  }
  for (const [kind, ts] of partial.yourVotes) {
    setEarliest(existing.yourVotes, kind, ts);
  }
}

/**
 * Votes in [startMs, endMs)
 */
export function clipVotesData(
  data: VotesData,
  startMs: number,
  endMs: number,
): VotesData {
  const inRange = (ts: number) => ts >= startMs && ts < endMs;
  const clipped: VotesData = new Map();
  for (const [slot, partial] of data) {
    const out = emptyPartial();
    out.curves = partial.curves.map((curve) =>
      clipCurve(curve, startMs, endMs),
    );
    for (const [cert, ts] of partial.certs) {
      if (inRange(ts)) out.certs.set(cert, ts);
    }
    for (const [kind, ts] of partial.yourVotes) {
      if (inRange(ts)) out.yourVotes.set(kind, ts);
    }
    if (partial.parentReadyTs !== undefined && inRange(partial.parentReadyTs)) {
      out.parentReadyTs = partial.parentReadyTs;
    }
    if (partial.rewardAckTs !== undefined && inRange(partial.rewardAckTs)) {
      out.rewardAckTs = partial.rewardAckTs;
    }

    if (
      out.curves.some(({ ts }) => ts.length) ||
      out.certs.size ||
      out.yourVotes.size ||
      out.parentReadyTs !== undefined ||
      out.rewardAckTs !== undefined
    ) {
      clipped.set(slot, out);
    }
  }
  return clipped;
}

function clipCurve({ ts, frac }: StepCurve, startMs: number, endMs: number) {
  const out = emptyCurve();
  // samples are cumulative, so clipped ranges merge back with max
  for (let i = 0; i < ts.length; i++) {
    if (ts[i] >= startMs && ts[i] < endMs) {
      out.ts.push(ts[i]);
      out.frac.push(frac[i]);
    }
  }
  return out;
}

export function countPoints(data: VotesData): number {
  let count = 0;
  for (const { curves } of data.values()) {
    for (const curve of curves) count += curve.ts.length;
  }
  return count;
}

export function buildSlotVotes(tiles: VotesData[]): Map<number, SlotVotes> {
  const merged: VotesData = new Map();
  for (const tile of tiles) {
    for (const [slot, partial] of tile) {
      const existing = merged.get(slot);
      if (existing) mergePartial(existing, partial);
      // copy so merging never mutates cached tiles
      else merged.set(slot, copyPartial(partial));
    }
  }

  const slotVotes = new Map<number, SlotVotes>();
  for (const [
    slot,
    { curves, certs, yourVotes, parentReadyTs, rewardAckTs },
  ] of merged) {
    slotVotes.set(slot, {
      slot,
      notar: curves[VoteKind.Notar],
      notarFallback: curves[VoteKind.NotarFallback].ts.length
        ? sumCurves(curves[VoteKind.Notar], curves[VoteKind.NotarFallback])
        : null,
      finalize: curves[VoteKind.Finalize],
      skip: sumCurves(curves[VoteKind.Skip], curves[VoteKind.SkipFallback]),
      certs,
      yourVotes,
      parentReadyTs,
      rewardAckTs,
    });
  }
  return slotVotes;
}

function copyPartial({
  curves,
  certs,
  yourVotes,
  parentReadyTs,
  rewardAckTs,
}: SlotPartial): SlotPartial {
  return {
    curves: [...curves],
    certs: new Map(certs),
    yourVotes: new Map(yourVotes),
    parentReadyTs,
    rewardAckTs,
  };
}

function setEarliest<K>(map: Map<K, number>, key: K, ts: number) {
  const prev = map.get(key);
  if (prev === undefined || ts < prev) map.set(key, ts);
}

function getYourVoteKind(event: number): VoteKind | undefined {
  const kind = event - YOUR_VOTE_EVENT_OFFSET;
  return kind >= 0 && kind < VOTE_KIND_COUNT ? kind : undefined;
}

function minTs(a: number | undefined, b: number | undefined) {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

export function getFadeTs(certs: ReadonlyMap<CertKind, number>) {
  return minTs(
    minTs(certs.get(CertKind.Finalize), certs.get(CertKind.FastFinalize)),
    certs.get(CertKind.Skip),
  );
}
