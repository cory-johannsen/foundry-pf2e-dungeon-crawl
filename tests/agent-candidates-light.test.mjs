import { describe, it, expect } from "vitest";
import { buildMovementCandidates, withLightFacts } from "../scripts/agent-candidates.mjs";

// #1424: light facts on movement candidates are information only. Stride
// candidates are posture-based (no destination square), so the facts describe
// the mover's current square and each target opponent's square.

const opponents = [
  { id: "a", name: "Ghoul", distanceSquares: 5 },
  { id: "b", name: "Cultist", distanceSquares: 1 },
];
const base = () => [
  ...buildMovementCandidates({ opponents, hazard: { distanceSquares: 1 }, hasRangedOrReach: true }),
  { id: "strike:claw:a", type: "strike", cost: 1, summary: "Claw Ghoul" },
  { id: "endTurn", type: "endTurn", cost: 0, summary: "End turn" },
];
const facts = {
  self: { light: "dark", magical: false },
  foes: {
    a: { foeLight: "dark", foeMagical: true, myViewOfFoe: "hidden", foeViewOfMe: "clear" },
    b: { foeLight: "bright", foeMagical: false, myViewOfFoe: "clear", foeViewOfMe: "concealed" },
  },
};

describe("withLightFacts", () => {
  it("returns the same candidates when there are no facts (setting off / unreadable)", () => {
    const list = base();
    expect(withLightFacts(list, null)).toBe(list);
    expect(withLightFacts(list, undefined)).toBe(list);
    expect(withLightFacts(list, {})).toBe(list);
  });
  it("adds light, magical, foeLight, myViewOfFoe, foeViewOfMe to a targeted stride candidate", () => {
    const out = withLightFacts(base(), facts);
    const approach = out.find((c) => c.id === "stride:approach:a");
    expect(approach).toMatchObject({ light: "dark", magical: false, foeLight: "dark", foeMagical: true, myViewOfFoe: "hidden", foeViewOfMe: "clear" });
    const retreat = out.find((c) => c.id === "stride:retreat:b");
    expect(retreat).toMatchObject({ foeLight: "bright", myViewOfFoe: "clear", foeViewOfMe: "concealed" });
  });
  it("the summary gains a suffix only for non-trivial facts", () => {
    const out = withLightFacts(base(), facts);
    expect(out.find((c) => c.id === "stride:approach:a").summary).toBe(
      "Move toward Ghoul (you are in darkness; target is in magical darkness; you see the target as hidden)",
    );
    expect(out.find((c) => c.id === "stride:retreat:b").summary).toBe("Move away from Cultist (you are in darkness; the target sees you as concealed)");
    const lit = withLightFacts(base(), {
      self: { light: "bright", magical: false },
      foes: { a: { foeLight: "bright", foeMagical: false, myViewOfFoe: "clear", foeViewOfMe: "clear" } },
    });
    expect(lit.find((c) => c.id === "stride:approach:a").summary).toBe("Move toward Ghoul");
    expect(lit.find((c) => c.id === "stride:approach:a")).toMatchObject({ light: "bright", magical: false, foeLight: "bright" });
  });
  it("the reposition stride carries only the mover's own square", () => {
    const rep = withLightFacts(base(), facts).find((c) => c.id === "stride:reposition");
    expect(rep).toMatchObject({ light: "dark", magical: false });
    expect(rep).not.toHaveProperty("foeLight");
    expect(rep.summary).toBe("Move away from the nearby hazard (you are in darkness)");
  });
  it("leaves every non-stride candidate untouched and does not mutate the input", () => {
    const list = base();
    const snapshot = JSON.stringify(list);
    const out = withLightFacts(list, facts);
    expect(JSON.stringify(list)).toBe(snapshot);
    expect(out.find((c) => c.id === "strike:claw:a")).toEqual({ id: "strike:claw:a", type: "strike", cost: 1, summary: "Claw Ghoul" });
    expect(out.find((c) => c.id === "endTurn")).toEqual({ id: "endTurn", type: "endTurn", cost: 0, summary: "End turn" });
  });
  it("a stride toward an opponent with no facts keeps only the mover's own square", () => {
    const out = withLightFacts(base(), { self: { light: "dim", magical: false }, foes: {} });
    const approach = out.find((c) => c.id === "stride:approach:a");
    expect(approach).toMatchObject({ light: "dim" });
    expect(approach).not.toHaveProperty("foeLight");
    expect(approach.summary).toBe("Move toward Ghoul (you are in dim light)");
  });
  it("tolerates junk without throwing", () => {
    expect(withLightFacts(null, facts)).toBeNull();
    expect(withLightFacts([null, 3], facts)).toEqual([null, 3]);
    expect(() => withLightFacts(base(), { self: 5, foes: null })).not.toThrow();
  });
});
