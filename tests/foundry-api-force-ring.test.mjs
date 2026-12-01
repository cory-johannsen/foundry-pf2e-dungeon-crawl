import { describe, it, expect } from "vitest";
import { applyForceRing } from "../scripts/foundry-api.mjs";

const MOD = "pf2e-dungeon-crawl";

describe("applyForceRing (#1328)", () => {
  it("enables the ring in the force color and never touches texture.tint", () => {
    const td = { texture: { src: "a.webp" } };
    const out = applyForceRing(td, "#ff6b6b");
    expect(out.ring.enabled).toBe(true);
    expect(out.ring.colors.ring).toBe("#ff6b6b");
    expect(out.texture).toEqual({ src: "a.webp" });
    expect(out.texture).not.toHaveProperty("tint");
  });

  it("keeps other ring fields intact", () => {
    const td = { ring: { subject: { scale: 1.2 }, effects: 3, colors: { background: "#000" } } };
    const out = applyForceRing(td, "#4dabf7");
    expect(out.ring.subject).toEqual({ scale: 1.2 });
    expect(out.ring.effects).toBe(3);
    expect(out.ring.colors).toEqual({ background: "#000", ring: "#4dabf7" });
  });

  it("records ringBefore from a prototype with no ring", () => {
    const out = applyForceRing({}, "#fff");
    expect(out.flags[MOD].ringBefore).toEqual({ enabled: undefined, ring: undefined });
  });

  it("records ringBefore from a prototype whose ring is already enabled", () => {
    const out = applyForceRing({ ring: { enabled: true, colors: { ring: "#123456" } } }, "#fff");
    expect(out.flags[MOD].ringBefore).toEqual({ enabled: true, ring: "#123456" });
  });

  it("preserves existing flags and does not mutate its input", () => {
    const td = { flags: { [MOD]: { originalName: "X" }, other: { a: 1 } }, ring: { enabled: false } };
    const snap = structuredClone(td);
    const out = applyForceRing(td, "#fff");
    expect(out.flags[MOD].originalName).toBe("X");
    expect(out.flags.other).toEqual({ a: 1 });
    expect(td).toEqual(snap);
  });
});
