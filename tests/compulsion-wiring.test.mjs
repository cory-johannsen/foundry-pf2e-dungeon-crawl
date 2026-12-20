// #2765 WIRING (lesson #2663: a rule that exists but is never reached passes unit tests and fails live): Compel Condemned, Sound Mimicry, Luring Cry and
// False Foe through the REAL entry points the game uses. Offering: getPendingAgentTurn -> computeNpcSelfEntries -> buildNpcSelfVocabulary/Candidates.
// Execution: applyAgentDecision -> executeNpcSelfCandidate -> the executors, with the real save roller, degree applier, effect creator, event log and
// immunity writer. The damage rule: the updateActor hook registered by registerOngoingHooks with the REAL scheduleDeps(ONGOING_SCHEDULE_CORE). The seam:
// withCompulsion. Real pf2e 8.7.2 items; only the dice and the saves are scripted. Nothing here calls an executor or a builder directly.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setOngoingTable, ongoingOf } from "../scripts/npc-ongoing-effects.mjs";
import { setSoundMimicryTable } from "../scripts/sound-mimicry.mjs";
import { computeReadyNpcAbilities } from "../scripts/combat-leaves-3.mjs";
import { withCompulsion } from "../scripts/combat-leaves-2.mjs";
import { cleanupAgentSelfEffectsPass } from "../scripts/combat-leaves-3.mjs";
import { registerOngoingHooks, scheduleDeps } from "../scripts/ongoing-schedule.mjs";
import { wiredBoard, MODULE_ID, packItem } from "./helpers/ongoing-fixture.mjs";
import { turnState } from "./helpers/feat-execution-fixture.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-ongoing-effects": load("data/npc-ongoing-effects.json"), "npc-sound-mimicry": load("data/npc-sound-mimicry.json") };
const pack = checkPf2eDataDir();

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => { setOngoingTable(null); setSoundMimicryTable(null); });
afterEach(() => { setOngoingTable(null); setSoundMimicryTable(null); vi.restoreAllMocks(); });

const pending = (s) => api.getPendingAgentTurn(s.combat);
const family = (p, f) => p.npcSelfVocabulary.filter((e) => e.family === f);
const pick = (s, slug, targetId) => { turnState(s.combat).maneuverPicks = [{ type: "npcSelf", slug, targetId, rationale: "r" }]; };
const decide = (s, item, targetId) => api.applyAgentDecision(s.combat, "src", `npcSelf:${item.id}:${targetId}`, "r");
const logOf = (s) => s.combat.getFlag(MODULE_ID, "agentLog").at(-1);
const recordOf = (s, id) => ongoingOf(s.byId(id).actor.itemTypes.effect.find((e) => ongoingOf(e)));

function leucrotta(live, over = {}) {
  const items = JSON.parse(readFileSync(`${pack.packsDir}/pathfinder-bestiary-2/leucrotta.json`, "utf8")).items;
  const make = (name, id) => {
    const item = { ...structuredClone(items.find((i) => i.name === name && i.type === "action")), id, uuid: `Actor.src.Item.${id}`, slug: null };
    if (live) { item.slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-"); item.traits = new Set(item.system.traits.value); }
    return item;
  };
  const s = wiredBoard({ live, makeItem: () => make("Sound Mimicry", "sm1"), extraItems: [make("Luring Cry", "lc1")], foes: [{ id: "foe1", gx: 1 }, { id: "foe2", gx: 2 }], ...over });
  s.cry = s.actor.items.find((i) => i.id === "lc1");
  // a Deception total of 25 beats the foes' Will DC 20 (the wired board's `actor.saves.will.dc.value`)
  s.actor.skills = { deception: { roll: vi.fn(async () => ({ total: 25, dice: [{ faces: 20, total: 12 }], degreeOfSuccess: 2 })) } };
  return s;
}

describe.each([[false], [true]])("Sound Mimicry then Luring Cry through the real turn (live shape %s)", (live) => {
  it("Sound Mimicry is offered, deceives both listeners, is logged as the last action, and Luring Cry is then offered for them", async () => {
    const s = leucrotta(live, { degrees: { foe1: "failure", foe2: "success" } });
    const p = await pending(s);
    expect(family(p, "soundMimicry")).toHaveLength(1);
    expect(family(p, "luringCry")).toEqual([]); // nothing before a Sound Mimicry
    expect(family(p, "soundMimicry")[0]).toMatchObject({ type: "npcSelf", cost: 1, name: "Sound Mimicry", affectedIds: ["foe1", "foe2"] });
    pick(s, "sound-mimicry", "foe1");
    await pending(s);
    await decide(s, s.item, "foe1");
    expect(s.combat.getFlag(MODULE_ID, "soundMimicry")).toEqual({ casterId: "src", round: 1, deceivedIds: ["foe1", "foe2"] });
    expect(logOf(s).result.text).toMatch(/Sound Mimicry: Deception 25 against the listeners' Will DC: foe1 \(Will DC 20\) is deceived/);
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    const next = await pending(s);
    expect(family(next, "luringCry")).toHaveLength(1);
    expect(family(next, "luringCry")[0]).toMatchObject({ type: "npcSelf", cost: 2, affectedIds: ["foe1", "foe2"] });
    expect(family(next, "soundMimicry")).toHaveLength(1); // still a legal action; not an obligation
    pick(s, "luring-cry", "foe1");
    await pending(s);
    await decide(s, s.cry, "foe1");
    expect(s.byId("foe1").actor.getCondition("fascinated")).toBeTruthy();
    expect(s.byId("foe1").actor.getCondition("off-guard")).toBeTruthy();
    expect(s.byId("foe2").actor.getCondition("fascinated")).toBeFalsy();
    expect(recordOf(s, "foe1")).toMatchObject({ sourceAbility: "Luring Cry", compulsion: { kind: "moveToward" }, expiresAt: null, endsWithCombat: true }); // no duration in the text
    expect(s.combat.getFlag(MODULE_ID, "npcAbilityImmunity")[s.cry.id].foe2).toBe(1000 + 86400);
    expect(logOf(s).result.text).toMatch(/Luring Cry: foe1 fails the Will DC 19 save/);
    expect(turnState(s.combat).actionsRemaining).toBe(0);
    // the real seam narrows the compelled creature
    const stride = { id: "stride:approach:src", type: "stride", posture: "approach", targetId: "src", summary: "toward" };
    s.byId("foe1").token.x = 6 * 100;
    expect(withCompulsion([stride, { id: "endTurn", type: "endTurn" }], s.combat, s.byId("foe1")).map((c) => c.type)).toEqual(["stride", "endTurn"]);
    // the encounter ends: the real combat-end pass takes the record and the conditions it granted off the creature
    await cleanupAgentSelfEffectsPass(s.combat);
    expect(s.byId("foe1").actor.getCondition("fascinated")).toBeFalsy();
    expect(s.byId("foe1").actor.getCondition("off-guard")).toBeFalsy();
    expect(s.byId("foe1").actor.itemTypes.effect.filter((e) => e.name === "Luring Cry")).toEqual([]);
  });
  it("Luring Cry is not offered after another action followed the Sound Mimicry", async () => {
    const s = leucrotta(live);
    pick(s, "sound-mimicry", "foe1");
    await pending(s);
    await decide(s, s.item, "foe1");
    expect(family(await pending(s), "luringCry")).toHaveLength(1);
    await s.combat.setFlag(MODULE_ID, "creatureEvents", { src: { current: [{ round: 1, index: 1, kind: "move", name: "Stride", targetIds: [], damagedIds: [] }], previous: [], heldHpAtTurnEnd: {} } });
    expect(family(await pending(s), "luringCry")).toEqual([]);
  });
  it("neither is also offered by the report-only save reader, and a changed Luring Cry text is offered by nobody", async () => {
    const s = leucrotta(live);
    await pending(s);
    const ready = computeReadyNpcAbilities(s.combat, s.src, s.targets);
    expect([...ready.readySingleTargetAbilities, ...ready.readyAreaAbilities].map((a) => a.name)).toEqual([]);
    const changed = leucrotta(live);
    changed.cry.system.description.value += "<p>Extra.</p>";
    await pending(changed);
    pick(changed, "sound-mimicry", "foe1");
    await pending(changed);
    await decide(changed, changed.item, "foe1");
    expect(family(await pending(changed), "luringCry")).toEqual([]);
  });
});

describe.each([[false], [true]])("Compel Condemned through the real turn (live shape %s)", (live) => {
  it("is offered (as an ongoing group C row), a failed save leaves a 1-round record with the compulsion, and the card names it", async () => {
    const s = wiredBoard({ ability: "compel-catrina", live, degrees: { foe: "failure" }, foes: [{ id: "foe", gx: 5 }] });
    const p = await pending(s);
    expect(family(p, "ongoing")).toHaveLength(1);
    expect(p.npcSelfVocabulary.filter((e) => e.name === "Compel Condemned")).toHaveLength(1); // not also a report-only save
    pick(s, family(p, "ongoing")[0].slug, "foe");
    await pending(s);
    await decide(s, s.item, "foe");
    expect(recordOf(s, "foe")).toMatchObject({ sourceAbility: "Compel Condemned", expiresAt: 1006, outcome: "failure", itemId: s.item.id });
    expect(s.byId("foe").actor.itemTypes.condition).toEqual([]);
    expect(logOf(s).result.text).toMatch(/Compel Condemned: foe fails the Will DC 22 save \(compelled to move toward the source \(1 round\)/);
    const stride = { id: "stride:approach:src", type: "stride", posture: "approach", targetId: "src", summary: "toward" };
    expect(withCompulsion([stride, { id: "endTurn", type: "endTurn" }], s.combat, s.byId("foe")).map((c) => c.type)).toEqual(["stride", "endTurn"]);
  });
  it("damage taken (the updateActor hook, the real scheduleDeps and immunity writer) ends it and grants 24 hours of immunity", async () => {
    const s = wiredBoard({ ability: "compel-yianyin", live, degrees: { foe: "failure" }, foes: [{ id: "foe", gx: 5 }] });
    const p = await pending(s);
    pick(s, family(p, "ongoing")[0].slug, "foe");
    await pending(s);
    await decide(s, s.item, "foe");
    expect(recordOf(s, "foe")).toBeTruthy();
    globalThis.game.combats = { contents: [s.combat] };
    const handlers = {};
    registerOngoingHooks({ on: (n, f) => (handlers[n] = f) }, { isActiveGM: () => true, deps: () => scheduleDeps(api.ONGOING_SCHEDULE_CORE) });
    await handlers.updateActor(s.byId("foe").actor, {}, { damageTaken: 6 });
    expect(recordOf(s, "foe")).toBeNull();
    expect(s.combat.getFlag(MODULE_ID, "npcAbilityImmunity")[s.item.id].foe).toBe(1000 + 86400);
  });
});

describe.each([[false], [true]])("False Foe through the real turn (live shape %s)", (live) => {
  it("is offered for an adjacent foe that has an ally, a critical success leaves the record naming the chosen creature, and the card names it", async () => {
    const s = wiredBoard({ ability: "false-foe", live, foes: [{ id: "foe", gx: 1 }, { id: "buddy", gx: 3 }] });
    s.byId("foe").actor.perception = { dc: { value: 18 } };
    s.actor.skills = { deception: { roll: vi.fn(async () => ({ total: 30, dice: [{ faces: 20, total: 14 }], degreeOfSuccess: 3 })) } };
    const p = await pending(s);
    expect(family(p, "falseFoe")).toHaveLength(1);
    expect(p.npcSelfVocabulary.filter((e) => e.name === "False Foe")).toHaveLength(1);
    pick(s, family(p, "falseFoe")[0].slug, "foe");
    await pending(s);
    await decide(s, s.item, "foe");
    expect(recordOf(s, "foe")).toMatchObject({ sourceAbility: "False Foe", chosenId: "buddy", endTurnSave: true, expiresAt: 1060 });
    expect(logOf(s).result.text).toMatch(/False Foe: Deception 30 against foe \(Perception DC 18\) is a critical success: foe believes buddy is its mortal foe/);
    const strike = { id: "strike:x:buddy", type: "strike", targetId: "buddy", summary: "x vs buddy" };
    const out = withCompulsion([{ id: "stride:approach:src", type: "stride", posture: "approach", targetId: "src" }, strike, { id: "endTurn", type: "endTurn" }], s.combat, s.byId("foe"));
    expect(out.map((c) => c.id)).toEqual(["strike:x:buddy"]);
  });
  it("is not offered a second time in the round, and a changed text is offered by nobody", async () => {
    const s = wiredBoard({ ability: "false-foe", live, foes: [{ id: "foe", gx: 1 }, { id: "buddy", gx: 3 }] });
    s.byId("foe").actor.perception = { dc: { value: 18 } };
    s.actor.skills = { deception: { roll: vi.fn(async () => ({ total: 5, dice: [{ faces: 20, total: 2 }], degreeOfSuccess: 0 })) } };
    const p = await pending(s);
    pick(s, family(p, "falseFoe")[0].slug, "foe");
    await pending(s);
    await decide(s, s.item, "foe");
    turnState(s.combat).actionsRemaining = 3;
    expect(family(await pending(s), "falseFoe")).toEqual([]);
    const changed = wiredBoard({ ability: "false-foe", live, foes: [{ id: "foe", gx: 1 }, { id: "buddy", gx: 3 }], itemOver: (i) => { i.system.description.value += "<p>Extra.</p>"; } });
    expect(family(await pending(changed), "falseFoe")).toEqual([]);
  });
});

describe("the wiring lines", () => {
  it("the clock core carries the immunity writer, and the schedule deps pass it on", async () => {
    expect(typeof api.ONGOING_SCHEDULE_CORE.setImmunity).toBe("function");
    expect(typeof (await scheduleDeps(api.ONGOING_SCHEDULE_CORE)).setImmunity).toBe("function");
  });
  it("Graul's Sound Mimicry reaches no offer (nothing feeds on it), and the real False Foe item is once per round", async () => {
    const graul = JSON.parse(readFileSync(`${pack.packsDir}/lost-omens-bestiary/highhelm/graul.json`, "utf8")).items.find((i) => i.name === "Sound Mimicry");
    const s = wiredBoard({ live: false, makeItem: () => ({ ...structuredClone(graul), id: "gm1", uuid: "Actor.src.Item.gm1", slug: null }), foes: [{ id: "foe1", gx: 1 }] });
    const p = await pending(s);
    expect(p.npcSelfVocabulary.filter((e) => e.name === "Sound Mimicry")).toEqual([]);
    expect(packItem("false-foe").system.frequency).toMatchObject({ max: 1, per: "round" });
  });
});
