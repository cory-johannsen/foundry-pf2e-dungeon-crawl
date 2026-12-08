import { describe, it, expect, vi } from "vitest";
import { handleMemoryMarkerEnded } from "../scripts/save-outcome-hooks.mjs";

// #1214: a timed memory marker flagged notifyOnExpiry tells the GM when it ends.

const MODULE = "pf2e-dungeon-crawl";
const marker = (saveOutcome, extra = {}) => ({
  name: "Focus Beauty: lost memory",
  flags: { [MODULE]: { saveOutcome } },
  parent: { name: "Goblin" },
  system: { context: { origin: { item: null } } },
  ...extra,
});
const deps = (extra = {}) => ({ isActiveGm: true, whisper: vi.fn(async () => {}), ...extra });

describe("handleMemoryMarkerEnded (#1214)", () => {
  it("whispers the GM that the target forgets, naming the creature", async () => {
    const d = deps();
    const result = await handleMemoryMarkerEnded(marker({ kind: "memoryLoss", notifyOnExpiry: true }), d);
    expect(result).toBe(true);
    expect(d.whisper).toHaveBeenCalledTimes(1);
    const html = d.whisper.mock.calls[0][0];
    expect(html).toContain("Goblin");
    expect(html).toContain("forgets reaching the hesperid queen's domain and everything that happened inside it");
    expect(html).toContain("the memory marker ended");
  });

  it("posts nothing for an ordinary memory marker", async () => {
    const d = deps();
    expect(await handleMemoryMarkerEnded(marker({ kind: "memoryLoss" }), d)).toBe(false);
    expect(d.whisper).not.toHaveBeenCalled();
  });

  it("posts nothing for another marker kind", async () => {
    const d = deps();
    expect(await handleMemoryMarkerEnded(marker({ kind: "noteMarker", notifyOnExpiry: true }), d)).toBe(false);
    expect(d.whisper).not.toHaveBeenCalled();
  });

  it("posts nothing on a non-GM client", async () => {
    const d = deps({ isActiveGm: false });
    expect(await handleMemoryMarkerEnded(marker({ kind: "memoryLoss", notifyOnExpiry: true }), d)).toBe(false);
    expect(d.whisper).not.toHaveBeenCalled();
  });

  it("never throws, even when the whisper fails or the item is empty", async () => {
    const d = deps({ whisper: vi.fn(async () => { throw new Error("boom"); }) });
    expect(await handleMemoryMarkerEnded(marker({ kind: "memoryLoss", notifyOnExpiry: true }), d)).toBe(false);
    expect(await handleMemoryMarkerEnded(null, deps())).toBe(false);
  });
});
