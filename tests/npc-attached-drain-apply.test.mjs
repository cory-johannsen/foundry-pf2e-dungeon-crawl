import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { applyBloodDrain } from "../scripts/npc-blood-drain-apply.mjs";
import { afterAttachedDrain } from "../scripts/attach-rider.mjs";
import { attachOf, setAttach } from "../scripts/attach-record.mjs";
import { makeCombatant, makeCombat } from "./helpers/attach-fixture.mjs";

// #2738 Task 3: the executor at the table's own numbers (damage, temp HP equal to the damage dealt, Drained 1 until healed) and the attach
// record marked `drained` only after a drain that landed.
const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
const E = (hash) => TABLE.find((e) => e.descriptionHash === hash);
const BLOODSEEKER = E("0d578a2937b1f2");
const BEE = E("1b9aa846b16296");

function run(entry, { dealt = 3, untilHealed = "applied", damageThrows = false } = {}) {
  const bug = makeCombatant({ id: "bug", gx: 2, gy: 2, size: "tiny" });
  const pc = makeCombatant({ id: "pc", gx: 3, gy: 2, size: "med", type: "character" });
  const combat = makeCombat([bug, pc]);
  const calls = [];
  const deps = {
    rollDamage: vi.fn(async (f, t) => { calls.push(["roll", f, t]); return {}; }),
    applyDamage: vi.fn(async () => { if (damageThrows) throw new Error("boom"); calls.push(["damage"]); return { dealt }; }),
    applyUntilHealed: vi.fn(async (_t, v) => { calls.push(["drained", v]); return untilHealed; }),
    grantTempHp: vi.fn(async (n) => { calls.push(["temp", n]); }),
    targetHasTrait: () => false,
  };
  return { bug, pc, combat, deps, calls, go: () => applyBloodDrain({ combatant: bug, item: { name: entry.name }, entry, target: pc }, deps) };
}

describe("the attached drains through the real executor", () => {
  it("Blood Drain (1d4): damage, Drained 1 until healed, temp HP equal to the damage dealt", async () => {
    const w = run(BLOODSEEKER, { dealt: 3 });
    const r = await w.go();
    expect(w.calls).toEqual([["roll", "1d4", "untyped"], ["damage"], ["drained", 1], ["temp", 3]]);
    expect(r).toMatchObject({ performed: true, tone: "success" });
  });
  it("Drain Fat (1d8+4): Drained 1 until healed and no temporary Hit Points", async () => {
    const w = run(BEE, { dealt: 9 });
    await w.go();
    expect(w.calls).toEqual([["roll", "1d8+4", "untyped"], ["damage"], ["drained", 1]]);
  });
  it("marks the attach drained after a landed drain", async () => {
    const w = run(BLOODSEEKER);
    await setAttach(w.combat, w.bug, w.pc, { bleedOnEnd: true });
    const r = await w.go();
    await afterAttachedDrain(w.combat, w.bug, BLOODSEEKER, r);
    expect(attachOf(w.combat, "bug").drained).toBe(true);
  });
  it("does not mark it after a drain that did nothing, or for an ability that is not an attached drain", async () => {
    const w = run(BLOODSEEKER, { dealt: 0, untilHealed: "failed" });
    await setAttach(w.combat, w.bug, w.pc, { bleedOnEnd: true });
    const r = await w.go();
    expect(r.tone).toBe("failure");
    await afterAttachedDrain(w.combat, w.bug, BLOODSEEKER, r);
    expect(attachOf(w.combat, "bug").drained).toBe(false);
    await afterAttachedDrain(w.combat, w.bug, { requires: "heldGrabbed" }, { tone: "success" });
    expect(attachOf(w.combat, "bug").drained).toBe(false);
  });
  it("is harmless without a record (a stale one cleared between the offer and the drain)", async () => {
    const w = run(BLOODSEEKER);
    const r = await w.go();
    await expect(afterAttachedDrain(w.combat, w.bug, BLOODSEEKER, r)).resolves.toBe(r);
    expect(attachOf(w.combat, "bug")).toBeNull();
  });
});
beforeEach(() => {});
