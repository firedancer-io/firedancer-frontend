import { atom } from "jotai";
import { bootProgressAtom, clusterAtom, tilesAtom } from "../../api/atoms";
import { BootPhaseEnum } from "../../api/entities";
import type { BootPhase } from "../../api/types";
import { isFrankendancer } from "../../client";
import { peersCountAtom } from "../../atoms";
import { getProgress } from "./Firedancer/Snapshot/utils";

export const bootProgressPhaseAtom = atom(
  (get) => get(bootProgressAtom)?.phase,
);

type PhaseDetails = {
  phase: BootPhase;
  completionFraction: number;
};

export const bootProgressPhaseDetailsAtom = atom((get) => {
  const phases = get(bootProgressPhasesAtom);
  const currentPhase = get(bootProgressPhaseAtom);
  return phases.find(({ phase }) => phase === currentPhase);
});

export const bootProgressHasSupermajorityPhaseAtom = atom((get) => {
  const bootProgress = get(bootProgressAtom);
  return (
    !!bootProgress?.wait_for_supermajority_bank_hash &&
    !!bootProgress?.wait_for_supermajority_shred_version
  );
});

export const bootProgressPhasesAtom = atom((get) => {
  const phases: PhaseDetails[] = get(bootProgressHasSupermajorityPhaseAtom)
    ? [
        {
          phase: BootPhaseEnum.joining_gossip,
          completionFraction: 0.1,
        },
        {
          phase: BootPhaseEnum.loading_full_snapshot,
          completionFraction: 0.6,
        },
        {
          phase: BootPhaseEnum.loading_incremental_snapshot,
          completionFraction: 0.05,
        },
        {
          phase: BootPhaseEnum.waiting_for_supermajority,
          completionFraction: 0.25,
        },
        {
          phase: BootPhaseEnum.running,
          completionFraction: 0,
        },
      ]
    : [
        {
          phase: BootPhaseEnum.joining_gossip,
          completionFraction: 0.1,
        },
        {
          phase: BootPhaseEnum.loading_full_snapshot,
          completionFraction: 0.6,
        },
        {
          phase: BootPhaseEnum.loading_incremental_snapshot,
          completionFraction: 0.05,
        },
        {
          phase: BootPhaseEnum.catching_up,
          completionFraction: 0.25,
        },
        {
          phase: BootPhaseEnum.running,
          completionFraction: 0,
        },
      ];

  return phases;
});

export const bootProgressCompletedPhasesAtom = atom((get) => {
  const phases = get(bootProgressPhasesAtom);
  const currentPhase = get(bootProgressPhaseAtom);

  const completed = new Set<BootPhase>();

  for (const phaseDetails of phases) {
    if (phaseDetails.phase === currentPhase) break;
    completed.add(phaseDetails.phase);
  }
  return completed;
});

export const showStartupProgressAtom = atom(true);

export const isStartupProgressExpandedAtom = atom(true);
export const expandStartupProgressElAtom = atom<HTMLButtonElement | null>(null);

export const isStartupProgressVisibleAtom = atom((get) => {
  const showStartupProgress = get(showStartupProgressAtom);
  if (!showStartupProgress) return false;

  if (isFrankendancer) {
    return showStartupProgress;
  } else {
    return showStartupProgress && get(isStartupProgressExpandedAtom);
  }
});

/** Above 0 in a fast boot, which replays while its snapshots still load */
export const fastBootStreamTileCountAtom = atom(
  (get) => get(bootProgressAtom)?.fast_boot_stream_tile_count ?? 0,
);

/** A fast boot shows the live slot and shreds views once its startup
 *  screen is collapsed; any other boot hides them until it is running */
export const isStartupHidingLiveViewsAtom = atom((get) =>
  get(fastBootStreamTileCountAtom)
    ? get(isStartupProgressVisibleAtom)
    : get(showStartupProgressAtom),
);

/** Percent of the full snapshot loaded behind a fast boot, once the
 *  startup screen is collapsed */
export const fastBootSnapshotPctAtom = atom((get) => {
  const bootProgress = get(bootProgressAtom);
  if (
    !get(fastBootStreamTileCountAtom) ||
    get(isStartupProgressVisibleAtom) ||
    bootProgress?.phase !== BootPhaseEnum.loading_full_snapshot
  ) {
    return;
  }
  return (
    getProgress(
      bootProgress.loading_full_snapshot_read_bytes_compressed,
      bootProgress.loading_full_snapshot_total_bytes_compressed,
    ).progressPct ?? 0
  );
});

export const snapshotSlotAtom = atom<number | null | undefined>((get) => {
  return (
    get(bootProgressAtom)?.loading_incremental_snapshot_slot ??
    get(bootProgressAtom)?.loading_full_snapshot_slot
  );
});

export const hasFiredancerAppDataAtom = atom((get) => {
  return get(clusterAtom) != null && get(tilesAtom) != null;
});

export const hasFrankendancerAppDataAtom = atom((get) => {
  return (
    get(clusterAtom) != null &&
    get(peersCountAtom) > 0 &&
    get(tilesAtom) != null
  );
});
