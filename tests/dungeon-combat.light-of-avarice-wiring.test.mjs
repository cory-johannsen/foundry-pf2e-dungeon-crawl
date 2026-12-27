// #2353: the dungeon-combat wiring of Light of Avarice end to end: the offer from the real prose vocabulary, the cast through
// applyAgentDecision (real Reflex save path), the glow flags and effects, then the victim's own turn: the Retch candidate in the
// candidate list and its dispatch (real Will save path).
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState } from "./helpers/feat-execution-fixture.mjs";
import { FakeCollection, MID, makeItem, makeActor, loaEffects, immunityEffects, grantedValues, useSpies } from "./helpers/light-of-avarice-world.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

useSpies(vi.fn);
const PACKS = resolvePf2eDataDir().packsDir;
const raw = readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8");
const nalfeshnee = JSON.parse(readFileSync(`${PACKS}/pathfinder-bestiary-2/nalfeshnee.json`, "utf8"));
const realLoa = nalfeshnee.items.find((i) => i.name === "Light of Avarice");
const NOW = 1000;

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => JSON.parse(raw) }));
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

/** Grafts this suite's live-shaped actor (Collection items, Set traits, async effect creation) onto a harness combatant. */
function graft(combatant, { traitList = [], items = [], saveOutcome = "failure", hasPlayerOwner = false, type } = {}) {
  const mine = makeActor({ id: combatant.id, name: combatant.id, type: type ?? combatant.actor.type, traitList, items, hasPlayerOwner });
  const harness = combatant.actor;
  const extras = { ...harness };
  for (const k of ["items", "itemTypes", "createEmbeddedDocuments", "deleteEmbeddedDocuments", "uuid", "id", "type", "system"]) delete extras[k];
  Object.assign(mine, extras);
  mine.system = { ...harness.system, traits: { ...harness.system.traits, value: [...traitList] } };
  const action = harness.itemTypes.action;
  mine.itemTypes = { weapon: [], action, feat: [], get effect() { return Array.from(mine.items).filter((i) => i.type === "effect"); } };
  for (const a of action) mine.addItem(a);
  const roll = (slug) => vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: saveOutcome } } } }); return { total: 15 }; });
  mine.saves = { reflex: { roll: roll("reflex") }, will: { roll: roll("will") }, fortitude: { roll: roll("fortitude") } };
  combatant.actor = mine;
  combatant.token.id = combatant.id;
  combatant.token.actor = mine;
  return mine;
}

function build({ saveOutcome = "failure", heroItems, loot = [] } = {}) {
  const loa = { ...structuredClone(realLoa), id: "loa1", type: "action", slug: null, uuid: "Actor.demon.Item.loa1", toMessage: vi.fn(async () => {}) };
  loa.system.frequency.value = 1;
  loa.update = vi.fn(async function (changes) { if ("system.frequency.value" in changes) this.system.frequency.value = changes["system.frequency.value"]; });
  const demon = makeCombatant({ id: "demon", gx: 1, gy: 1, disposition: -1, action: [loa] });
  const hero = makeCombatant({ id: "hero", gx: 4, gy: 1, disposition: 1, type: "character" });
  graft(demon, { traitList: ["demon", "fiend"] });
  const sword = makeItem({ name: "Longsword", type: "weapon", carryType: "held", handsHeld: 1, level: 1 });
  graft(hero, { items: heroItems ?? [sword], saveOutcome });
  const combat = makeCombat(demon, [hero], { picks: [{ type: "npcSelf", slug: "light-of-avarice:on", targetId: null }], width: 24 });
  combat.turns = [demon, hero];
  combat.scene.tokens = new FakeCollection([demon.token, hero.token, ...loot]);
  return { combat, demon, hero, loa, sword };
}

describe("Light of Avarice through dungeon-combat (#2353)", () => {
  it("is offered with the real item text and an opponent's held item in 60 feet, and not once the use is spent", async () => {
    const { combat, demon, loa } = build();
    const pending = await api.getPendingAgentTurn(combat);
    expect(pending.npcSelfVocabulary).toEqual([expect.objectContaining({ family: "prose", entryKey: "light-of-avarice|nalfeshnee", cost: 2, mode: "on" })]);
    expect(pending.candidates.map((c) => c.id)).toContain("npcSelf:loa1");
    loa.system.frequency.value = 0;
    const spent = await api.getPendingAgentTurn(combat);
    expect(spent.npcSelfVocabulary).toEqual([]);
    expect(demon.id).toBe("demon");
  });

  it("casts: the holder rolls Reflex DC 34 through the real save path, the failed item glows and the holder is Sickened 2 and Slowed 1", async () => {
    const { combat, hero, sword, loa } = build({ saveOutcome: "failure" });
    await api.getPendingAgentTurn(combat);
    await api.applyAgentDecision(combat, "demon", "npcSelf:loa1", "r");
    expect(hero.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(hero.actor.saves.reflex.roll.mock.calls[0][0].dc).toEqual({ value: 34 });
    expect(sword.flags[MID].lightOfAvarice).toMatchObject({ sourceTokenId: "demon", expiresAtWorldTime: NOW + 60, combatId: "combat-1", expiresAtRound: 11 });
    const effects = loaEffects(hero.actor);
    expect(effects).toHaveLength(1);
    expect(grantedValues(effects[0])).toEqual({ sickened: 2, slowed: 1 });
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1 });
    expect(loa.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
  });

  it("a holder's successful save keeps the item unflagged and the holder unaffected", async () => {
    const { combat, hero, sword } = build({ saveOutcome: "success" });
    await api.getPendingAgentTurn(combat);
    await api.applyAgentDecision(combat, "demon", "npcSelf:loa1", "r");
    expect(sword.flags[MID].lightOfAvarice).toBeUndefined();
    expect(loaEffects(hero.actor)).toEqual([]);
  });

  it("the sickened victim's own turn offers Retch before End turn, and a critical success ends the sickness with a 24-hour immunity", async () => {
    const cast = build({ saveOutcome: "failure" });
    await api.getPendingAgentTurn(cast.combat);
    await api.applyAgentDecision(cast.combat, "demon", "npcSelf:loa1", "r");
    // now the victim acts: an AI-controlled creature on the other side
    const victim = cast.hero;
    victim.actor.type = "npc";
    victim.actor.saves.will.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "criticalSuccess" } } } }); return { total: 30 }; });
    const flags = { dungeonSlot: "slot-1", reactionUsed: {}, agentTurnState: { combatantId: "hero", round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [], counter: 1 } };
    const combat = { ...cast.combat, combatant: victim, getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; } };
    for (const c of combat.combatants) c.parent = combat;
    const pending = await api.getPendingAgentTurn(combat);
    const types = pending.candidates.map((c) => c.type);
    expect(types).toContain("retch");
    expect(types.indexOf("retch")).toBeLessThan(types.indexOf("endTurn"));
    await api.applyAgentDecision(combat, "hero", "retch:lightOfAvarice", "recover");
    expect(victim.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(victim.actor.saves.will.roll.mock.calls[0][0].dc).toEqual({ value: 29 });
    expect(loaEffects(victim.actor)).toEqual([]);
    expect(immunityEffects(victim.actor)).toHaveLength(1);
    expect(flags.agentTurnState.actionsRemaining).toBe(2);
  });
});

describe("the retch wiring is one line at each seam", () => {
  const src = readCombatSource();
  it("dungeon-combat.mjs wires the Retch candidates and dispatch, and nothing else of Light of Avarice", () => {
    expect(src.match(/withRetchCandidates\(/g)).toHaveLength(1);
    expect(src.match(/executeRetch\(/g)).toHaveLength(1);
    expect(src.match(/candidate\.type === "retch"/g)).toHaveLength(1);
    expect(src.match(/light-of-avarice/g).length).toBeLessThanOrEqual(2); // the import line(s) only
  });
});

// WRITTEN AFTER THE CODE (#2353): the per-hunk revert pass found these three small hunks survived, so each is pinned here.
describe("small seams of Light of Avarice (#2353, written after the code)", () => {
  it("a Nalfeshnee's real Light of Avarice is not also offered as a report-only area save", () => {
    const { combat, demon } = build();
    expect(api.computeReadyNpcAbilities(combat, demon, [])).toEqual({ readyAreaAbilities: [], readySingleTargetAbilities: [] });
  });

  it("the Retch candidate is classed as a plain action by the form restrictions", async () => {
    const { CANDIDATE_TYPE_CLASS, formRestrictionOf } = await import("../scripts/form-state.mjs");
    expect(CANDIDATE_TYPE_CLASS.retch).toBe("other");
    expect(formRestrictionOf({ type: "retch" })).toEqual([]);
  });

  it("the action log reads a performed Retch's text and a public label", async () => {
    const { describeAgentAction, publicActionLabel } = await import("../scripts/agent-action-display.mjs");
    expect(describeAgentAction({ type: "retch" }, { performed: true, text: "Goblin retches: Sickened 1", tone: "success" })).toMatchObject({ result: { text: "Goblin retches: Sickened 1", tone: "success" } });
    expect(publicActionLabel({ type: "retch", name: "Retch", summary: "Retch (Will DC 29)" })).toBe("Retch");
  });
});
