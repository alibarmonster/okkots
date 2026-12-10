// PortfolioTable behaviour per Task 34: the dashboard's totals row equals
// the sum of the rendered position rows, tokenized stock addresses resolve
// dynamically to their ticker, brand name and logo instead of raw 0x strings,
// and a refundable gift shows its refund action only once the claim window
// has closed at expiry.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import PortfolioTable, { type Position } from "../components/PortfolioTable";
import type { DeploymentSheet } from "../lib/chain";

const COINT = "0x74D2E76DCebb9efc7136364330FEe4b8Df8b8235" as const;
const AAPLT = "0x132E7Db4957174270A4f6f3201cB5857B085970A" as const;
const UNKNOWN = `0x${"b".repeat(40)}` as const;

const testSheet: DeploymentSheet = {
  deployed: true,
  chainId: 84532,
  startBlock: 1,
  stocks: [
    { symbol: "AAPLt", name: "Apple · Test", address: AAPLT },
    { symbol: "COINt", name: "Mock Coinbase", address: COINT },
  ],
  contracts: { stock: AAPLT },
};

/** Raw 8-decimal cost basis for `basisUSD` dollars. */
function usd(basisUSD: number): bigint {
  return BigInt(Math.round(basisUSD * 1e8));
}

/** Position with sensible defaults, overridden per test. */
function position(overrides: Partial<Position> & Pick<Position, "id">): Position {
  return {
    kind: "gift",
    token: COINT,
    tokenDecimals: 18,
    rawAmount: 33_512_064_343_163_538n,
    costBasisUSD: usd(10),
    status: "CLAIMED",
    expiry: 1000n,
    ...overrides,
  };
}

afterEach(cleanup);

describe("PortfolioTable", () => {
  it("totals equal the sum of rows", () => {
    const positions = [
      position({ id: "0x1", status: "PENDING", costBasisUSD: usd(10) }),
      position({ id: "0x2", status: "CLAIMED", costBasisUSD: usd(20) }),
      position({ id: "0x3", kind: "pot", potId: "0xp", status: "PENDING", costBasisUSD: usd(5) }),
    ];

    render(<PortfolioTable now={500} positions={positions} sheet={testSheet} onRefund={vi.fn()} />);

    for (const value of ["$10.00", "$20.00", "$5.00"]) {
      expect(screen.getByText(value)).toBeTruthy();
    }
    expect(screen.getByText("$35.00")).toBeTruthy();
  });

  it("resolves tokenized stocks with matching logos and formatted share amounts instead of raw addresses", () => {
    const { container } = render(
      <PortfolioTable
        now={500}
        sheet={testSheet}
        positions={[
          position({ id: "0x1", token: COINT, tokenDecimals: 18, rawAmount: 33_512_064_343_163_538n }),
          position({ id: "0x3", kind: "pot", potId: "0xp", token: AAPLT, tokenDecimals: 18, rawAmount: 43_200_000_000_000_000n }),
        ]}
        onRefund={vi.fn()}
      />,
    );

    expect(screen.getByText("Coinbase")).toBeTruthy();
    expect(screen.getByText("COINt")).toBeTruthy();
    expect(screen.getByText("0.0335 COINt")).toBeTruthy();
    expect(container.querySelector('img[src="/logos/coinbase.svg"]')).not.toBeNull();
    expect(container.querySelector('img[src="/logos/apple.svg"]')).not.toBeNull();
    expect(container.textContent).not.toContain(COINT);

    const link = screen.getByRole("link", { name: /Apple/ });
    expect(link.getAttribute("href")).toBe("/claim/pot/0xp");
  });

  it("falls back to a truncated address when a token is not in the stock registry", () => {
    const { container } = render(
      <PortfolioTable
        now={500}
        sheet={testSheet}
        positions={[position({ id: "0x1", token: UNKNOWN, tokenDecimals: undefined, rawAmount: 10n })]}
      />,
    );

    expect(screen.getByText("0xbBbB…BBbB")).toBeTruthy();
    expect(container.textContent).not.toContain(UNKNOWN);
  });

  it("shows the refund action only after expiry", () => {
    const onRefund = vi.fn();
    const expired = position({ id: "0x2", status: "PENDING", expiry: 900n });

    render(
      <PortfolioTable
        now={1000}
        sheet={testSheet}
        positions={[
          position({ id: "0x1", status: "PENDING", expiry: 2000n }),
          expired,
          position({ id: "0x3", status: "CLAIMED", expiry: 900n }),
        ]}
        onRefund={onRefund}
      />,
    );

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onRefund).toHaveBeenCalledWith(expired);
  });
});
