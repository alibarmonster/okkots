// Scaffold smoke test: proves the App Router root layout and home page exist
// and render before any feature lands.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import Layout from "../app/layout";
import Page from "../app/page";

describe("scaffold", () => {
  it("renders the home page with a heading", () => {
    render(<Page />);
    expect(
      screen.getByRole("heading", { level: 1, name: "StonkGift" }),
    ).toBeDefined();
  });

  it("renders the root layout with children", () => {
    render(
      <Layout>
        <p>child content</p>
      </Layout>,
    );
    expect(screen.getByText("child content")).toBeDefined();
  });
});
