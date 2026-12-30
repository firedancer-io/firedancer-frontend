import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Theme } from "@radix-ui/themes";
import { TimelineEventType } from "../../../../api/entities";
import { Pin } from "./Pin";
import PinContainer from "./EventMarker";
import styles from "./eventsTrack.module.css";

afterEach(cleanup);

describe("Pin", () => {
  const pinOf = (el: HTMLElement) => el.firstElementChild as HTMLElement;
  const svgPaths = (el: HTMLElement) =>
    [...el.querySelectorAll("svg path")].map((p) => p.getAttribute("d"));

  it("draws a different icon for each event type", () => {
    const types = Object.values(TimelineEventType).filter(
      (v): v is TimelineEventType => typeof v === "number",
    );
    const icons = types.map((type) => {
      const { container } = render(<Pin eventType={type} />);
      const paths = svgPaths(container).join("|");
      cleanup();
      return paths;
    });
    expect(icons.every(Boolean)).toBe(true);
    expect(new Set(icons).size).toBe(types.length);
  });

  it("draws any failed identity event with the failed icon and color", () => {
    const failed = [
      TimelineEventType.IdentitySet,
      TimelineEventType.IdentityHandoff,
    ].map((type) => {
      const { container } = render(<Pin eventType={type} isFailedIdentity />);
      const result = {
        paths: svgPaths(container).join("|"),
        isFailedColor: pinOf(container).classList.contains(
          styles.pinIdentityFailed,
        ),
      };
      cleanup();
      return result;
    });
    expect(failed[0]).toEqual(failed[1]);
    expect(failed[0].isFailedColor).toBe(true);

    const { container } = render(
      <Pin eventType={TimelineEventType.IdentitySet} />,
    );
    expect(svgPaths(container).join("|")).not.toBe(failed[0].paths);
  });

  it("puts a bar under the icon, except for boot and catch up", () => {
    const hasBar = (type: TimelineEventType) => {
      const { container } = render(<Pin eventType={type} />);
      const bar = container.querySelector(`.${styles.pinBar}`);
      // hidden bars still take space, so bar-less icons line up with the rest
      expect(bar).not.toBeNull();
      const result = !bar!.classList.contains(styles.pinBarHidden);
      cleanup();
      return result;
    };
    expect(hasBar(TimelineEventType.LeaderSkip)).toBe(true);
    expect(hasBar(TimelineEventType.IdentityPromote)).toBe(true);
    expect(hasBar(TimelineEventType.Boot)).toBe(false);
    expect(hasBar(TimelineEventType.CatchUp)).toBe(false);
  });

  it("draws icons in currentColor, so they match their bar and count", () => {
    const iconColors = (type: TimelineEventType, isFailedIdentity = false) => {
      const { container } = render(
        <Pin eventType={type} isFailedIdentity={isFailedIdentity} />,
      );
      const colors = [...container.querySelectorAll("svg path")].map(
        (p) => p.getAttribute("fill") ?? p.getAttribute("stroke"),
      );
      cleanup();
      return colors;
    };
    for (const type of [
      TimelineEventType.LeaderSkip,
      TimelineEventType.IdentitySet,
      TimelineEventType.IdentityPromote,
      TimelineEventType.IdentityTakeover,
      TimelineEventType.IdentityHandoff,
      TimelineEventType.EpochStart,
      TimelineEventType.Boot,
    ]) {
      expect(new Set(iconColors(type))).toEqual(new Set(["currentColor"]));
    }
    // the failed icon's red cross keeps its own color
    expect(iconColors(TimelineEventType.IdentitySet, true)).toContain(
      "currentColor",
    );
  });

  it("shows the count of grouped events", () => {
    const { getByText } = render(
      <Pin eventType={TimelineEventType.EpochStart} count={3} />,
    );
    expect(getByText("3")).toBeTruthy();
  });
});

describe("PinContainer", () => {
  const promote = TimelineEventType.IdentityPromote;
  const isFailedPin = (events: { slot: number; ts: number }[]) => {
    const { container } = render(
      <PinContainer type={promote} ts={0} events={events} panToTs={vi.fn()} />,
      { wrapper: Theme },
    );
    const result = !!container.querySelector(`.${styles.pinIdentityFailed}`);
    cleanup();
    return result;
  };
  const succeeded = (slot: number) => ({
    slot,
    ts: 0,
    identity_result: "success",
  });
  const failed = (slot: number) => ({ slot, ts: 0, identity_result: "failed" });

  it("shows the failed icon for a single failed identity event", () => {
    expect(isFailedPin([failed(1)])).toBe(true);
    expect(isFailedPin([succeeded(1)])).toBe(false);
  });

  it("shows the failed icon for a group of failed identity events", () => {
    expect(isFailedPin([failed(1), failed(2)])).toBe(true);
    expect(isFailedPin([succeeded(1), succeeded(2)])).toBe(false);
  });
});
