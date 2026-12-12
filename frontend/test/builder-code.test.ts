// Base Builder Code attribution: every okkots transaction carries the
// ERC-8021 suffix for bc_oj9xu8fw unless NEXT_PUBLIC_BUILDER_CODE overrides it.
import { hexToString } from "viem";
import { afterEach, describe, expect, it } from "vitest";
import { OKKOTS_BUILDER_SUFFIX, withBuilderCode } from "../lib/escrow";

const ORIGINAL = process.env.NEXT_PUBLIC_BUILDER_CODE;

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.NEXT_PUBLIC_BUILDER_CODE;
  else process.env.NEXT_PUBLIC_BUILDER_CODE = ORIGINAL;
});

describe("withBuilderCode", () => {
  it("encodes bc_oj9xu8fw as an ERC-8021 schema 0 suffix", () => {
    const hex = OKKOTS_BUILDER_SUFFIX.slice(2);
    const codeLength = parseInt(hex.slice(-36, -34), 16);
    expect(hexToString(`0x${hex.slice(0, codeLength * 2)}`)).toBe("bc_oj9xu8fw");
    expect(hex.slice(-34, -32)).toBe("00"); // schema id
    expect(hex.slice(-32)).toBe("8021".repeat(8)); // ERC-8021 marker
  });

  it("appends the okkots suffix when the env var is unset or empty", () => {
    delete process.env.NEXT_PUBLIC_BUILDER_CODE;
    expect(withBuilderCode({ data: "0xabcd" }).data).toBe(`0xabcd${OKKOTS_BUILDER_SUFFIX.slice(2)}`);
    process.env.NEXT_PUBLIC_BUILDER_CODE = "";
    expect(withBuilderCode({ data: "0xabcd" }).data).toBe(`0xabcd${OKKOTS_BUILDER_SUFFIX.slice(2)}`);
  });

  it("lets NEXT_PUBLIC_BUILDER_CODE override the suffix", () => {
    process.env.NEXT_PUBLIC_BUILDER_CODE = "0xdeadbeef";
    expect(withBuilderCode({ to: "0x01", data: "0xabcd" })).toEqual({ to: "0x01", data: "0xabcddeadbeef" });
  });
});
