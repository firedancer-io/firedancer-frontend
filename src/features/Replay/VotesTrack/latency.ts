import { getSlotGroupLeader } from "../../../utils";
import { CertKind, latencyLines, type LatencyLine } from "./consts";
import type { SlotVotes } from "./votesData";

export interface LatencyPoint {
  slot: number;
  ts: number;
  latencyMs: number;
}

export interface SlotLatencies {
  notarized: LatencyPoint[];
  fast: LatencyPoint[];
  slow: LatencyPoint[];
}

export function getSlotStartTs(
  slotVotes: ReadonlyMap<number, SlotVotes>,
  slot: number,
  targetSlotMs: number,
) {
  const windowStartSlot = getSlotGroupLeader(slot);
  const parentReadyTs = slotVotes.get(windowStartSlot)?.parentReadyTs;
  if (parentReadyTs === undefined) return;
  return parentReadyTs + (slot - windowStartSlot) * targetSlotMs;
}

export function getCertTs(
  certs: ReadonlyMap<CertKind, number>,
  cert: CertKind,
): number | undefined {
  switch (cert) {
    case CertKind.Notar: {
      // fast finalized implies notarized
      const notarTs = certs.get(CertKind.Notar);
      const fastTs = certs.get(CertKind.FastFinalize);
      return notarTs === undefined || fastTs === undefined
        ? (notarTs ?? fastTs)
        : Math.min(notarTs, fastTs);
    }
    case CertKind.Finalize: {
      const finalizeTs = certs.get(CertKind.Finalize);
      const notarizedTs = getCertTs(certs, CertKind.Notar);
      return finalizeTs === undefined || notarizedTs === undefined
        ? finalizeTs
        : Math.max(finalizeTs, notarizedTs);
    }
    case CertKind.FastFinalize:
    case CertKind.NotarFallback:
    case CertKind.Skip:
      return certs.get(cert);
  }
}

export function getSlotLatencies(
  slotVotes: ReadonlyMap<number, SlotVotes>,
  targetSlotMs: number,
): SlotLatencies {
  const latencies: SlotLatencies = {
    notarized: [],
    fast: [],
    slow: [],
  };

  for (const [slot, { certs }] of slotVotes) {
    const slotStartTs = getSlotStartTs(slotVotes, slot, targetSlotMs);
    if (slotStartTs === undefined) continue;

    const certTs: Record<LatencyLine, number | undefined> = {
      notarized: getCertTs(certs, CertKind.Notar),
      fast: getCertTs(certs, CertKind.FastFinalize),
      slow: getCertTs(certs, CertKind.Finalize),
    };
    for (const line of latencyLines) {
      const ts = certTs[line];
      if (ts === undefined) continue;
      latencies[line].push({ slot, ts, latencyMs: ts - slotStartTs });
    }
  }

  const { notarized, fast, slow } = latencies;
  for (const points of [notarized, fast, slow]) {
    points.sort((a, b) => a.ts - b.ts);
  }
  return latencies;
}
