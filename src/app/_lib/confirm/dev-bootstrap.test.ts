import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureDevPlacesPortForConfirm } from "./dev-bootstrap";
import { confirmPlacesPort, setConfirmPlacesPort } from "./places-port";

// Issue #517: a deployed build must never install the fake Places provider,
// whatever path reaches the confirm flow.
describe("ensureDevPlacesPortForConfirm", () => {
  afterEach(() => {
    setConfirmPlacesPort(null);
    vi.restoreAllMocks();
  });

  it("installs nothing on Vercel, so no invented businesses can be listed", () => {
    setConfirmPlacesPort(null);
    ensureDevPlacesPortForConfirm({ VERCEL: "1", VERCEL_ENV: "production" });
    expect(confirmPlacesPort()).toBeNull();
  });

  it("installs nothing on a Vercel preview either", () => {
    setConfirmPlacesPort(null);
    ensureDevPlacesPortForConfirm({ VERCEL: "1", VERCEL_ENV: "preview" });
    expect(confirmPlacesPort()).toBeNull();
  });

  it("keeps the sample provider for local work, even under next start", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    setConfirmPlacesPort(null);
    ensureDevPlacesPortForConfirm({ NODE_ENV: "production" });
    const port = confirmPlacesPort();
    expect(port).not.toBeNull();
  });
});
