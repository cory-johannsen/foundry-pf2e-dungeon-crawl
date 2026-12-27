import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { computeNpcMoveEntries, executeNpcMoveCandidate } from "../scripts/dungeon-combat.mjs";
import { npcMoveDescriptorFor } from "../scripts/combat-leaves-4.mjs";
import { explainCombatantAbilityGates } from "../scripts/npc-ability-gates.mjs";
import { validateMoveSaveTable, setMoveSaveTable } from "../scripts/npc-move-save.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #2809 wiring: the live-shaped Kongamato with a target, through the REAL descriptor (data row -> moveSaveDescriptor), the real
// offer (computeNpcMoveEntries), the real planNpcMove and the real executor; only dice and saves are stubbed. It must FAIL while
// the row's endStrike, the descriptor's `optional` flag, the plan's optionalStrike or the executor's call-through line is absent.
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries } = validateMoveSaveTable(read("data/npc-move-save-abilities.json"));
const slice = read("tests/fixtures/npc-move-save-slice.json").entries;
const moveSlice = read("tests/fixtures/npc-move-ability-slice.json").entries;
const kongamato = () => { const f = slice.find((s) => s.name === "Wailing Dive" && s.actor === "Kongamato"); return Object.assign(structuredClone({ ...f.item, id: "ab1" }), { slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) }); };
const beak = () => {
  const s = makeStrike(makeWeapon({ id: "beak-w", slug: "beak" }), { reach: 15 });
  s.label = "Beak";
  for (const v of s.variants) v.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [] }); });
  return s;
};
const foe = (id, gx) => { const c = makeCombatant({ id, gx, gy: 0, disposition: 1 }); c.token.elevation = 0; c.actor.saves = { will: { roll: vi.fn(async () => ({ degreeOfSuccess: 1 })) } }; return c; };

function setup(strike) {
  const mid = foe("mid", 3), t = foe("t", 8);
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 0, disposition: -1, action: [kongamato()], actions: [strike] });
  mover.actor.system.movement.speeds = { fly: { value: 30 } };
  mover.token.elevation = 0;
  const combat = makeCombat(mover, [mid, t], { picks: [], width: 14, actionsRemaining: 3, mapIncrement: 0 });
  combat.scene.height = 100;
  combat.turns = [mover, mid, t];
  combat.combatants = Object.assign([mover, mid, t], { get: (id) => [mover, mid, t].find((c) => c.id === id) });
  return { mover, combat, mid, t };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } async toMessage() {} };
  globalThis.CONFIG.Dice.rolls = [class { constructor(f) { this.formula = f; } async evaluate() { this.total = 7; return this; } async alter() { return { total: 14 }; } }];
  setMoveSaveTable(entries);
});
afterEach(() => { setMoveSaveTable(null); vi.restoreAllMocks(); });

describe("the optional end Strike, end to end", () => {
  it("the row, the descriptor and the offer: Wailing Dive is offered as a move (not a Strike plan) with its optional beak clause", () => {
    const { combat, mover } = setup(beak());
    const d = npcMoveDescriptorFor(combat, mover, mover.actor.itemTypes.action[0]);
    expect(d.plan.strike).toEqual({ limbs: ["beak"], timing: "end", optional: true });
    const offered = computeNpcMoveEntries(combat, mover, [combat.combatants.get("t")], 3).filter((e) => e.itemId === "ab1");
    expect(offered).toHaveLength(1);
    expect(offered[0].kind).toBe("move");
    expect(offered[0].validPostures.some((v) => v.posture === "approach" && v.targetId === "t")).toBe(true);
  });
  it("executing it rolls the fly-over save and the beak Strike once, keeps moveStatus and the save lines", async () => {
    const strike = beak();
    const { combat, mover, mid } = setup(strike);
    const result = await executeNpcMoveCandidate(combat, mover, { itemId: "ab1", posture: "approach", targetId: "t", cost: 2 });
    expect(result.performed).toBe(true);
    expect(mid.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(strike.variants.map((v) => v.roll.mock.calls.length)).toEqual([1, 0, 0]);
    expect(result.attacks).toBe(1);
    expect(result.moveStatus).toBe("moved");
    expect(result.riders.join(" ")).toMatch(/mid/);
  });
  it("Water Sprint is a reviewed movement ability since #3258 (a required end Strike over smooth water; see tests/water-sprint.test.mjs)", () => {
    const { combat, mover } = setup(beak());
    const sprint = moveSlice.find((e) => e.actor === "Bog Strider" && e.name === "Water Sprint");
    expect(npcMoveDescriptorFor(combat, mover, { name: "Water Sprint", id: "ws", ...sprint.item }).plan).toMatchObject({ overWaterOnly: true, strike: { limbs: [], timing: "end" } });
  });
});

describe("the #2970 gate printout", () => {
  it("an optional end Strike is no gate: a dive that is not offered reports no Strike-plan reason, only the move-save pair lines of #3676 (each pair once)", async () => {
    const { combat, mover, t } = setup(beak());
    const alone = [mover, t]; // one opponent, beside the mover: the plain approach is 'blocked', which a REQUIRED Strike plan reports as "plan: ..."
    t.token.x = 100;
    combat.combatants = Object.assign(alone, { get: (id) => alone.find((c) => c.id === id) });
    combat.turns = alone;
    globalThis.game.scenes = { viewed: { id: "s" } };
    globalThis.game.combat = combat;
    const rows = await explainCombatantAbilityGates(combat, mover, {});
    const row = rows.find((r) => r.ability === "Wailing Dive" && r.vocabulary === "npcMove");
    expect(row, "a printout row for Wailing Dive").toBeTruthy();
    // #3676: the plain approach is "blocked" and the retreat has "no-route": the move-save pair lines say so, once each (a required-Strike plan block would print them a second time).
    expect(row.reasons.filter((r) => r.startsWith("plan:"))).toEqual(["plan: approach vs t: blocked", "plan: retreat vs t: no-route"]);
    expect(row.reasons.at(-1)).toBe("path-hit: no posture and target pair has a route that catches an enemy");
  });
});

describe("the call-through in dungeon-combat.mjs", () => {
  const src = readCombatSource();
  it("is one line after the move block's post-move steps, importing takeOptionalEndStrike once and passing executeNpcMoveStrike", () => {
    expect(src.match(/takeOptionalEndStrike/g)).toHaveLength(2); // the import and the one call
    expect(src.match(/^import \{ takeOptionalEndStrike \} from "\.\/npc-optional-end-strike\.mjs";/gm)).toHaveLength(1);
    const call = src.split("\n").filter((l) => /await takeOptionalEndStrike\(/.test(l));
    expect(call).toHaveLength(1);
    expect(call[0]).toContain("planned.optionalStrike || planned.strikeSkipped");
    expect(call[0]).toContain("strike: executeNpcMoveStrike");
    expect(src.indexOf("await finishMoveSave(")).toBeLessThan(src.indexOf("await takeOptionalEndStrike("));
  });
});
