// lib/gift.ts themeError: the escrow caps a custom card theme at 32 UTF-8
// bytes, so the frontend must count bytes, not characters.
import { describe, expect, it } from "vitest";

import { themeError } from "../lib/gift";

describe("themeError", () => {
  it("requires a custom theme", () => {
    expect(themeError("")).toBe("custom theme is required");
  });

  it("accepts a theme up to 32 bytes", () => {
    expect(themeError("tendies")).toBeUndefined();
    expect(themeError("a".repeat(32))).toBeUndefined();
  });

  it("rejects a theme over 32 bytes", () => {
    expect(themeError("a".repeat(33))).toBe("theme exceeds 32 bytes");
  });

  it("counts multibyte characters in UTF-8 bytes", () => {
    expect(themeError("€".repeat(10))).toBeUndefined(); // 30 bytes
    expect(themeError("€".repeat(11))).toBe("theme exceeds 32 bytes"); // 33 bytes, 11 characters
    expect(themeError("🚀".repeat(8))).toBeUndefined(); // 32 bytes
    expect(themeError("🚀".repeat(9))).toBe("theme exceeds 32 bytes"); // 36 bytes
  });
});
