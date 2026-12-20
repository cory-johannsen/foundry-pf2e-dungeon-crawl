import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, getAgentTurnState } from "../scripts/dungeon-combat.mjs";
import { recordLastAction } from "../scripts/agent-candidates.mjs";
import { hitPointSnapshot, annotateDamaged } from "../scripts/strike-damage-dealt.mjs";
import { setGrabSaveTable, validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { getCreatureLog } from "../scripts/creature-events.mjs";
import { readFileSync } from "node:fs";
import { ability, strike, opponent, setup, installStrikeGlobals, withConditions } from "./helpers/npc-strike-fixture.mjs";

// #3058: `strike.dealtDamage` is the damage the Strike really dealt (after resistance and immunity), not "the Strike hit". The real path: a live-shaped
// target (hp { value, max, temp }, Set traits, Array immunities) whose applyDamage reduces temp HP first and then HP, or nothing when resisted or immune;
// the real Strike through applyAgentDecision; the real Taste Blood offer from getPendingAgentTurn.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const FIXTURE = load("tests/fixtures/npc-last-strike-followups-8.7.2.json");
const TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const textOf = (name) => FIXTURE.items.find((i) => i.name === name).system.description.value;

beforeEach(() => {
  installStrikeGlobals();
  globalThis.game.time = { worldTime: 5000 };
  setGrabSaveTable(TABLE);
});

/** `absorb`: "none" the full hit lands, "resist" resistance takes it all, "immune" immunity takes it all, "tempOnly" temp HP takes all of it. */
function pc(id, { absorb = "none", hp = 40, temp = 0 } = {}) {
  const c = opponent(id, 2, 1, { hp });
  withConditions(c, []);
  const effects = [];
  c.actor.itemTypes = { effect: effects };
  c.actor.items = effects;
  c.actor.uuid = `Actor.${id}`;
  c.actor.system.attributes.hp = { value: hp, max: hp, temp };
  c.actor.system.traits.value = ["human", "humanoid"];
  c.actor.traits = new Set(["human", "humanoid"]);
  c.actor.attributes.immunities = absorb === "immune" ? [{ type: "piercing", exceptions: [] }] : [];
  c.actor.applyDamage = vi.fn(async () => {
    if (absorb === "resist" || absorb === "immune") return;
    const hpState = c.actor.system.attributes.hp;
    let left = 7;
    const fromTemp = Math.min(hpState.temp, left);
    hpState.temp -= fromTemp;
    left -= fromTemp;
    if (absorb !== "tempOnly") hpState.value -= left;
  });
  return c;
}
function world(target, outcomes) {
  const item = ability({ name: "Taste Blood", description: textOf("Taste Blood") });
  const picks = [{ type: "npcSelf", slug: "taste-blood", targetId: target.id }];
  const w = setup({ item, strikes: [strike("fangs", { outcomes })], opponents: [target], picks, actionsRemaining: 6, npcGx: 1, npcGy: 1 });
  w.npc.actor.items = [item];
  w.npc.actor.itemTypes.effect = [];
  w.npc.actor.system.attributes.hp = { value: 20, max: 60, temp: 0 };
  return w;
}
const offered = async (w) => (await getPendingAgentTurn(w.combat)).npcSelfVocabulary.filter((e) => e.family === "grabSave").map((e) => [e.name, e.targetId]);
const lastStrike = (w) => getAgentTurnState(w.combat, "npc").lastAction.strike;

describe("a Strike through the real path records the damage it dealt (#3058)", () => {
  it.each([
    ["a damaging hit", "none", "success", true, true],
    ["a critical hit that damages", "none", "criticalSuccess", true, true],
    ["a hit fully absorbed by resistance", "resist", "success", true, false],
    ["a critical hit fully absorbed by immunity", "immune", "criticalSuccess", true, false],
    ["a hit absorbed by temporary HP only (still damage taken)", "tempOnly", "success", true, true],
    ["a miss", "none", "failure", false, false],
  ])("%s", async (_n, absorb, outcome, hit, dealt) => {
    const target = pc("pc", { absorb, temp: absorb === "tempOnly" ? 10 : 0 });
    const w = world(target, [outcome]);
    await applyAgentDecision(w.combat, "npc", "strike:fangs:pc", "r");
    expect(lastStrike(w)).toMatchObject({ hit, dealtDamage: dealt });
    // Taste Blood: "a fangs Strike that damaged the target"
    expect(await offered(w)).toEqual(dealt ? [["Taste Blood", "pc"]] : []);
  });
  it.each([["resist", []], ["immune", []], ["tempOnly", ["pc"]], ["none", ["pc"]]])("the creature event log (#1688) lists the damaged creatures: %s", async (absorb, damagedIds) => {
    const target = pc("pc", { absorb, temp: absorb === "tempOnly" ? 10 : 0 });
    const w = world(target, ["success"]);
    await applyAgentDecision(w.combat, "npc", "strike:fangs:pc", "r");
    const event = getCreatureLog(w.combat, "npc").current.at(-1);
    expect(event.targetIds).toEqual(["pc"]);
    expect(event.damagedIds).toEqual(damagedIds);
  });
});

describe("recordLastAction (pure seam)", () => {
  const rec = (over) => recordLastAction({ lastAction: null }, { type: "strike", strikeRecords: [{ slug: "fangs", targetId: "pc", outcome: "success", damageTypes: ["piercing"], ...over }] }).lastAction.strike;
  it("damaged:false on a hit records hit true and dealtDamage false", () => expect(rec({ damaged: false })).toMatchObject({ hit: true, dealtDamage: false }));
  it("damaged:true and an unmeasured record both read as damage dealt on a hit", () => {
    expect(rec({ damaged: true })).toMatchObject({ hit: true, dealtDamage: true });
    expect(rec({})).toMatchObject({ hit: true, dealtDamage: true });
  });
  it("a miss deals no damage whatever `damaged` says", () => expect(rec({ outcome: "failure", damaged: true })).toMatchObject({ hit: false, dealtDamage: false }));
});

describe("the hit point snapshot and the annotation", () => {
  const combat = (...cs) => ({ combatants: cs });
  const cb = (id, hp, temp, actor = undefined) => ({ id, actor: actor === undefined ? { system: { attributes: { hp: { value: hp, temp } } } } : actor });
  it("sums hp and temp per combatant id; a null actor reads as unknown", () => {
    const snap = hitPointSnapshot(combat(cb("a", 10, 5), cb("b", 3, 0), cb("n", 0, 0, null)));
    expect(snap.get("a")).toBe(15);
    expect(snap.get("b")).toBe(3);
    expect(snap.has("n")).toBe(false);
  });
  it("one hit on a target: damaged is whether its hit points dropped", () => {
    const before = new Map([["a", 15], ["b", 20]]);
    const after = new Map([["a", 15], ["b", 13]]);
    const out = annotateDamaged([{ targetId: "a", outcome: "success" }, { targetId: "b", outcome: "criticalSuccess" }], before, after);
    expect(out.map((r) => r.damaged)).toEqual([false, true]);
  });
  it("a miss is left alone; an unknown target is left unmeasured", () => {
    const out = annotateDamaged([{ targetId: "a", outcome: "failure" }, { targetId: "zz", outcome: "success" }], new Map([["a", 5]]), new Map([["a", 5]]));
    expect(out[0].damaged).toBeUndefined();
    expect(out[1].damaged).toBeUndefined();
  });
  it("several hits on one target: nothing lost means none damaged; a drop leaves them unmeasured (cannot split it)", () => {
    const recs = [{ targetId: "a", outcome: "success" }, { targetId: "a", outcome: "success" }];
    expect(annotateDamaged(recs, new Map([["a", 9]]), new Map([["a", 9]])).map((r) => r.damaged)).toEqual([false, false]);
    expect(annotateDamaged(recs, new Map([["a", 9]]), new Map([["a", 2]])).map((r) => r.damaged)).toEqual([undefined, undefined]);
  });
  it("does not mutate its input and tolerates empty or missing snapshots", () => {
    const recs = [{ targetId: "a", outcome: "success" }];
    annotateDamaged(recs, new Map([["a", 5]]), new Map([["a", 5]]));
    expect(recs[0].damaged).toBeUndefined();
    expect(annotateDamaged(recs, null, undefined)).toEqual(recs);
    expect(annotateDamaged(null, new Map(), new Map())).toEqual([]);
  });
});
