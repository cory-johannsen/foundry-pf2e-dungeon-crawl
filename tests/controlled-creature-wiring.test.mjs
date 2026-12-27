import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, controlledCore, getPendingAgentTurn, autoPlayCombatantTurnIfDue } from "../scripts/dungeon-combat.mjs";
import { setStrikeSaveTable, validateStrikeSaveTable } from "../scripts/npc-strike-save.mjs";
import { controlledOf, registerControlledHooks } from "../scripts/controlled-creature.mjs";
import { sameSideAs, combatantAllies } from "../scripts/combat-primitives.mjs";
import { combatantOpponents } from "../scripts/combat-leaves.mjs";
import { areHostile } from "../scripts/force-hostility.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #2965 Task 5: the real seams, run together. A Specter's Spectral Corruption (the shipped row, the real item text) turns a critical
// failure into an unlimited thrall; the real side helpers swap its side; the real pf2e.endTurn / pf2e.startTurn handlers (through
// registerControlledHooks with dungeon-combat's own controlledCore) re-save it free; Stupefied 2 for 1 hour follows. Only the Strike
// and the saves are scripted. It fails while any seam line or the table rows are absent.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const FIX = load("tests/fixtures/spectral-corruption-items.json").creatures[0];
const TABLE = validateStrikeSaveTable(load("data/npc-strike-save-abilities.json")).entries;
const M = "pf2e-dungeon-crawl";

beforeEach(() => { installStrikeGlobals(); setStrikeSaveTable(TABLE); globalThis.CONFIG.PF2E.actionTraits = { incapacitation: "Incapacitation", mental: "Mental" }; });
afterEach(() => setStrikeSaveTable(null));

function world() {
  const item = ability({ name: "Spectral Corruption", description: FIX.spectralCorruption.description, cost: 2, traits: FIX.spectralCorruption.traits });
  const blow = strike("vile-touch", { outcomes: ["success"], damageTypes: ["void"] });
  const pc = opponent("pc", 2, 1, { saveOutcome: "criticalFailure", hp: 40 });
  const ally = opponent("ally", 2, 2, {});
  const store = {};
  for (const c of [pc, ally]) {
    c.actor.system.traits = { value: [] };
    c.actor.system.attributes.hp = { value: c.actor.system.attributes.hp.value, max: 40, temp: 0 };
    c.actor.attributes = { immunities: [], hp: c.actor.system.attributes.hp };
    c.actor.applyDamage = vi.fn(async ({ damage }) => { c.actor.system.attributes.hp.value -= Number(damage?.total) || 0; });
  }
  const flags = {};
  pc.getFlag = (m, k) => (m === M ? structuredClone(flags[k]) : undefined);
  pc.setFlag = vi.fn(async (m, k, v) => { flags[k] = structuredClone(v); });
  pc.unsetFlag = vi.fn(async (m, k) => { delete flags[k]; });
  pc.name = "pc";
  const { npc, combat } = setup({ item, strikes: [blow], opponents: [pc], allies: [ally], picks: [{ type: "npcStrike", slug: "spectral-corruption", targetId: "pc" }] });
  npc.name = "Specter";
  npc.actor.system.attributes.hp = { value: 60, max: 60, temp: 0 };
  npc.actor.update = vi.fn(async () => {});
  combat.scene = combat.scene ?? { id: "s1" };
  combat.getFlag = ((orig) => (m, k) => (k === "encounterId" ? "e1" : orig(m, k)))(combat.getFlag);
  return { npc, pc, ally, combat, flags };
}
const fakeHooks = () => { const on = {}; return { on: (n, f) => (on[n] ??= []).push(f), fire: async (n, ...a) => { for (const f of on[n] ?? []) await f(...a); } }; };

describe("Spectral Corruption through the real seams", () => {
  it("a critical failure makes an unlimited thrall: sides swap, the turn is the AI's, and the end-of-turn re-save frees it with Stupefied 2", async () => {
    const w = world();
    expect((await getPendingAgentTurn(w.combat)).npcStrikeVocabulary).toContainEqual(expect.objectContaining({ shape: "strikeThenSave", targetId: "pc" }));
    await applyAgentDecision(w.combat, "npc", "npcStrike:ab1:pc", "r");
    expect(controlledOf(w.pc)).toMatchObject({ controllerId: "npc", kind: "unlimited" });
    // the swap, through every side helper
    expect(sameSideAs(w.combat, w.pc, w.npc)).toBe(true);
    expect(sameSideAs(w.combat, w.pc, w.ally)).toBe(false);
    expect(areHostile(w.combat, w.pc, w.ally)).toBe(true); // pc now fights for the specter's (hostile) force against its party-side former ally
    expect(combatantOpponents(w.combat, w.pc).map((c) => c.id)).toContain("ally");
    expect(combatantAllies(w.combat, w.pc).map((c) => c.id)).toContain("npc");
    // the turn: a thrall without an agentControlled flag is still played by the module
    const mode = controlledOf(w.pc) && (await import("../scripts/controlled-creature.mjs")).controlledTurnMode(w.combat, w.pc);
    expect(mode).toBe("ai");
    // the hooks: the thrall's turn ends, its Will DC 24 save succeeds, control and the Controlled condition go, Stupefied 2 comes
    const hooks = fakeHooks();
    registerControlledHooks(hooks, { isGm: () => true, deps: controlledCore });
    w.pc.actor.saves.will.roll = vi.fn(async () => ({ degreeOfSuccess: 2 })); // success on the re-save
    w.pc.actor.increaseCondition.mockClear();
    await hooks.fire("pf2e.startTurn", w.pc, w.combat);
    await hooks.fire("pf2e.endTurn", w.pc, w.combat);
    expect(w.pc.actor.saves.will.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 24 } }));
    expect(controlledOf(w.pc)).toBeNull();
    expect(sameSideAs(w.combat, w.pc, w.ally)).toBe(true);
    expect(w.pc.actor.decreaseCondition).toHaveBeenCalledWith("controlled", { forceRemove: true });
    expect(w.pc.actor.increaseCondition.mock.calls.map(([s, o]) => [s, o?.value ?? null])).toContainEqual(["stupefied", 2]);
  });
  it("a failure ends at the end of the thrall's next turn, the specter falling frees it with no Stupefied", async () => {
    const w = world();
    w.pc.saveOutcomeOverride = true;
    w.pc.actor.saves.will.roll = vi.fn(async () => ({ degreeOfSuccess: 1 })); // failure
    await applyAgentDecision(w.combat, "npc", "npcStrike:ab1:pc", "r");
    expect(controlledOf(w.pc)).toMatchObject({ kind: "untilEndOfNextTurn" });
    const hooks = fakeHooks();
    registerControlledHooks(hooks, { isGm: () => true, deps: controlledCore });
    w.pc.actor.increaseCondition.mockClear();
    w.npc.isDefeated = true;
    await hooks.fire("updateCombatant", w.npc, { defeated: true });
    expect(controlledOf(w.pc)).toBeNull();
    expect(w.pc.actor.increaseCondition).not.toHaveBeenCalled(); // no Stupefied
  });
  it("the seam lines are present in module.mjs and dungeon-combat.mjs", () => {
    const mod = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(mod).toMatch(/registerControlledHooks\(Hooks, \{ isGm: [^}]*deps: controlledCore \}\)/);
    expect(mod).toMatch(/safeRegister\("registerControlledHooks"/);
    const dc = readCombatSource();
    expect(dc).toMatch(/poolOf: actorHpPool, tempHp: writeLargerTempHp, control: applyControlOutcome/);
    for (const [file, re] of [["combat-primitives.mjs", /sameSideAs\(combat, a, b\) \{\n  \[a, b\] = \[sideCombatant/], ["force-hostility.mjs", /\[a, b\] = \[sideCombatant\(combat, a\), sideCombatant\(combat, b\)\]/], ["combat-leaves.mjs", /sideCombatant\(combat, combatant\)\.token\?\.disposition/]]) {
      expect(readFileSync(new URL(`../scripts/${file}`, import.meta.url), "utf8"), file).toMatch(re);
    }
  });
});

// #3531: the fallback turn's call sites in dungeon-combat.mjs (call-through lines only, #2388).
describe("#3531 playHeuristicTurn call sites", () => {
  const src = readCombatSource();
  // #2728 PR 12: playHeuristicTurn moved to combat-agent-loop.mjs, which follows the core in the combined source, so the "// --- Task 3" marker (still in the core) no longer
  // follows it: the body now ends at the function's own closing brace (the first column-0 `}` line after its start).
  const bodyStart = src.indexOf("export async function playHeuristicTurn(");
  const body = src.slice(bodyStart, src.indexOf("\n}\n", bodyStart) + 3);
  it("imports heuristicThrallOrders once and calls it once inside playHeuristicTurn", () => {
    expect(src.match(/\bheuristicThrallOrders\b/g).length).toBe(2); // the import and the one call
    expect(body.match(/heuristicThrallOrders\(combat, combatant, target\.combatant\)/g)).toHaveLength(1);
    expect(body).toMatch(/endRefusedThrallTurn\(combat, combatant\)/);
    expect(body).toMatch(/canMove = .*strideAllowed/);
  });
});
