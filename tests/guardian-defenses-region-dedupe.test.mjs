import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { onRegionCreated, resetWhisperDedupe } from "../scripts/guardian-defenses.mjs";
import { guardianWorld, installFoundry } from "./helpers/guardian-world.mjs";

// #2857: live (Foundry 14.371, pf2e 8.7.2), the owner placed two Noise Blast Regions over a bonded host 7.3 s apart and got TWO identical whispers. The spec and plan
// say a placed area over the host whispers the GM once within 10 seconds (WHISPER_DEDUPE_MS); the Region path (the one pf2e really uses) had no dedupe at all.

let w, whispers, n;
const regionOf = (name = "Noise Blast", inside = true) => ({
  id: `r${++n}`, parent: w.scene, flags: { pf2e: { origin: { type: "spell", name, traits: ["sonic"] } } }, testPoint: vi.fn(() => inside),
});
beforeEach(() => {
  n = 0;
  w = guardianWorld();
  whispers = installFoundry({ scenes: [w.scene] });
  resetWhisperDedupe();
});
afterEach(() => { vi.useRealTimers(); });

describe("#2857 a second Region over the same pair inside the window is not whispered again", () => {
  it("two bursts placed over the host (different region ids) post one whisper", async () => {
    await onRegionCreated(regionOf(), {}, "player1");
    await onRegionCreated(regionOf(), {}, "player1");
    expect(whispers).toHaveLength(1);
  });
  it("after the window a new burst whispers again", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T12:00:00Z"));
    await onRegionCreated(regionOf(), {}, "player1");
    vi.setSystemTime(new Date("2026-12-28T12:00:11Z"));
    await onRegionCreated(regionOf(), {}, "player1");
    expect(whispers).toHaveLength(2);
  });
  it("a different spell over the host inside the window still whispers (the text differs)", async () => {
    await onRegionCreated(regionOf("Noise Blast"), {}, "player1");
    await onRegionCreated(regionOf("Fireball"), {}, "player1");
    expect(whispers).toHaveLength(2);
  });
  it("a burst that does not cover the host neither whispers nor uses the window", async () => {
    await onRegionCreated(regionOf("Noise Blast", false), {}, "player1");
    await onRegionCreated(regionOf(), {}, "player1");
    expect(whispers).toHaveLength(1);
  });
});
