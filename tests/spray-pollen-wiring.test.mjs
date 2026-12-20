// #2764 WIRING (lesson #2663: a rule that exists but is never reached passes unit tests and fails live): Spray Pollen (the creeper's and the
// Snapdrake's) and Bore into Brain through the REAL entry points the game uses. Offering: getPendingAgentTurn. Execution: applyAgentDecision
// (the real save roller, degree applier, effect creator, affliction deps). The clock: registerOngoingHooks with the real ONGOING_SCHEDULE_CORE.
// The hostile-action rule: the real createChatMessage handler. Real pf2e 8.7.2 items, the shipped tables. Nothing here calls an executor directly.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setOngoingTable, ongoingOf, validateOngoingTable } from "../scripts/npc-ongoing-effects.mjs";
import { validateSaveOverridesTable, setSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";
import { computeReadyNpcAbilities } from "../scripts/combat-leaves-3.mjs";
import { registerOngoingHooks, scheduleDeps } from "../scripts/ongoing-schedule.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { wiredBoard, MODULE_ID, Collection } from "./helpers/ongoing-fixture.mjs";
import { turnState } from "./helpers/feat-execution-fixture.mjs";

const data = checkPf2eDataDir();
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-ongoing-effects": load("data/npc-ongoing-effects.json"), "npc-afflictions.json": load("data/npc-afflictions.json"), "npc-grab-save-abilities": load("data/npc-grab-save-abilities.json") };
const packActor = (rel) => JSON.parse(readFileSync(`${data.packsDir}/${rel}`, "utf8"));
const packSystem = (rel, name) => structuredClone(packActor(rel).items.find((i) => i.name === name).system);

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => { setOngoingTable(null); setSaveOverridesTable(validateSaveOverridesTable(load("data/npc-save-overrides.json")).entries); });
afterEach(() => { setOngoingTable(null); setSaveOverridesTable([]); vi.restoreAllMocks(); });

const pending = async (s) => api.getPendingAgentTurn(s.combat);
const ongoing = (p) => p.npcSelfVocabulary.filter((e) => e.family === "ongoing");
const lines = () => globalThis.ChatMessage.create.mock.calls.map((c) => c[0]?.content ?? "").join("\n");
const pickAndDecide = async (s, targetId, slugOf = (p) => ongoing(p)[0].slug) => {
  const p = await pending(s);
  turnState(s.combat).maneuverPicks = [{ type: "npcSelf", slug: slugOf(p), targetId, rationale: "r" }];
  await api.getPendingAgentTurn(s.combat);
  return api.applyAgentDecision(s.combat, "src", `npcSelf:${s.item.id}:${targetId}`, "r");
};
/** The board's foes only roll Will; give them the other two saves the same scripted way. */
function withSaves(s) {
  for (const t of s.targets) for (const stat of ["fortitude", "reflex"]) t.actor.saves[stat] = { ...t.actor.saves.will, roll: t.actor.saves.will.roll };
}

describe.each([[false], [true]])("the creeper's Spray Pollen through the real entries (live shape %s)", (live) => {
  const foes = [{ id: "foe", gx: 1 }, { id: "foe2", gx: 2 }];
  it("is offered once by the real turn builder as an ongoing entry (a line catching both), and never also by the report-only save reader", async () => {
    const s = wiredBoard({ ability: "creeper-spray", live, foes });
    const out = ongoing(await pending(s));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: "npcSelf", family: "ongoing", name: "Spray Pollen", cost: 2 });
    expect(out[0].affectedIds.sort()).toEqual(["foe", "foe2"]);
    setOngoingTable(validateOngoingTable(TABLES["npc-ongoing-effects"]).entries);
    const ready = computeReadyNpcAbilities(s.combat, s.src, s.targets);
    expect([...ready.readySingleTargetAbilities, ...ready.readyAreaAbilities]).toEqual([]);
  });
  it("a failed Will DC 20 save: Fascinated, a record effect with the turn-end save, the card, two actions spent", async () => {
    const s = wiredBoard({ ability: "creeper-spray", live, foes, degrees: { foe: "failure", foe2: "success" } });
    await pickAndDecide(s, "foe");
    expect(s.byId("foe").actor.getCondition("fascinated")).toBeTruthy();
    expect(s.byId("foe2").actor.getCondition("fascinated")).toBeFalsy();
    expect(s.combat.getFlag(MODULE_ID, "npcAbilityImmunity")[s.item.id].foe2).toBe(1000 + 86400); // the success's 24-hour immunity
    expect(s.created).toHaveLength(1);
    expect(ongoingOf(s.created[0].doc)).toMatchObject({ key: "ongoing|spray-pollen|yellow-musk-creeper-13f7", turnEndSave: true, expiresAt: null, nextSaveAt: null, outcome: "failure" });
    expect(turnState(s.combat).actionsRemaining).toBe(1);
    expect(s.combat.getFlag(MODULE_ID, "agentLog").at(-1).result.text).toMatch(/foe fails the Will DC 20 save \(Fascinated \(unlimited duration\); a new save at the end of each of its turns/);
  });
  function hooksFor(s) {
    const handlers = {};
    registerOngoingHooks({ on: (n, f) => (handlers[n] = f) }, { isActiveGM: () => true, deps: () => scheduleDeps(api.ONGOING_SCHEDULE_CORE) });
    globalThis.game.actors = live ? new Collection(s.targets.map((t) => t.actor)) : s.targets.map((t) => t.actor);
    return handlers;
  }
  it("the real pf2e.endTurn hook rolls the carrier's new save: a success ends it and records the 24-hour immunity through the real core; a failure keeps it", async () => {
    const s = wiredBoard({ ability: "creeper-spray", live, foes, degrees: { foe: "failure" } });
    await pickAndDecide(s, "foe");
    const foe = s.byId("foe");
    const handlers = hooksFor(s);
    s.setDegree("foe", "failure");
    await handlers["pf2e.endTurn"](foe, s.combat);
    expect(foe.actor.getCondition("fascinated")).toBeTruthy();
    expect(lines()).toMatch(/foe fails the new Will DC 20 save: Spray Pollen stays/);
    s.setDegree("foe", "success");
    await handlers["pf2e.endTurn"](foe, s.combat);
    expect(foe.actor.getCondition("fascinated")).toBeFalsy();
    expect(foe.actor.itemTypes.effect).toEqual([]);
    expect(s.combat.getFlag(MODULE_ID, "npcAbilityImmunity")[s.item.id].foe).toBe(1000 + 86400);
    expect(lines()).toMatch(/foe succeeds the new Will DC 20 save: Spray Pollen ends/);
  });
  it("the real attack-roll handler: an attack on the carrier by the creeper ends a failure; a critical failure keeps it; an ally of the carrier attacked ends it too", async () => {
    const attack = (targetTok, speakerTok) => ({ flags: { pf2e: { context: { type: "attack-roll", target: { token: `Scene.s.Token.${targetTok}` } } } }, speaker: { scene: "s", token: speakerTok } });
    for (const [victim, expectFree] of [["tok-foe", true], ["tok-foe2", true]]) {
      const s = wiredBoard({ ability: "creeper-spray", live, foes, degrees: { foe: "failure", foe2: "success" } });
      await pickAndDecide(s, "foe");
      globalThis.game.combats = { contents: [s.combat] };
      s.combat.scene.id = "s";
      s.byId("foe").tokenId = "tok-foe"; s.byId("foe2").tokenId = "tok-foe2"; s.src.tokenId = "tok-src";
      await api.handleAttackEndsCompulsion(attack(victim, "tok-src"));
      expect(s.byId("foe").actor.getCondition("fascinated") == null).toBe(expectFree);
    }
    const crit = wiredBoard({ ability: "creeper-spray", live, foes, degrees: { foe: "criticalFailure" } });
    await pickAndDecide(crit, "foe");
    globalThis.game.combats = { contents: [crit.combat] };
    crit.combat.scene.id = "s";
    crit.byId("foe").tokenId = "tok-foe"; crit.src.tokenId = "tok-src";
    await api.handleAttackEndsCompulsion(attack("tok-foe", "tok-src"));
    expect(crit.byId("foe").actor.getCondition("fascinated")).toBeTruthy();
  });
});

describe.skipIf(data.missing).each([[false], [true]])("the Snapdrake's Spray Pollen through the real entries (live shape %s)", (live) => {
  const snap = (over = {}) => wiredBoard({ ability: "creeper-spray", live, foes: [{ id: "foe", gx: 2 }, { id: "foe2", gx: 3 }], itemOver: (i) => {
    i.name = "Spray Pollen"; i.system = packSystem("rage-of-elements-bestiary/snapdrake.json", "Spray Pollen"); if (live) i.traits = new Set(i.system.traits.value);
    Object.assign(i, over);
  } });
  it("is offered by the real turn builder as one 2-action cone ability catching both foes, not as an ongoing entry", async () => {
    const s = snap();
    withSaves(s);
    const p = await pending(s);
    expect(ongoing(p)).toEqual([]);
    const area = p.npcAbilityVocabulary.filter((e) => e.name === "Spray Pollen");
    expect(area).toHaveLength(1);
    expect(area[0]).toMatchObject({ cost: 2 });
    expect(area[0].affectedIds.sort()).toEqual(["foe", "foe2"]);
  });
  it("a failed Reflex DC 25 save exposes the foe to Snapdrake Pollen (a marker, stage 1 after the Fortitude DC 25 save), a success exposes nobody; the recharge is set", async () => {
    const s = snap();
    withSaves(s);
    s.setDegree("foe", "failure"); s.setDegree("foe2", "success");
    const p = await pending(s);
    const entry = p.npcAbilityVocabulary.find((e) => e.name === "Spray Pollen");
    turnState(s.combat).maneuverPicks = [{ type: "npcAbility", slug: entry.slug, targetId: null, rationale: "r" }];
    await api.getPendingAgentTurn(s.combat);
    await api.applyAgentDecision(s.combat, "src", `npcAbility:${s.item.id}`, "r");
    const markers = (id) => s.byId(id).actor.itemTypes.effect.filter((e) => e.flags?.[MODULE_ID]?.affliction);
    expect(markers("foe2")).toEqual([]);
    expect(s.byId("foe").actor.getCondition("dazzled")).toBeTruthy();
    expect(s.combat.getFlag(MODULE_ID, "abilityRecharge")?.src?.[entry.slug]?.availableAtRound).toBeGreaterThan(s.combat.round);
    expect(s.byId("foe").actor.saves.fortitude.roll).toHaveBeenCalled(); // the affliction's own initial save
    expect((await pending(s)).npcAbilityVocabulary.filter((e) => e.name === "Spray Pollen")).toEqual([]); // recharging: not offered again this round
  });
});

describe.skipIf(data.missing).each([[false], [true]])("Bore into Brain through the real entries (live shape %s)", (live) => {
  const bore = (foeOver = {}) => wiredBoard({ ability: "creeper-spray", live, foes: [{ id: "foe", gx: 1, traits: ["humanoid"], ...foeOver }], itemOver: (i) => {
    i.name = "Bore into Brain"; i.system = packSystem("pathfinder-bestiary-2/yellow-musk-creeper.json", "Bore into Brain"); if (live) i.traits = new Set(i.system.traits.value);
  } });
  const sized = (s) => { for (const t of s.targets) { Object.defineProperty(t.actor, "conditions", { get: () => t.actor.itemTypes.condition, configurable: true }); // the live actor.conditions (the board has only itemTypes.condition)
     t.actor.system.traits.size = { value: "med" }; if (live) t.actor.size = "med"; } return s; }; // the board's creatures carry no size or conditions getter
  const grab = (p) => p.npcSelfVocabulary.filter((e) => e.name === "Bore into Brain");
  it("is offered against an Unconscious humanoid in reach, not a conscious one, an animal or one out of reach", async () => {
    const s = sized(bore());
    withSaves(s);
    await s.byId("foe").actor.increaseCondition("unconscious");
    const out = grab(await pending(s));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ family: "grabSave", cost: 3, targetId: "foe" });
    expect(grab(await pending(sized(bore())))).toEqual([]);
    const animal = sized(bore({ traits: ["animal"] })); await animal.byId("foe").actor.increaseCondition("unconscious");
    expect(grab(await pending(animal))).toEqual([]);
    const far = sized(bore({ gx: 4 })); await far.byId("foe").actor.increaseCondition("unconscious");
    expect(grab(await pending(far))).toEqual([]);
  });
  it("a failed Fortitude DC 18 save through the real decision path: Stupefied 1, a marker, all three actions spent and the card line", async () => {
    const s = sized(bore());
    withSaves(s);
    await s.byId("foe").actor.increaseCondition("unconscious");
    await pickAndDecide(s, "foe", (p) => grab(p)[0].slug);
    expect(s.byId("foe").actor.getCondition("stupefied").value).toBe(1);
    expect(turnState(s.combat).actionsRemaining).toBe(0);
    expect(s.created.some((c) => c.source.flags?.[MODULE_ID]?.boreIntoBrain)).toBe(true);
    expect(s.combat.getFlag(MODULE_ID, "agentLog").at(-1).result.text).toMatch(/foe fails the Fortitude DC 18 save; Stupefied 1/);
  });
});
