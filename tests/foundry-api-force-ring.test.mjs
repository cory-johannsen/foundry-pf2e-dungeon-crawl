import { describe, it, expect } from "vitest";
import { applyForceRing, ringSubjectScale } from "../scripts/foundry-api.mjs";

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
    const td = { ring: { subject: { scale: 1.2, texture: "t.webp" }, effects: 3, colors: { background: "#000" } } };
    const out = applyForceRing(td, "#4dabf7");
    expect(out.ring.subject).toEqual({ scale: 0.85, texture: "t.webp" });
    expect(out.ring.effects).toBe(3);
    expect(out.ring.colors).toEqual({ background: "#000", ring: "#4dabf7" });
  });

  it("records ringBefore from a prototype with no ring", () => {
    const out = applyForceRing({}, "#fff");
    expect(out.flags[MOD].ringBefore).toEqual({ enabled: undefined, ring: undefined, subjectScale: undefined });
  });

  it("records ringBefore from a prototype whose ring is already enabled", () => {
    const out = applyForceRing({ ring: { enabled: true, colors: { ring: "#123456" } } }, "#fff");
    expect(out.flags[MOD].ringBefore).toEqual({ enabled: true, ring: "#123456", subjectScale: undefined });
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

describe("ring subject scale combines token size with the ring correction (#1328)", () => {
  it("shrinks a full-cell Medium token inside its ring", () => {
    expect(ringSubjectScale(1)).toBe(0.85);
    expect(applyForceRing({ texture: { scaleX: 1 } }, "#fff").ring.subject.scale).toBe(0.85);
  });
  it("compounds with a Small token's own 0.8 texture scale (matches the working 0.68)", () => {
    expect(ringSubjectScale(0.8)).toBe(0.68);
    expect(applyForceRing({}, "#fff", undefined, { textureScale: 0.8 }).ring.subject.scale).toBe(0.68);
  });
  it("falls back to 1 for a missing or bad texture scale", () => {
    for (const v of [undefined, null, 0, -1, NaN, "x"]) expect(ringSubjectScale(v)).toBe(0.85);
  });
  it("records the prior subject scale so cleanup can restore it", () => {
    expect(applyForceRing({ ring: { subject: { scale: 1 } } }, "#fff").flags[MOD].ringBefore.subjectScale).toBe(1);
  });
});

