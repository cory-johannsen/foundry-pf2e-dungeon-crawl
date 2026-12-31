import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateSoundMimicryTable, setSoundMimicryTable, soundMimicryEntryFor, soundMimicryEntries, luringCryEntries, executeSoundMimicry, executeLuringCry,
  SOUND_MIMICRY_FAMILY, LURING_CRY_FAMILY,
} from "../scripts/sound-mimicry.mjs";
import { onAttacked } from "../scripts/ongoing-schedule.mjs";
import { cleanupAgentSelfEffectsPass } from "../scripts/combat-leaves-3.mjs";
import { ongoingOf, ongoingCompulsionOf, setOngoingTable } from "../scripts/npc-ongoing-effects.mjs";
import { combatantOpponents, getNpcAbilityImmunityUntil } from "../scripts/combat-leaves.mjs";
import { recordCreatureEvent, withCompulsion } from "../scripts/combat-leaves-2.mjs";
import { actorHasCondition, degreeVsDc } from "../scripts/combat-primitives.mjs";
import { board, MODULE_ID } from "./helpers/ongoing-fixture.mjs";

// #2765 Task 2: Sound Mimicry (Leucrotta, Graul) feeding Luring Cry (Leucrotta). The REAL pf2e 8.7.2 items from the pack, the shipped table, the
// real event log funnel (recordCreatureEvent) and scripted dice and saves. Plain and live-shaped fixtures (Set vs Array traits, a Collection of
// combatants, `actor.saves.will.dc.value` live versus `system.saves.will.dc` as a number on the source).
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const RAW = JSON.parse(readFileSync(new URL("../data/npc-sound-mimicry.json", import.meta.url), "utf8"));
const TABLE = validateSoundMimicryTable(RAW).entries;
beforeEach(() => { setSoundMimicryTable(TABLE); setOngoingTable([]); });
afterEach(() => { setSoundMimicryTable(null); setOngoingTable(null); vi.restoreAllMocks(); });

const packItems = (rel) => JSON.parse(readFileSync(`${check.packsDir}/${rel}`, "utf8")).items;
const LEUCROTTA = "pathfinder-bestiary-2/leucrotta.json";
const GRAUL = "lost-omens-bestiary/highhelm/graul.json";
function itemOf(rel, name, id, live) {
  const item = { ...structuredClone(packItems(rel).find((i) => i.name === name && i.type === "action")), id, uuid: `Actor.src.Item.${id}`, slug: null };
  if (live) { item.slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-"); item.traits = new Set(item.system.traits.value); }
  return item;
}

/** A Leucrotta (or Graul) with its real Sound Mimicry and Luring Cry, listeners with Will DCs, a scripted Deception roll and scripted saves. */
function setup({ live = false, listeners = [{ id: "t1", gx: 1, will: 15 }, { id: "t2", gx: 2, will: 17 }, { id: "t3", gx: 3, will: 18 }], actions = 3, roll = { total: 17, natural: 10 }, degrees = {}, graul = false } = {}) {
  const mimicry = itemOf(graul ? GRAUL : LEUCROTTA, "Sound Mimicry", "sm1", live);
  const cry = graul ? null : itemOf(LEUCROTTA, "Luring Cry", "lc1", live);
  const b = board({ live, targets: listeners.map(({ id, gx }) => ({ id, gx })), actions, degrees, makeItem: () => mimicry, extraItems: cry ? [cry] : [] });
  b.combat.unsetFlag = async (_m, key) => { await b.combat.setFlag(MODULE_ID, key, undefined); }; // #3295: a spent record is unset (the live v14 document has unsetFlag)
  for (const l of listeners) {
    const actor = b.byId(l.id).actor;
    // live: the Statistic at actor.saves.will.dc.value; the source shape: `system.saves.will.dc` is a plain number (pf2e getTraceData)
    if (live) actor.saves = { will: { dc: { value: l.will } } };
    else actor.system.saves = { will: { dc: l.will } };
  }
  const rollSkillTotal = vi.fn(async () => roll);
  const core = { ...b.core, combatantOpponents, actorHasCondition, rollSkillTotal, degreeVsDc };
  const sm = (candidate) => executeSoundMimicry(b.combat, b.src, mimicry, candidate, core);
  const lc = (candidate) => executeLuringCry(b.combat, b.src, cry, candidate, core);
  const offerSm = (n = 3) => soundMimicryEntries(b.combat, b.src, mimicry, n, core);
  const offerLc = (n = 3) => luringCryEntries(b.combat, b.src, cry, n, core);
  /** The funnel's own write (applyAgentDecision -> recordCreatureEvent): what the event log holds after the action. */
  const log = (candidate, result) => recordCreatureEvent(b.combat, b.src, { type: "npcSelf", ...candidate }, result, { strikeRecords: [], move: null });
  return { b, mimicry, cry, core, rollSkillTotal, sm, lc, offerSm, offerLc, log };
}
const mimic = async (s) => { const [c] = await s.offerSm(); const r = await s.sm(c); await s.log(c, r); return { c, r }; };
const record = (s) => s.b.combat.getFlag(MODULE_ID, "soundMimicry");

describe("the shipped table", () => {
  it("validates with the Leucrotta's Sound Mimicry and Luring Cry and Graul's Sound Mimicry, each pinned to the real pack text", () => {
    expect(validateSoundMimicryTable(RAW).problems).toEqual([]);
    expect(TABLE.map((e) => [e.name, e.kind, e.descriptionHash])).toEqual([
      ["Sound Mimicry", "soundMimicry", "06cd0482cf442b"], ["Sound Mimicry", "soundMimicry", "0bcd110decda4a"], ["Luring Cry", "luringCry", "0b28bb28b9348c"],
    ]);
    for (const [rel, name, hash] of [[LEUCROTTA, "Sound Mimicry", "06cd0482cf442b"], [GRAUL, "Sound Mimicry", "0bcd110decda4a"], [LEUCROTTA, "Luring Cry", "0b28bb28b9348c"]]) {
      const item = packItems(rel).find((i) => i.name === name && i.type === "action");
      expect(descriptionHash(item.system.description.value)).toBe(hash);
      const row = TABLE.find((e) => e.descriptionHash === hash);
      expect(row.cost).toBe(item.system.actions.value);
      expect(row.fixture).toEqual({ name, cost: item.system.actions.value, descriptionHash: hash });
    }
  });
  it("the Leucrotta's row has the 10-minute toggle and the Luring Cry follow-up; Graul's has neither", () => {
    const [leu, graul, cry] = TABLE;
    expect(leu).toMatchObject({ cost: 1, listenerBonusToggle: true, followUp: "Luring Cry" });
    expect(graul).toMatchObject({ cost: 1, listenerBonusToggle: false, followUp: null });
    expect(cry).toMatchObject({ cost: 2, save: { stat: "will", dc: 19 }, rangeFeet: 60, immuneSeconds: 86400, recordSeconds: null }); // the text states no duration: unlimited
  });
  it("validates against its JSON schema", () => {
    const schema = JSON.parse(readFileSync(new URL("../data/schema/npc-sound-mimicry.schema.json", import.meta.url), "utf8"));
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
  });
  it("a bad row is dropped with a problem and the rest still load", () => {
    const bad = structuredClone(RAW);
    bad.entries[0].followUp = "Hypnotic Gaze";
    bad.entries[1].cost = 7;
    const { entries, problems } = validateSoundMimicryTable(bad);
    expect(entries).toHaveLength(1);
    expect(problems.join("\n")).toMatch(/followUp/);
    expect(problems.join("\n")).toMatch(/cost/);
  });
  it.each([[false], [true]])("matches the real items by name and hash only (live shape %s)", (live) => {
    expect(soundMimicryEntryFor(itemOf(LEUCROTTA, "Sound Mimicry", "x", live), TABLE)?.followUp).toBe("Luring Cry");
    expect(soundMimicryEntryFor(itemOf(GRAUL, "Sound Mimicry", "x", live), TABLE)?.followUp).toBeNull();
    expect(soundMimicryEntryFor(itemOf(LEUCROTTA, "Luring Cry", "x", live), TABLE)?.kind).toBe("luringCry");
    const changed = itemOf(LEUCROTTA, "Sound Mimicry", "x", live);
    changed.system.description.value += "<p>Extra.</p>";
    expect(soundMimicryEntryFor(changed, TABLE)).toBeNull();
    expect(soundMimicryEntryFor(null, TABLE)).toBeNull();
  });
});

describe.each([[false], [true]])("Sound Mimicry (live shape %s)", (live) => {
  it("is offered once, naming the listeners it can fool, with one 1-action entry", async () => {
    const s = setup({ live });
    const out = await s.offerSm();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ family: SOUND_MIMICRY_FAMILY, cost: 1, name: "Sound Mimicry", itemId: "sm1" });
    expect(out[0].affectedIds.sort()).toEqual(["t1", "t2", "t3"]);
    expect(out[0].summary).toBe("Sound Mimicry (1 action): Deception against the Will DC of t1, t2, t3, so that Luring Cry can follow");
  });
  it("is not offered with no listener within 60 feet, only deafened listeners, no action left, or a changed text", async () => {
    expect(await setup({ live, listeners: [{ id: "far", gx: 13, will: 15 }] }).offerSm()).toEqual([]);
    const deaf = setup({ live });
    for (const t of deaf.b.targets) t.actor.conditions = [{ slug: "deafened" }];
    expect(await deaf.offerSm()).toEqual([]);
    const some = setup({ live });
    some.b.byId("t1").actor.conditions = [{ slug: "deafened" }];
    expect((await some.offerSm())[0].affectedIds.sort()).toEqual(["t2", "t3"]);
    expect(await setup({ live }).offerSm(0)).toEqual([]);
    const changed = setup({ live });
    changed.mimicry.system.description.value += "<p>Extra.</p>";
    expect(await changed.offerSm()).toBeNull();
  });
  it("Graul's Sound Mimicry (no Luring Cry to feed) is recognized but offers nothing, and a Luring Cry item is not a Sound Mimicry", async () => {
    const g = setup({ live, graul: true });
    expect(await g.offerSm()).toEqual([]);
    const s = setup({ live });
    expect(await soundMimicryEntries(s.b.combat, s.b.src, s.cry, 3, s.core)).toBeNull();
  });
  it("rolls Deception once against each listener's Will DC: a listener whose DC is beaten (met or exceeded) is deceived, one that is not, is not", async () => {
    const s = setup({ live });
    const { r } = await mimic(s);
    expect(s.rollSkillTotal).toHaveBeenCalledTimes(1);
    expect(s.rollSkillTotal.mock.calls[0][1]).toBe("deception");
    expect(record(s)).toEqual({ casterId: "src", round: 1, deceivedIds: ["t1", "t2"] }); // 17 vs DC 15 and 17; not 18
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(r.text).toMatch(/Deception 17/);
    expect(r.text).toMatch(/t1 \(Will DC 15\) is deceived/);
    expect(r.text).toMatch(/t3 \(Will DC 18\) is not/);
    expect(s.mimicry.toMessage).toHaveBeenCalledTimes(1);
  });
  it("a natural 20 moves the degree one step, as for any check", async () => {
    const s = setup({ live, roll: { total: 12, natural: 20 } });
    await mimic(s);
    expect(record(s).deceivedIds).toEqual(["t1", "t2", "t3"]); // 12 is a failure against DC 15, 17 and 18; a natural 20 makes each a success
    const one = setup({ live, roll: { total: 20, natural: 1 } });
    await mimic(one);
    expect(record(one)).toBeUndefined(); // 20 beats (#3295: nobody deceived writes no record) DC 15, 17 and 18 (a success); a natural 1 drops each to a failure
  });
  it("the Leucrotta's +4 (listened to the creature for 10 minutes) is a GM toggle, off by default", async () => {
    const off = setup({ live, roll: { total: 13, natural: 10 } });
    await mimic(off);
    expect(record(off)).toBeUndefined(); // #3295
    const on = setup({ live, roll: { total: 13, natural: 10 } });
    on.b.src.actor.getFlag = (_m, key) => (key === "soundMimicryListened" ? true : undefined);
    const { r } = await mimic(on);
    expect(record(on).deceivedIds).toEqual(["t1", "t2"]); // 13 + 4 = 17
    expect(r.text).toMatch(/Deception 17 \(13 \+ 4/);
    const graul = setup({ live, graul: true, roll: { total: 13, natural: 10 } });
    graul.b.src.actor.getFlag = () => true;
    const [c] = [{ type: "npcSelf", family: SOUND_MIMICRY_FAMILY, itemId: "sm1", cost: 1, affectedIds: ["t1", "t2", "t3"] }];
    await graul.sm(c);
    expect(record(graul)?.deceivedIds ?? []).toEqual([]); // Graul's text has no +4 and no follow-up: nothing is recorded to feed Luring Cry
  });
  it("a text that changed since the offer, or no usable Deception roll, spends nothing", async () => {
    const s = setup({ live });
    const [c] = await s.offerSm();
    s.mimicry.system.description.value += "<p>Extra.</p>";
    expect(await s.sm(c)).toEqual({ performed: false });
    const none = setup({ live });
    none.core.rollSkillTotal = vi.fn(async () => null);
    const [c2] = await none.offerSm();
    expect(await executeSoundMimicry(none.b.combat, none.b.src, none.mimicry, c2, none.core)).toEqual({ performed: false });
    expect(record(none)).toBeUndefined();
  });
});

describe.each([[false], [true]])("Luring Cry (live shape %s)", (live) => {
  it("is offered only straight after a Sound Mimicry that deceived someone, as one 2-action entry naming only the deceived creatures", async () => {
    const s = setup({ live });
    expect(await s.offerLc()).toEqual([]); // no Sound Mimicry at all
    await mimic(s);
    const out = await s.offerLc();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ family: LURING_CRY_FAMILY, cost: 2, name: "Luring Cry", itemId: "lc1" });
    expect(out[0].affectedIds.sort()).toEqual(["t1", "t2"]);
    expect(out[0].summary).toBe("Luring Cry (2 actions): 60-foot emanation, Will DC 19 for the deceived t1, t2: failure Fascinated and Off-Guard, compelled to move toward its voice");
    expect(await s.offerLc(1)).toEqual([]); // two actions
  });
  it("is not offered when the Sound Mimicry deceived no one", async () => {
    const s = setup({ live, roll: { total: 5, natural: 3 } });
    await mimic(s);
    expect(record(s)).toBeUndefined(); // #3295
    expect(await s.offerLc()).toEqual([]);
  });
  it("is not offered once another action followed the Sound Mimicry, or in another round, and its record belongs to its caster", async () => {
    const s = setup({ live });
    await mimic(s);
    await s.log({ type: "stride", id: "stride:x", cost: 1 }, "moved");
    expect(await s.offerLc()).toEqual([]);
    const later = setup({ live });
    await mimic(later);
    later.b.combat.round = 2;
    expect(await later.offerLc()).toEqual([]);
    const other = setup({ live });
    await mimic(other);
    await other.b.combat.setFlag(MODULE_ID, "soundMimicry", { ...record(other), casterId: "someone-else" });
    expect(await other.offerLc()).toEqual([]);
  });
  it("is not offered without the log: a record alone (no Sound Mimicry as the last action) is not enough", async () => {
    const s = setup({ live });
    const [c] = await s.offerSm();
    await s.sm(c); // executed, but the funnel never logged it
    expect(record(s).deceivedIds).toEqual(["t1", "t2"]);
    expect(await s.offerLc()).toEqual([]);
  });
  it("is not offered for a deceived creature that is out of the emanation, defeated, immune, or already compelled by it; a changed text is not recognized", async () => {
    const s = setup({ live });
    await mimic(s);
    s.b.byId("t2").isDefeated = true;
    expect((await s.offerLc())[0].affectedIds).toEqual(["t1"]);
    s.b.byId("t1").token.x += 100 * 20; // 100 feet away
    expect(await s.offerLc()).toEqual([]);
    const imm = setup({ live });
    await mimic(imm);
    await imm.b.combat.setFlag(MODULE_ID, "npcAbilityImmunity", { lc1: { t1: 99999 } });
    expect((await imm.offerLc())[0].affectedIds).toEqual(["t2"]);
    const changed = setup({ live });
    changed.cry.system.description.value += "<p>Extra.</p>";
    expect(await changed.offerLc()).toBeNull();
  });
  // #4431 (added late, after the implementation): a deceived troop's segments each save, and an emanation catches a segment only when fully within (NPC Core p. 231)
  it("a deceived troop: each segment fully within 60 feet rolls its own save; a 2x2 segment half inside does not", async () => {
    const s = setup({ live, listeners: [{ id: "t1", gx: 1, will: 15 }], degrees: { t1: "failure" } });
    await mimic(s);
    const c1 = s.b.byId("t1");
    const mk = (id) => ({ id, uuid: `Actor.${id}`, name: "Troop", type: "npc", system: { traits: { value: ["troop"] } }, itemTypes: { effect: [], condition: [] }, saves: c1.actor.saves, getCondition: () => null, increaseCondition: vi.fn(async () => {}), createEmbeddedDocuments: vi.fn(async () => []), deleteEmbeddedDocuments: vi.fn(async () => []) });
    c1.actor.type = "npc";
    c1.actor.system.traits = { value: ["troop"] };
    const flags = { pf2e: { troop: { id: "tr", linked: false } } };
    c1.token.id = "seg-1"; c1.token.flags = flags;
    const inside = { id: "seg-2", x: 600, y: 100, width: 2, height: 2, actor: mk("a2"), flags }; // squares 6-7: far edge 35 ft, within 60
    const half = { id: "seg-3", x: 1200, y: 100, width: 2, height: 2, actor: mk("a3"), flags }; // squares 11-12 would be in; moved to 12-13 below: near edge 60 ft in, far edge 65 ft out
    c1.flags = { pf2e: { troop: "tr" } };
    Object.defineProperty(c1, "tokens", { get: () => [c1.token, c1.token, inside, half], configurable: true });
    const [c] = await s.offerLc();
    await s.lc(c);
    const rolled = s.b.calls.saves.map((x) => x.target);
    expect(rolled.length).toBe(2); // the lead (1x1 at 1) and seg-2 (squares 6-7); seg-3 (squares 12-13, far edge 65 ft) is only half inside 60 ft
  });
  it("only the deceived creatures roll, at Will DC 19; a failure makes Fascinated and Off-Guard with a compulsion toward the Leucrotta, a success grants 24-hour immunity", async () => {
    const s = setup({ live, degrees: { t1: "failure", t2: "success" } });
    const { } = await mimic(s);
    const [c] = await s.offerLc();
    const r = await s.lc(c);
    expect(r.performed).toBe(true);
    expect(s.b.calls.saves.map((x) => [x.target, x.dc, x.save])).toEqual([["t1", 19, "will"], ["t2", 19, "will"]]); // t3 was not deceived and does not roll
    const t1 = s.b.byId("t1").actor;
    expect(t1.getCondition("fascinated")).toBeTruthy();
    expect(t1.getCondition("off-guard")).toBeTruthy();
    expect(s.b.byId("t2").actor.getCondition("fascinated")).toBeFalsy();
    expect(getNpcAbilityImmunityUntil(s.b.combat, "lc1", "t2")).toBe(1000 + 86400);
    expect(getNpcAbilityImmunityUntil(s.b.combat, "lc1", "t1")).toBe(0);
    const rec = ongoingOf(s.b.effectsOn("t1")[0]);
    expect(rec).toMatchObject({ sourceCombatantId: "src", sourceAbility: "Luring Cry", outcome: "failure", compulsion: { kind: "moveToward" }, attacked: { failure: "free", criticalFailure: "free" }, expiresAt: null, endsWithCombat: true, grants: [{ slug: "fascinated" }, { slug: "off-guard" }] });
    expect(r.text).toMatch(/Luring Cry: t1 fails the Will DC 19 save/);
    expect(r.text).toMatch(/t2 succeeds the Will DC 19 save \(immune for 1 day\)/);
    expect(s.cry.toMessage).toHaveBeenCalledTimes(1);
  });
  it("#3297: a failed save puts the Fascinated card line in the GM note; no failure, no line", async () => {
    const f = setup({ live, degrees: { t1: "failure", t2: "success" } });
    await mimic(f);
    const [c] = await f.offerLc();
    expect((await f.lc(c)).gmNote).toContain("Fascinated ends when a creature attacks it or an ally or damages it");
    const ok = setup({ live, degrees: { t1: "success", t2: "success" } });
    await mimic(ok);
    const [c2] = await ok.offerLc();
    expect((await ok.lc(c2)).gmNote).not.toContain("Fascinated ends when");
  });
  it("a critical failure is treated as a failure (the text lists no critical failure), and a critical success as a success", async () => {
    const s = setup({ live, degrees: { t1: "criticalFailure", t2: "criticalSuccess" } });
    await mimic(s);
    const [c] = await s.offerLc();
    await s.lc(c);
    expect(ongoingOf(s.b.effectsOn("t1")[0])).toMatchObject({ outcome: "failure" });
    expect(getNpcAbilityImmunityUntil(s.b.combat, "lc1", "t2")).toBe(1000 + 86400);
  });
  it("speaking a creature's name is a -2 circumstance penalty to its save: the toggle (off by default) raises the DC the save is rolled against", async () => {
    const s = setup({ live });
    await mimic(s);
    s.b.src.actor.getFlag = (_m, key) => (key === "luringCrySpeaksNames" ? true : undefined);
    const [c] = await s.offerLc();
    const r = await s.lc(c);
    expect(s.b.calls.saves.map((x) => x.dc)).toEqual([21, 21]); // a -2 penalty on the save is a DC 2 higher
    expect(r.text).toMatch(/-2 circumstance penalty/);
  });
  it("the record is spent: a second Luring Cry in a row is not offered", async () => {
    const s = setup({ live });
    await mimic(s);
    const [c] = await s.offerLc();
    const r = await s.lc(c);
    await s.log(c, r);
    expect(await s.offerLc()).toEqual([]);
  });
  it("a text that changed since the offer rolls nothing", async () => {
    const s = setup({ live });
    await mimic(s);
    const [c] = await s.offerLc();
    s.cry.system.description.value += "<p>Extra.</p>";
    expect(await s.lc(c)).toEqual({ performed: false });
    expect(s.b.calls.saves).toEqual([]);
  });
  it("if the Leucrotta attacks, the fascination ends only for the creature it attacks", async () => {
    const s = setup({ live, degrees: { t1: "failure", t2: "failure" } });
    await mimic(s);
    const [c] = await s.offerLc();
    await s.lc(c);
    const deps = { entryByKey: () => null, post: vi.fn(async () => {}), worldTime: () => globalThis.game.time.worldTime };
    await onAttacked(s.b.combat, s.b.byId("t1"), "src", deps);
    expect(s.b.byId("t1").actor.getCondition("fascinated")).toBeFalsy();
    expect(s.b.byId("t1").actor.getCondition("off-guard")).toBeFalsy();
    expect(s.b.effectsOn("t1")).toEqual([]);
    expect(s.b.byId("t2").actor.getCondition("fascinated")).toBeTruthy();
    expect(ongoingOf(s.b.effectsOn("t2")[0])).toBeTruthy();
  });
  it("the compelled creature is narrowed to a Stride toward the Leucrotta through the real withCompulsion; adjacent it stays still", async () => {
    const s = setup({ live, listeners: [{ id: "t1", gx: 5, will: 15 }, { id: "t2", gx: 1, will: 15 }], degrees: { t1: "failure", t2: "failure" } });
    await mimic(s);
    const [c] = await s.offerLc();
    await s.lc(c);
    const stride = { id: "stride:approach:src", type: "stride", posture: "approach", targetId: "src", summary: "Move toward the leucrotta" };
    const list = () => [stride, { id: "strike:x", type: "strike" }, { id: "endTurn", type: "endTurn" }];
    expect(ongoingCompulsionOf(s.b.combat, "t1", [], 1000)).toMatchObject({ sourceCombatantId: "src", abilityName: "Luring Cry", compulsion: { kind: "moveToward" } });
    expect(withCompulsion(list(), s.b.combat, s.b.byId("t1")).map((x) => x.type)).toEqual(["stride", "endTurn"]);
    expect(withCompulsion(list(), s.b.combat, s.b.byId("t2")).map((x) => x.type)).toEqual(["endTurn"]);
  });
  it("the text states no duration: the record, the conditions and the compulsion last until they end (an hour on, a day on)", async () => {
    const s = setup({ live, degrees: { t1: "failure", t2: "failure" } });
    await mimic(s);
    const [c] = await s.offerLc();
    const r = await s.lc(c);
    expect(r.text).not.toMatch(/1 round|6 seconds/);
    expect(s.b.effectsOn("t1")[0].system.duration).toMatchObject({ unit: "unlimited" });
    expect(s.b.combat.getFlag(MODULE_ID, "npcAbilityExpiry") ?? []).toEqual([]); // no timer sweeps the conditions
    for (const later of [1007, 1000 + 3600, 1000 + 86400 * 3]) expect(ongoingCompulsionOf(s.b.combat, "t1", [], later)).toMatchObject({ abilityName: "Luring Cry", compulsion: { kind: "moveToward" } });
    expect(s.b.byId("t1").actor.getCondition("fascinated")).toBeTruthy();
  });
  it("an attack by anyone but the Leucrotta ends nothing", async () => {
    const s = setup({ live, degrees: { t1: "failure", t2: "failure" } });
    await mimic(s);
    const [c] = await s.offerLc();
    await s.lc(c);
    const deps = { entryByKey: () => null, post: vi.fn(async () => {}), worldTime: () => globalThis.game.time.worldTime };
    await onAttacked(s.b.combat, s.b.byId("t1"), "t2", deps);
    expect(s.b.byId("t1").actor.getCondition("fascinated")).toBeTruthy();
    expect(ongoingOf(s.b.effectsOn("t1")[0])).toBeTruthy();
  });
  it("combat end (the real cleanupAgentSelfEffectsPass) removes the record AND the Fascinated and Off-Guard it granted, and only those", async () => {
    const s = setup({ live, degrees: { t1: "failure", t2: "failure" } });
    await mimic(s);
    const [c] = await s.offerLc();
    await s.lc(c);
    expect(s.b.byId("t1").actor.getCondition("off-guard")).toBeTruthy();
    await cleanupAgentSelfEffectsPass(s.b.combat);
    for (const id of ["t1", "t2"]) {
      expect(s.b.effectsOn(id)).toEqual([]);
      expect(s.b.byId(id).actor.getCondition("fascinated")).toBeFalsy();
      expect(s.b.byId(id).actor.getCondition("off-guard")).toBeFalsy();
    }
  });
  it("combat end leaves the conditions of an ordinary unlimited record (no endsWithCombat) alone", async () => {
    const s = setup({ live, degrees: { t1: "failure", t2: "failure" } });
    await mimic(s);
    const [c] = await s.offerLc();
    await s.lc(c);
    const effect = s.b.effectsOn("t1")[0];
    const rec = ongoingOf(effect);
    delete rec.endsWithCombat;
    effect.getFlag = (m, k) => (m === MODULE_ID && k === "ongoing" ? rec : undefined);
    effect.flags[MODULE_ID].ongoing = rec;
    await cleanupAgentSelfEffectsPass(s.b.combat);
    expect(s.b.byId("t1").actor.getCondition("fascinated")).toBeTruthy();
  });
});
