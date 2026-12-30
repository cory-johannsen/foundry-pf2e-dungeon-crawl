// #4353: the Juggernaut's Energy Projector through the REAL candidate path (getPendingAgentTurn -> parseBreathWeaponEffect with the actor -> the readyBreathWeapons push ->
// buildBreathWeaponCandidates) and the REAL executor dispatch (applyAgentDecision -> castBreathWeaponAndApplyDamage). The item is the verbatim pf2e 8.7.2 pack item.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { isAbilityRecharged } from "../scripts/combat-leaves-2.mjs";
import { installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

const { packsDir } = requirePf2eDataDir();
const PACK = JSON.parse(readFileSync(join(packsDir, "pathfinder-npc-core/engineer/juggernaut.json"), "utf8")).items.find((i) => i.name === "Energy Projector");

class DamageRoll {
  constructor(formula) { this.formula = formula; this.instances = [{ type: /\[(\w+)\]/.exec(formula)?.[1] ?? "untyped", total: 14 * 6 }]; }
  get total() { return this.instances[0].total; }
  async evaluate() { return this; }
  async alter(mult) { const r = new DamageRoll(this.formula); r.instances[0].total = Math.floor(this.total * mult); return r; }
}
let rechargeRoll = 3;
beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = rechargeRoll; return this; } async toMessage() {} };
});

/** A foe whose save statistics (reflex AND fortitude) record the roll and answer `outcome`. */
function foeAt(id, gx, gy, outcome = "failure") {
  const foe = makeCombatant({ id, gx, gy, disposition: 1 });
  const roll = (stat) => vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); void stat; });
  foe.actor.saves = { reflex: { roll: roll("reflex") }, fortitude: { roll: roll("fortitude") } };
  foe.actor.applyDamage = vi.fn(async () => {});
  return foe;
}

/** A Juggernaut at (0,1) with the real Projector, `flags` as given, `foes` and `allies` (disposition -1) placed on the grid. */
function scene({ flags, foes = [foeAt("foe", 2, 1)], allies = [] }) {
  const item = { ...structuredClone(PACK), id: "p1", slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
  const mover = makeCombatant({ id: "jug", gx: 0, gy: 1, disposition: -1, action: [item] });
  mover.actor.flags = flags;
  item.actor = mover.actor; // the live shape: an embedded Item's parent
  mover.actor.items = [item];
  mover.actor.items.get = (id) => [item].find((i) => i.id === id);
  const allyCombatants = allies.map(([id, gx, gy]) => makeCombatant({ id, gx, gy, disposition: -1 }));
  const combat = makeCombat(mover, [...foes, ...allyCombatants], { picks: [], actionsRemaining: 3, width: 20 });
  combat.turns = [mover, ...foes, ...allyCombatants];
  combat.scene.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((_d, i) => ({ id: `tpl${i}` })));
  combat.scene.deleteEmbeddedDocuments = vi.fn(async () => {});
  globalThis.game.scenes = { viewed: { id: "s" } };
  globalThis.game.settings = { get: () => 0 };
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  return { mover, foes, combat, item };
}
const candidateOf = async (combat) => (await getPendingAgentTurn(combat)).candidates.find((c) => c.id.startsWith("breathWeapon:"));
const power = (powerSource) => ({ system: { powerSource } });

describe("each power source offers the Projector with its own type, area and save (#4353)", () => {
  it.each([
    ["cold", "reflex", 30], ["fire", "reflex", 30], ["poison", "fortitude", 30], ["electricity", "reflex", 60],
  ])("%s: literal damage type, %s save, DC 31, cost 2", async (source, save) => {
    const { combat } = scene({ flags: power(source) });
    const c = await candidateOf(combat);
    expect(c, "the Projector must be offered").toBeTruthy();
    expect(c).toMatchObject({ type: "breathWeapon", damageFormula: "14d6", damageType: source, save, dc: 31, rechargeFormula: "1d4", cost: 2 });
  });
  it("a Juggernaut with no flag, or an invalid one, is not offered the Projector", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await candidateOf(scene({ flags: {} }).combat)).toBeUndefined();
    expect(await candidateOf(scene({ flags: power("acid") }).combat)).toBeUndefined();
  });
  it("the compendium shape (the Power Source item's rules, no flag) is not offered", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await candidateOf(scene({ flags: undefined }).combat)).toBeUndefined();
  });
});

describe("the area follows the source: the electricity line is placed as a 5 ft wide, 60 ft line (#4353)", () => {
  it("electricity is a line: foes on the aim line out to 60 ft are caught, one 10 ft off the line and one past 60 ft are not", async () => {
    const on = foeAt("on", 4, 1);
    const far = foeAt("far-on-line", 11, 1); // 55 ft
    const off = foeAt("off", 6, 3); // 10 ft off the line
    const past = foeAt("past", 14, 1); // 70 ft
    const { combat } = scene({ flags: power("electricity"), foes: [on, far, off, past] });
    const c = await candidateOf(combat);
    expect(c.affectedIds.sort()).toEqual(["far-on-line", "on"]);
  });
  it("an ally standing on the line is not in affectedIds", async () => {
    const { combat } = scene({ flags: power("electricity"), foes: [foeAt("on", 6, 1)], allies: [["friend", 3, 1]] });
    const c = await candidateOf(combat);
    expect(c.affectedIds).toEqual(["on"]);
  });
  it("electricity's candidate carries areaType line; a cone candidate names none (its old shape)", async () => {
    expect((await candidateOf(scene({ flags: power("electricity") }).combat)).areaType).toBe("line");
    expect((await candidateOf(scene({ flags: power("fire") }).combat)).areaType).toBeUndefined();
  });
});

describe("executing the offered Projector (#4353)", () => {
  const run = async (source, outcome = "failure") => {
    const foe = foeAt("foe", 2, 1, outcome);
    const w = scene({ flags: power(source), foes: [foe] });
    const c = await candidateOf(w.combat);
    await applyAgentDecision(w.combat, "jug", c.id, "r");
    return { foe, w };
  };
  it("poison rolls the target's FORTITUDE save and deals poison damage", async () => {
    const { foe } = await run("poison");
    expect(foe.actor.saves.fortitude.roll).toHaveBeenCalled();
    expect(foe.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(foe.actor.applyDamage.mock.calls[0][0].damage.formula).toBe("(14d6)[poison]");
  });
  it.each(["cold", "fire", "electricity"])("%s rolls the target's REFLEX save and deals its own type", async (source) => {
    const { foe } = await run(source);
    expect(foe.actor.saves.reflex.roll).toHaveBeenCalled();
    expect(foe.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(foe.actor.applyDamage.mock.calls[0][0].damage.formula).toBe(`(14d6)[${source}]`);
  });
  it("a basic save: success halves, critical failure doubles, critical success is nothing", async () => {
    expect((await run("fire", "success")).foe.actor.applyDamage.mock.calls[0][0].damage.total).toBe(42);
    expect((await run("fire", "criticalFailure")).foe.actor.applyDamage.mock.calls[0][0].damage.total).toBe(168);
    expect((await run("fire", "criticalSuccess")).foe.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("the electricity line is executed: its target saves and takes electricity damage", async () => {
    const { foe } = await run("electricity");
    expect(foe.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(foe.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  // The area SHAPE reaches the save only as `area.shape` (cover reads just `area.origin`, identical for a cone and a line), so it has no observable effect; it is pinned at source.
  it("source pin: the candidate's areaType reaches castBreathWeaponAndApplyDamage and saveAreaFor", () => {
    const loop = readFileSync(new URL("../scripts/combat-agent-loop.mjs", import.meta.url), "utf8");
    const exec = readFileSync(new URL("../scripts/combat-strike-executors.mjs", import.meta.url), "utf8");
    expect(loop).toContain('candidate.areaType ?? "cone", // #4353');
    expect(exec).toContain('saveAreaFor(combat, combatant, areaType === "line" ? "line" : "cone", areaCtx); // #4353');
  });
  it("recharge: unavailable for the rolled 1d4 rounds, then offered again", async () => {
    rechargeRoll = 3;
    const { w } = await run("cold");
    const slug = Object.keys(w.combat.getFlag("pf2e-dungeon-crawl", "abilityRecharge")?.["jug"] ?? {})[0];
    expect(slug).toBeTruthy();
    for (const [round, ready] of [[1, false], [2, false], [3, false], [4, true]]) {
      w.combat.round = round;
      expect(isAbilityRecharged(w.combat, "jug", slug), `round ${round}`).toBe(ready);
    }
    w.combat.round = 1;
    expect(await candidateOf(w.combat)).toBeUndefined();
    w.combat.round = 4;
    expect(await candidateOf(w.combat)).toBeTruthy();
  });
});
