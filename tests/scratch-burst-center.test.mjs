// #4483: the one-shot burst centre override and its single seam in applyAgentDecision's candidate lookup.
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { setBurstCenter, clearBurstCenter, withBurstCenter } from "../scripts/scratch-burst-center.mjs";

const combat = { id: "k1" };
const cand = () => ({ id: "castArea:fireball:opponent:f1", type: "castArea", cost: 2, centerType: "opponent", centerId: "f1", affectedIds: ["f1"], affectedAllyIds: [] });
const PATCH = { centerType: "opponent", centerId: "f2", affectedIds: ["f2", "f3"], affectedAllyIds: ["a1"] };

beforeEach(() => { clearBurstCenter("k1"); clearBurstCenter("k2"); });

describe("withBurstCenter", () => {
  it("returns the SAME candidate reference when there is no override (an ordinary decision is untouched)", () => {
    const c = cand();
    expect(withBurstCenter(combat, "cb1", c)).toBe(c);
  });
  it("a falsy candidate comes back as it is (the lookup's own `if (!candidate)` still works)", () => {
    expect(withBurstCenter(combat, "cb1", undefined)).toBeUndefined();
    expect(withBurstCenter(combat, "cb1", null)).toBeNull();
  });
  it("applies the patch over the candidate, keeps its id and other fields, and does not mutate it", () => {
    const c = cand();
    setBurstCenter("k1", "cb1", c.id, PATCH);
    const out = withBurstCenter(combat, "cb1", c);
    expect(out).toMatchObject({ ...PATCH, id: c.id, type: "castArea", cost: 2 });
    expect(out).not.toBe(c);
    expect(c).toEqual(cand());
  });
  it("is consumed: a second lookup of the same id gets the production candidate", () => {
    const c = cand();
    setBurstCenter("k1", "cb1", c.id, PATCH);
    withBurstCenter(combat, "cb1", c);
    expect(withBurstCenter(combat, "cb1", c)).toBe(c);
  });
  it("never applies to another candidate id, another combatant or another combat (and those lookups do not consume it)", () => {
    const c = cand();
    setBurstCenter("k1", "cb1", c.id, PATCH);
    const other = { ...cand(), id: "castArea:fireball:opponent:f9" };
    expect(withBurstCenter(combat, "cb1", other)).toBe(other);
    expect(withBurstCenter(combat, "cb2", c)).toBe(c);
    expect(withBurstCenter({ id: "k2" }, "cb1", c)).toBe(c);
    expect(withBurstCenter(combat, "cb1", c)).toMatchObject(PATCH);
  });
  it("a changed board (the rebuilt candidate has a different id) never leaks the patch onto it", () => {
    const c = cand();
    setBurstCenter("k1", "cb1", c.id, PATCH);
    const rebuilt = { ...c, id: "castArea:fireball:opponent:f2" };
    expect(withBurstCenter(combat, "cb1", rebuilt)).toBe(rebuilt);
  });
  it("clearBurstCenter removes every override of that combat only", () => {
    const c = cand();
    setBurstCenter("k1", "cb1", c.id, PATCH);
    setBurstCenter("k1", "cb2", c.id, PATCH);
    setBurstCenter("k2", "cb1", c.id, PATCH);
    clearBurstCenter("k1");
    expect(withBurstCenter(combat, "cb1", c)).toBe(c);
    expect(withBurstCenter(combat, "cb2", c)).toBe(c);
    expect(withBurstCenter({ id: "k2" }, "cb1", c)).toMatchObject(PATCH);
  });
  it("a missing combat does not throw", () => {
    const c = cand();
    expect(withBurstCenter(null, "cb1", c)).toBe(c);
    expect(withBurstCenter(undefined, "cb1", c)).toBe(c);
  });
});

describe("the seam in applyAgentDecision (source pin)", () => {
  const src = readFileSync(new URL("../scripts/combat-agent-loop.mjs", import.meta.url), "utf8");
  it("withBurstCenter is called exactly once, on the candidate lookup line, and the next line is the original null guard", () => {
    expect(src.match(/withBurstCenter\(/g)).toHaveLength(1);
    const lines = src.split("\n");
    const at = lines.findIndex((l) => l.includes("withBurstCenter("));
    expect(lines[at]).toMatch(/^  const candidate = withBurstCenter\(combat, combatantId, pending\.candidates\.find\(\(c\) => c\.id === candidateId\)\);/);
    expect(lines[at + 1]).toBe("  if (!candidate) return null;");
    expect(lines[at - 1]).toBe("  if (!pending || pending.combatantId !== combatantId) return null;");
  });
});
