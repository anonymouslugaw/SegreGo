import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MockBanner } from "./MockBanner";

afterEach(cleanup);

describe("MockBanner", () => {
  it("shows MOCK DATA in mock mode", () => {
    render(<MockBanner show />);
    expect(screen.getByRole("status").textContent).toBe("MOCK DATA");
  });

  it("renders nothing otherwise", () => {
    const { container } = render(<MockBanner show={false} />);
    expect(container.innerHTML).toBe("");
  });
});
