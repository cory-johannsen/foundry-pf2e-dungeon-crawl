import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Ajv from "ajv";

vi.mock("../scripts/npc-step.mjs", async (importOriginal) => ({ ...(await importOriginal()), runStepOutcome: vi.fn(async () => "Steps") }));

import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { runStepOutcome } from "../scripts/npc-step.mjs";
import { validateCheckTable, setCheckTable, checkEntryFor, moduleEffectsOf, toDegree, stepsOf } from "../scripts/npc-check-abilities.mjs";
import { makeIncomingAttackHandler, setIncomingEndsTable, validateIncomingEndsTable } from "../scripts/incoming-attack-lifecycle.mjs";
import { THREATENING_DANCE_TEXT } from "../scripts/module-off-guard-effect.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3627: Amihan and Maalya's Threatening Dance through the real check family: the real pf2e 8.7.2 item (slice fixture), the shipped table, the shipped
// lifecycle table. Live shapes: the dancer's skills.performance statistic (what rollSkillTotal reads: pf2e builds it from system.skills.performance.base 32),
// a foe's saves.will.dc.value, effects as embedded documents with flags and delete.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/npc-check-abilities-slice.json").entries;
const RAW = load("data/npc-check-abilities.json");
const TABLE = validateCheckTable(RAW).entries;
const ENDS = validateIncomingEndsTable(load("data/effect-incoming-attack-ends.json")).entries;
const MOD = "pf2e-dungeon-crawl";

let rollResult;
beforeEach(() => {
  installGlobals();
  setCheckTable(TABLE);
  setIncomingEndsTable(ENDS);
  rollResult = { total: 25, natural: 10 };
  runStepOutcome.mockClear();
});
afterEach(() => { setCheckTable(null); setIncomingEndsTable(null); vi.restoreAllMocks(); });

let nextId = 0;
const realItem = (name = "Threatening Dance") => {
  const f = SLICE.find((e) => e.name === name);
  const id = `item${nextId++}`;
  return { ...structuredClone(f.item), id, uuid: `Actor.c1.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
};

function foeActor(id, { dc = 20 } = {}) {
  const effects = [];
  const actor = {
    id, uuid: `Actor.${id}`, type: "npc", conditions: [], itemTypes: { action: [], effect: effects },
    system: { attributes: { hp: { value: 20, max: 20 } }, traits: { value: [] }, details: { languages: { value: ["common"] } } },
    attributes: { immunities: [] },
    saves: { will: { dc: { value: dc }, mod: dc - 10 }, fortitude: { dc: { value: dc } } },
    increaseCondition: vi.fn(async () => ({})),
    getCondition: () => null,
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => {
      const d = { ...s, id: `e${effects.length + i}`, uuid: `Actor.${id}.Item.e${effects.length + i}`, delete: vi.fn(async () => { effects.splice(effects.indexOf(d), 1); }) };
      effects.push(d);
      return d;
    })),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  return actor;
}

/** foes: { id, square, dc?, name? }; the dancer is a Medium NPC with a Scimitar (reach 5 ft), land Speed 25 (live: system.movement.speeds.land.value). */
function world(item, { foes = [], rollable = true } = {}) {
  const roll = vi.fn(async () => ({ total: rollResult.total, dice: [{ faces: 20, total: rollResult.natural }] }));
  const actor = {
    id: "amihan", uuid: "Actor.amihan", type: "npc", flags: {}, conditions: [], items: [item], itemTypes: { action: [item], effect: [] },
    system: { attributes: { hp: { value: 100, max: 150 } }, traits: { value: [] }, details: { languages: { value: ["common"] } }, movement: { speeds: { land: { value: 25 } } } },
    skills: rollable ? { performance: { roll } } : {},
    getActiveTokens: () => [{}],
  };
  const npc = { id: "c1", name: "Amihan", isDefeated: false, initiative: 24, actor, token: { id: "t-c1", uuid: "Scene.s.Token.t-c1", x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const foeCombatants = foes.map((f) => ({
    id: f.id, name: f.name ?? f.id, isDefeated: false, actor: foeActor(f.id, f),
    token: { id: `t-${f.id}`, uuid: `Scene.s.Token.t-${f.id}`, x: f.square * 100, y: 0, width: 1, height: 1, disposition: 1 },
  }));
  const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } };
  const combat = {
    round: 2, turn: 0, scene: { id: "s", grid: { size: 100, distance: 5 }, walls: { contents: [] } },
    combatants: [npc, ...foeCombatants], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
  };
  combat.turns = combat.combatants;
  return { combat, npc, actor, roll, foe: (id) => combat.combatants.find((c) => c.id === id) };
}
const cand = (item, targetId) => ({ type: "npcSelf", family: "checkVsDc", itemId: item.id, targetId });
const effectsOn = (w, id) => w.foe(id).actor.itemTypes.effect;
const stamp = (fx) => fx.flags[MOD].endsOnIncomingAttack;

describe("the table row and the outcome kind", () => {
  it("the row validates (runtime validator and JSON schema), pins the pack text and serves Amihan and Maalya alike", () => {
    expect(validateCheckTable(RAW).problems).toEqual([]);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-check-abilities.schema.json"));
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
    const row = TABLE.find((e) => e.key === "check-vs-dc|threatening-dance");
    expect(row).toMatchObject({ cost: 1, check: { kind: "skill", skill: "performance", dc: "will" }, targets: { mode: "one", rangeFeet: 5 }, effectOnTarget: true });
    expect(row.immunity).toBeUndefined();
    expect(row.outcomes.criticalSuccess).toEqual([{ kind: "moduleEffect", id: "off-guard-until-source-turn" }, { kind: "step", feet: 5 }]);
    expect(row.outcomes.success).toEqual([{ kind: "moduleEffect", id: "off-guard-until-source-turn", endsOnIncomingAttack: { attacker: "notSource" } }, { kind: "step", feet: 5 }]);
    expect(row.outcomes.failure).toEqual([{ kind: "step", feet: 5 }]);
    expect(row.outcomes.criticalFailure).toEqual([{ kind: "step", feet: 5 }]);
    const data = checkPf2eDataDir();
    if (!data.ok) throw new Error(data.reason);
    const dir = `${data.packsDir}/fists-of-the-ruby-phoenix-bestiary/book-2-ready-fight`;
    for (const n of ["amihan", "maalya"]) {
      const it = JSON.parse(readFileSync(`${dir}/${n}.json`, "utf8")).items.find((i) => i.name === "Threatening Dance");
      expect(checkEntryFor(it, TABLE)).toBe(row);
    }
  });
  it("the validator rejects a bad moduleEffect (unknown id, extra field, bad attacker, non-object end)", () => {
    const bad = (outcome) => { const raw = structuredClone(RAW); raw.entries.find((e) => e.key === "check-vs-dc|threatening-dance").outcomes.success[0] = outcome; return validateCheckTable(raw); };
    expect(bad({ kind: "moduleEffect", id: "nope" }).problems.join(" ")).toMatch(/id must be one of/);
    expect(bad({ kind: "moduleEffect", id: "off-guard-until-source-turn", extra: 1 }).problems.join(" ")).toMatch(/unknown field/);
    expect(bad({ kind: "moduleEffect", id: "off-guard-until-source-turn", endsOnIncomingAttack: { attacker: "me" } }).problems.join(" ")).toMatch(/attacker must be one of/);
    expect(bad({ kind: "moduleEffect", id: "off-guard-until-source-turn", endsOnIncomingAttack: "yes" }).problems.join(" ")).toMatch(/must be \{ attacker \}/);
    expect(bad({ kind: "moduleEffect", id: "off-guard-until-source-turn", endsOnIncomingAttack: { attacker: "any", x: 1 } }).problems.join(" ")).toMatch(/unknown field/);
    expect(bad({ kind: "moduleEffect", id: "off-guard-until-source-turn", endsOnIncomingAttack: { attacker: "any" } }).problems).toEqual([]);
  });
  it("moduleEffectsOf lists them in order, ignores other kinds, and toDegree and stepsOf leave them alone", () => {
    const outs = [{ kind: "step", feet: 5 }, { kind: "moduleEffect", id: "off-guard-until-source-turn", endsOnIncomingAttack: { attacker: "any" } }, { kind: "condition", slug: "frightened", value: 1 }];
    expect(moduleEffectsOf(outs)).toEqual([{ id: "off-guard-until-source-turn", endsOnIncomingAttack: { attacker: "any" } }]);
    expect(moduleEffectsOf(null)).toEqual([]);
    expect(toDegree(outs)).toEqual({ conditions: [{ slug: "frightened", value: 1 }], penalties: [], effects: [] });
    expect(stepsOf(outs)).toEqual([{ feet: 5 }]);
  });
  it("a changed pack text drops the row", () => {
    const item = realItem();
    item.system.description.value = item.system.description.value.replace("next attack", "next two attacks");
    expect(checkEntryFor(item, TABLE)).toBeNull();
  });
});

describe("offered, and the degrees", () => {
  it("is offered only with a foe within 5 ft now", async () => {
    const item = realItem();
    const near = world(item, { foes: [{ id: "a", square: 1 }] });
    expect((await computeNpcSelfEntries(near.combat, near.npc, 3)).filter((e) => e.family === "checkVsDc").map((e) => e.name)).toEqual(["Threatening Dance"]);
    const far = world(item, { foes: [{ id: "a", square: 2 }] });
    expect((await computeNpcSelfEntries(far.combat, far.npc, 3)).filter((e) => e.family === "checkVsDc")).toEqual([]);
  });
  it("a critical success: Off-Guard with NO next-attack stamp, then the Step", async () => {
    rollResult = { total: 35, natural: 15 };
    const item = realItem();
    const w = world(item, { foes: [{ id: "a", square: 1 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, "a"));
    expect(r.performed).toBe(true);
    const [fx] = effectsOn(w, "a");
    expect(fx.system.slug).toBe("effect-threatening-dance");
    expect(fx.flags[MOD].endsOnIncomingAttack).toBeUndefined();
    expect(runStepOutcome).toHaveBeenCalledTimes(1);
    expect(r.text).toMatch(/Off-Guard to all attacks until the start of Amihan's next turn/);
    expect(w.roll).toHaveBeenCalledTimes(1);
  });
  it("a success: Off-Guard stamped 'not the dancer', then the Step", async () => {
    rollResult = { total: 22, natural: 10 };
    const item = realItem();
    const w = world(item, { foes: [{ id: "a", square: 1 }] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, "a"));
    const [fx] = effectsOn(w, "a");
    expect(stamp(fx)).toEqual({ attackKinds: ["strike", "spell"], attacker: "notSource", sourceId: "amihan" });
    expect(runStepOutcome).toHaveBeenCalledTimes(1);
  });
  it.each([["failure", 15], ["criticalFailure", 5]])("a %s: no effect, and the Step still happens", async (_d, total) => {
    rollResult = { total, natural: 10 };
    const item = realItem();
    const w = world(item, { foes: [{ id: "a", square: 1 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, "a"));
    expect(r.performed).toBe(true);
    expect(effectsOn(w, "a")).toEqual([]);
    expect(runStepOutcome).toHaveBeenCalledTimes(1);
  });
  it("no immunity window is written whatever the degree", async () => {
    rollResult = { total: 5, natural: 1 };
    const item = realItem();
    const w = world(item, { foes: [{ id: "a", square: 1 }] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, "a"));
    expect(w.combat.setFlag.mock.calls.some(([, k]) => k === "npcAbilityImmunity")).toBe(false);
  });
  it("a second use on the same foe replaces the first Off-Guard (one effect)", async () => {
    const item = realItem();
    const w = world(item, { foes: [{ id: "a", square: 1 }] });
    w.foe("a").actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { const list = w.foe("a").actor.itemTypes.effect; for (const id of ids) list.splice(list.findIndex((e) => e.id === id), 1); });
    rollResult = { total: 22, natural: 10 };
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, "a"));
    rollResult = { total: 35, natural: 15 };
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, "a"));
    const list = effectsOn(w, "a");
    expect(list).toHaveLength(1);
    expect(list[0].flags[MOD].endsOnIncomingAttack).toBeUndefined();
  });
  it("a changed THREATENING_DANCE_TEXT row (no lifecycle row) leaves the success effect unstamped, with a GM-visible note", async () => {
    setIncomingEndsTable(ENDS.filter((e) => e.effectSlug !== "effect-threatening-dance"));
    rollResult = { total: 22, natural: 10 };
    const item = realItem();
    const w = world(item, { foes: [{ id: "a", square: 1 }] });
    const r = await executeNpcSelfCandidate(w.combat, w.npc, cand(item, "a"));
    expect(effectsOn(w, "a")[0].flags[MOD].endsOnIncomingAttack).toBeUndefined();
    expect(r.text).toMatch(/could not be set/);
  });
  it("the lifecycle row pins the module's own text", () => {
    const row = ENDS.find((e) => e.effectSlug === "effect-threatening-dance");
    expect(row.attacker).toBe("notSource");
    expect(THREATENING_DANCE_TEXT).toMatch(/other than the battle dancer/);
  });
});

describe("the next-attack end, through #3599's handler", () => {
  const attack = (attackerActorId, outcome = "success") => ({
    id: `m-${attackerActorId}-${outcome}`, speaker: { scene: "s", actor: attackerActorId },
    flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, options: ["action:strike"], domains: ["attack-roll"], target: { token: "Scene.s.Token.t-a", actor: "Actor.a" } } } },
  });
  async function stamped() {
    rollResult = { total: 22, natural: 10 };
    const item = realItem();
    const w = world(item, { foes: [{ id: "a", square: 1 }] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, "a"));
    const handler = makeIncomingAttackHandler({ isActiveGm: () => true, combats: () => [w.combat] });
    return { w, handler };
  }
  it("the dancer's own attack leaves the success effect; another creature's attack ends it", async () => {
    const { w, handler } = await stamped();
    await handler(attack("amihan"));
    expect(effectsOn(w, "a")).toHaveLength(1);
    await handler(attack("ally"));
    expect(effectsOn(w, "a")).toHaveLength(0);
  });
  it("the critical-success effect is never ended by an attack, the dancer's or anyone's", async () => {
    rollResult = { total: 35, natural: 15 };
    const item = realItem();
    const w = world(item, { foes: [{ id: "a", square: 1 }] });
    await executeNpcSelfCandidate(w.combat, w.npc, cand(item, "a"));
    const handler = makeIncomingAttackHandler({ isActiveGm: () => true, combats: () => [w.combat] });
    await handler(attack("ally"));
    await handler(attack("amihan", "criticalSuccess"));
    expect(effectsOn(w, "a")).toHaveLength(1);
  });
});
