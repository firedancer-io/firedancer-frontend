import type { RgbColor } from "./webglUtils";

// sRGB values for the shader, not three.js's linear working color space
export function convertToWebGlColor(hex: string): RgbColor {
  const value = parseInt(hex.replace("#", ""), 16);
  return [
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
  ];
}
