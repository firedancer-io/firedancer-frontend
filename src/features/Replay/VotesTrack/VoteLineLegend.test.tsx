import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import VoteLineLegend from "./VoteLineLegend";

afterEach(cleanup);

describe("VoteLineLegend", () => {
  it("lists our votes only while they are drawn", () => {
    const shown = render(<VoteLineLegend showOwnVotes />);
    for (const label of [
      "Our notar vote",
      "Our notar fallback vote",
      "Our skip vote",
      "Our skip fallback vote",
      "Our finalize vote",
    ]) {
      expect(shown.queryByText(label)).not.toBeNull();
    }
    cleanup();
    expect(
      render(<VoteLineLegend showOwnVotes={false} />).queryByText(
        "Our notar vote",
      ),
    ).toBeNull();
  });

  it("draws fallback votes unfilled with a dotted line", () => {
    const { getByText } = render(<VoteLineLegend showOwnVotes />);
    const sample = (label: string) => {
      const item = getByText(label);
      return {
        polygon: item.querySelector("polygon")!,
        line: item.querySelector("line")!,
      };
    };

    const regular = sample("Our skip vote");
    expect(regular.polygon.getAttribute("fill")).not.toBe("none");
    expect(regular.polygon.getAttribute("stroke")).toBeNull();
    expect(regular.line.getAttribute("stroke-dasharray")).toBeNull();

    const fallback = sample("Our skip fallback vote");
    expect(fallback.polygon.getAttribute("fill")).toBe("none");
    expect(fallback.polygon.getAttribute("stroke")).toBe(
      regular.polygon.getAttribute("fill"),
    );
    expect(fallback.line.getAttribute("stroke-dasharray")).not.toBeNull();
  });
});
