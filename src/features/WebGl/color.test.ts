import { describe, expect, it } from "vitest";
import { convertToWebGlColor } from "./color";

describe("convertToWebGlColor", () => {
  it("maps hex channels to 0-1 sRGB values", () => {
    expect(convertToWebGlColor("#ff8000")).toEqual([1, 128 / 255, 0]);
    expect(convertToWebGlColor("0000ff")).toEqual([0, 0, 1]);
  });
});
