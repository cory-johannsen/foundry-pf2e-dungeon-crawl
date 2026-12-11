import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #1592: Drench on a single 5-foot square -- one candidate per fire-bearing square.
const HTML = "<p>The wisp puts out all fires in a single 5-foot square.</p>";
const entry = {
  key: "drench|test-wisp", name: "Drench", source: "x", cost: 1, requirements: [], limitations: ["l"], reviewer: "r",
  summary: "Drench: put out all fires in a single 5-foot square",
  steps: [{ op: "extinguishFires", squareFeet: 5 }],
  fixture: { name: "Drench", cost: 1, descriptionHash: descriptionHash(HTML) },
};
const sq = (gx, gy, n = 1) => ({ gx, gy, x: gx * 100, y: gy * 100, fires: Array.from({ length: n }, (_, i) => ({ id: `t${gx}${gy}${i}` })) });

function setup(squares) {
  const item = { id: "i1", name: "Drench", system: { description: { value: HTML }, frequency: null } };
  const actor = { name: "Wisp", type: "npc", level: 1, getFlag: () => undefined, items: new Map() };
  const combatant = { id: "c1", actor, token: { id: "tk" } };
  const deps = {
    table: [entry],
    actorActionItems: () => [item],
    actionItemSlug: () => "drench",
    isAbilityRecharged: () => true,
    fireSquaresNear: vi.fn(() => squares),
  };
  return { combatant, deps, combat: { scene: {} } };
}
const build = (s) => buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);

describe("Drench single-square candidates (#1592)", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

  it("offers one candidate per fire-bearing square, in the deps' ranked order, with the Direct Halo shape", () => {
    const out = build(setup([sq(6, 5, 2), sq(5, 5), sq(4, 4)]));
    expect(out.map((c) => c.slug)).toEqual(["drench:on:6,5", "drench:on:5,5", "drench:on:4,4"]);
    expect(out[0]).toMatchObject({ type: "npcSelf", family: "prose", itemId: "i1", entryKey: "drench|test-wisp", mode: "on", cost: 1, point: { x: 600, y: 500 } });
    expect(out[0].summary).toBe("Drench: extinguish 2 fires in the square at 6,5");
    expect(out[1].summary).toBe("Drench: extinguish 1 fire in the square at 5,5");
  });

  it("offers nothing when no square holds a fire, or the deps cannot see squares", () => {
    expect(build(setup([]))).toEqual([]);
    const s = setup([sq(5, 5)]);
    delete s.deps.fireSquaresNear;
    expect(build(s)).toEqual([]);
  });

  it("does not consult the emanation dep for a square entry", () => {
    const s = setup([sq(5, 5)]);
    s.deps.fireSourcesNear = vi.fn(() => { throw new Error("must not be called"); });
    expect(build(s)).toHaveLength(1);
  });
});
