// PortfolioTable behaviour per Task 34: the dashboard's totals row equals
// the sum of the rendered position rows, and a refundable gift shows its
// refund action only once the claim window has closed at expiry. Rows are
// plain data, so no chain or indexer is touched.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import PortfolioTable, { type Position } from "../components/PortfolioTable";

/** Raw 8-decimal cost basis for `basisUSD` dollars. */
function usd(basisUSD: number): bigint {
  return BigInt(Math.round(basisUSD * 1e8));
}

/** Position with sensible defaults, overridden per test. */
function position(overrides: Partial<Position> & Pick<Position, "id">): Position {
  return {
    kind: "gift",
    token: `0x${"b".repeat(40)}`,
    rawAmount: 10n,
    costBasisUSD: usd(10),
    status: "PENDING",
    expiry: 1000n,
    ...overrides,
  };
}

afterEach(cleanup);

describe("PortfolioTable", () => {
  it("totals equal the sum of rows", () => {
    const positions = [
      position({ id: "0x1", costBasisUSD: usd(10) }),
      position({ id: "0x2", status: "CLAIMED", costBasisUSD: usd(20) }),
      position({ id: "0x3", kind: "pot", potId: "0xp", costBasisUSD: usd(5) }),
    ];

    render(<PortfolioTable now={500} positions={positions} onRefund={vi.fn()} />);

    for (const value of ["$10.00", "$20.00", "$5.00"]) {
      expect(screen.getByText(value)).toBeTruthy();
    }
    expect(screen.getByText("$35.00")).toBeTruthy();
  });

  it("links pot rows to the pot claim page, gift rows stay plain", () => {
    const positions = [
      position({ id: "0x1" }),
      position({ id: "0x3", kind: "pot", potId: "0xp" }),
    ];

    render(<PortfolioTable now={500} positions={positions} onRefund={vi.fn()} />);

    const link = screen.getByRole("link", { name: `0x${"b".repeat(40)}` });
    expect(link.getAttribute("href")).toBe("/claim/pot/0xp");
    // the gift row's token is not wrapped in a link
    expect(screen.getAllByText(`0x${"b".repeat(40)}`)).toHaveLength(2);
  });

  it("shows the refund action only after expiry", () => {
    const onRefund = vi.fn();
    const expired = position({ id: "0x2", expiry: 900n });

    render(
      <PortfolioTable
        now={1000}
        positions={[
          position({ id: "0x1", expiry: 2000n }),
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
