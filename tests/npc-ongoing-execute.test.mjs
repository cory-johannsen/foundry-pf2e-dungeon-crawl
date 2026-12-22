import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateOngoingTable, setOngoingTable, ongoingOf } from "../scripts/npc-ongoing-effects.mjs";
import { ongoingEntries, executeOngoing, durationWords, describeDegree, carriedRecord, ONGOING_FAMILY } from "../scripts/npc-ongoing-execute.mjs";
import { board, MODULE_ID } from "./helpers/ongoing-fixture.mjs";

// #2381 Task 2: offering and first application (groups A and B) with the REAL leaf functions (distance, visibility, the recharge store,
// the immunity reader) and scripted saves, against the REAL pf2e 8.7.2 items and the shipped table. Plain and live-shaped fixtures.
const TABLE = validateOngoingTable(JSON.parse(readFileSync(new URL("../data/npc-ongoing-effects.json", import.meta.url), "utf8"))).entries;
beforeEach(() => setOngoingTable(TABLE));
afterEach(() => { setOngoingTable(null); vi.restoreAllMocks(); });

const entryOf = (b) => TABLE.find((e) => e.name === b.item.name && e.save.dc === Number(/dc:(\d+)/.exec(b.item.system.description.value)[1]));
const offer = (b, actions = 3) => ongoingEntries(b.combat, b.src, b.item, entryOf(b), actions, b.core);
const run = (b, targetId = "t1") => executeOngoing(b.combat, b.src, b.item, { type: "npcSelf", family: ONGOING_FAMILY, itemId: b.item.id, targetId, cost: entryOf(b).cost }, b.core);
const recordOf = (b, id = "t1") => ongoingOf(b.effectsOn(id)[0]);
const curseOf = (b, id = "t1") => b.effectsOn(id).find((e) => e.flags?.[MODULE_ID]?.curse)?.flags[MODULE_ID].curse; // #3479: the granted pack effect is on the actor too (live shape), so the record is not always first
const degreeApplied = (b) => b.calls.applied.at(-1).degree;

describe.each([[false], [true]])("#3297: the Fascinated card line (live shape %s)", (live) => {
  it("an ability that applies Fascinated (Beckoning Call) tells the GM what ends it; one that does not (Braincloud) does not", async () => {
    const f = board({ ability: "beckoning-27", live, degrees: { t1: "failure" } });
    expect((await run(f)).gmNote).toContain("Fascinated ends when a creature attacks it or an ally or damages it");
    const n = board({ ability: "braincloud", live, degrees: { t1: "failure" } });
    expect((await run(n)).gmNote ?? "").not.toContain("Fascinated ends when");
  });
});

describe.each([[false], [true]])("the words (live shape %s)", () => {
  it("names durations and degrees", () => {
    expect(durationWords(null)).toBe("unlimited duration");
    expect(durationWords(60)).toBe("1 minute");
    expect(durationWords(3600)).toBe("1 hour");
    expect(durationWords(86400)).toBe("1 day");
    expect(durationWords(6)).toBe("1 round");
    expect(describeDegree({ none: true, conditions: [], penalties: [] })).toBe("no effect");
    expect(describeDegree({ none: false, conditions: [{ slug: "stupefied", value: 2, durationSeconds: 3600 }], penalties: [] })).toBe("Stupefied 2 (1 hour)");
  });
});

describe.each([[false], [true]])("the offer (live shape %s)", (live) => {
  it("offers a foe in range with the save, DC and effect in the summary", async () => {
    const b = board({ ability: "braincloud", live });
    const out = await offer(b);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ family: "ongoing", cost: 1, targetId: "t1", itemId: b.item.id, name: "Braincloud" });
    expect(out[0].summary).toBe("Braincloud (1 action): t1, Will DC 25: failure Stupefied 2 (unlimited duration)");
  });
  it("offers nothing out of range, with no actions left, for a changed text, or for a defeated or immune foe", async () => {
    expect(await offer(board({ ability: "braincloud", live, targets: [{ id: "t1", gx: 3 }] }))).toEqual([]);
    expect(await offer(board({ ability: "braincloud", live }), 0)).toEqual([]);
    const b = board({ ability: "braincloud", live });
    b.item.system.description.value += "<p>Extra.</p>";
    expect(await run(b)).toEqual({ performed: false });
    const dead = board({ ability: "braincloud", live });
    dead.byId("t1").isDefeated = true;
    expect(await offer(dead)).toEqual([]);
    const immune = board({ ability: "braincloud", live });
    await immune.combat.setFlag(MODULE_ID, "npcAbilityImmunity", { [immune.item.id]: { t1: 5000 } });
    expect(await offer(immune)).toEqual([]);
  });
  it("offers the nearest three foes, nearest first", async () => {
    const b = board({ ability: "dancers", live, targets: [{ id: "far", gx: 1, gy: 2 }, { id: "a", gx: 1, gy: 1 }, { id: "b", gx: 1, gy: 0 }, { id: "c", gx: 0, gy: 2 }] });
    const out = await offer(b);
    expect(out).toHaveLength(3);
    expect(out.map((e) => e.targetId)).toEqual(["a", "b", "c"]);
  });
  it("does not re-offer a non-stacking effect the foe already carries from this source, but does for another source's", async () => {
    const b = board({ ability: "braincloud", live });
    b.setDegree("t1", "failure");
    await run(b);
    expect(await offer(b)).toEqual([]);
    b.effectsOn("t1")[0].flags[MODULE_ID].ongoing.sourceCombatantId = "someone-else";
    expect(await offer(b)).toHaveLength(1);
  });
  it("a spent counted frequency or a recharging ability is not offered", async () => {
    expect(await offer(board({ ability: "vanth", live, freqValue: 0 }))).toEqual([]);
    expect(await offer(board({ ability: "vanth", live, freqValue: 2 }))).toHaveLength(1);
    const b = board({ ability: "prediction-hag", live, degrees: { t1: "success" } });
    await run(b);
    await b.combat.setFlag(MODULE_ID, "npcAbilityImmunity", {}); // the 24-hour immunity is its own rule: only the once-per-round recharge is under test
    b.combat.round = 1;
    expect(await offer(b)).toEqual([]); // once per round: back next round
    b.combat.round = 2;
    expect(await offer(b)).toHaveLength(1);
  });
  it("offers a cone once at the ally-free placement", async () => {
    const b = board({ ability: "wrath", live, targets: [{ id: "t1", gx: 2 }, { id: "t2", gx: 3 }] });
    const out = await offer(b);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ cost: 2, family: "ongoing" });
    expect(out[0].affectedIds.sort()).toEqual(["t1", "t2"]);
  });
  it("a foe the exclude-trait matches is skipped (the Caresses have none, so a fey is hit)", async () => {
    const b = board({ ability: "lamia", live, targets: [{ id: "t1", gx: 1, traits: ["fey"] }] });
    expect(await offer(b)).toHaveLength(1);
  });
});

describe.each([[false], [true]])("group A first application (live shape %s)", (live) => {
  it("Braincloud: Will DC 25, failure Stupefied 2 unlimited with a daily repeat save; a pass changes nothing", async () => {
    const b = board({ ability: "braincloud", live, degrees: { t1: "failure" } });
    const r = await run(b);
    expect(r.performed).toBe(true);
    expect(b.calls.saves[0]).toMatchObject({ target: "t1", save: "will", dc: 25 });
    expect(degreeApplied(b).conditions).toEqual([{ slug: "stupefied", value: 2, durationSeconds: null }]);
    expect(recordOf(b)).toMatchObject({ key: expect.stringContaining("ongoing|braincloud|shoggti"), sourceAbility: "Braincloud", sourceCombatantId: "src", save: { stat: "will", dc: 25 }, grants: [{ slug: "stupefied", value: 2 }], expiresAt: null, nextSaveAt: 1000 + 86400, decay: null, immuneUntil: null, traits: ["attack", "mental", "occult"], grantedItemIds: ["cond-t1-stupefied"], outcome: "failure" });
    expect(b.effectsOn("t1")[0].system.duration.unit).toBe("unlimited");
    expect(curseOf(b)).toBeUndefined(); // no curse trait
    expect(r.text).toMatch(/Braincloud: t1 fails the Will DC 25 save \(Stupefied 2 \(unlimited duration\); a new save once per day/);
    expect(r.gmNote).toMatch(/once per day when the creature makes its daily preparations/);
    for (const d of ["success", "criticalSuccess"]) {
      const p = board({ ability: "braincloud", live, degrees: { t1: d } });
      await run(p);
      expect(p.effectsOn("t1")).toEqual([]);
      expect(p.calls.applied[0].degree.none).toBe(true);
    }
  });
  it("Dancer's Curse: failure Clumsy 1 and Stupefied 1 and a 24-hour immunity, a curse record, a new save each hour; success no immunity", async () => {
    const b = board({ ability: "dancers", live, degrees: { t1: "criticalFailure" } });
    await run(b);
    expect(degreeApplied(b)).toMatchObject({ immuneSeconds: 86400, conditions: [{ slug: "clumsy", value: 1 }, { slug: "stupefied", value: 1 }] });
    expect(recordOf(b)).toMatchObject({ nextSaveAt: 1000 + 3600, save: { dc: 18 }, immuneUntil: 1000 + 86400 });
    const curse = curseOf(b);
    expect(curse).toMatchObject({ sourceAbility: "Dancer's Curse", counteractDC: 18, counteractLevel: 9, suppressible: false });
    expect(curse.grantedItemIds.sort()).toEqual(["cond-t1-clumsy", "cond-t1-stupefied"]);
    expect(b.calls.curse).toHaveLength(1);
    const s = board({ ability: "dancers", live, degrees: { t1: "success" } });
    await run(s);
    expect(s.calls.applied[0].degree).toMatchObject({ none: true, immuneSeconds: null });
    expect(s.effectsOn("t1")).toEqual([]);
  });
  it.each([["prediction-hag", 29], ["prediction-sister", 38]])("Dreadful Prediction (%s): failure Stupefied 2, critical failure 3, 24-hour immunity whatever the result", async (ability, dc) => {
    const out = {};
    for (const d of ["criticalSuccess", "success", "failure", "criticalFailure"]) {
      const b = board({ ability, live, degrees: { t1: d } });
      await run(b);
      out[d] = b;
      expect(b.calls.saves[0].dc).toBe(dc);
      expect(degreeApplied(b).immuneSeconds).toBe(86400);
    }
    expect(degreeApplied(out.failure).conditions[0]).toMatchObject({ slug: "stupefied", value: 2 });
    expect(degreeApplied(out.criticalFailure).conditions[0]).toMatchObject({ slug: "stupefied", value: 3 });
    expect(out.success.effectsOn("t1")).toEqual([]);
    expect(curseOf(out.failure).counteractDC).toBe(dc);
    expect(recordOf(out.failure).expiresAt).toBeNull();
    expect(out.failure.calls.recharge).toEqual([[expect.any(String), "1"]]);
  });
  it("Vanth's Curse: the four degrees, a permanent critical failure, the maximum on the record; a use is spent", async () => {
    const r = {};
    for (const d of ["criticalSuccess", "success", "failure", "criticalFailure"]) {
      r[d] = board({ ability: "vanth", live, degrees: { t1: d }, freqValue: 3 });
      await run(r[d]);
    }
    expect(degreeApplied(r.criticalSuccess)).toMatchObject({ none: true, immuneSeconds: 86400 });
    expect(r.criticalSuccess.effectsOn("t1")).toEqual([]);
    expect(degreeApplied(r.success).conditions).toEqual([{ slug: "stupefied", value: 1, durationSeconds: 60 }]);
    expect(recordOf(r.success)).toMatchObject({ expiresAt: 1060, maxValue: 4 });
    expect(degreeApplied(r.failure).conditions).toEqual([{ slug: "stupefied", value: 2, durationSeconds: 3600 }]);
    expect(recordOf(r.failure)).toMatchObject({ expiresAt: 4600, maxValue: 4, grants: [{ slug: "stupefied", value: 2 }] });
    expect(degreeApplied(r.criticalFailure).conditions).toEqual([{ slug: "stupefied", value: 2, durationSeconds: null }]);
    expect(recordOf(r.criticalFailure).expiresAt).toBeNull();
    expect(r.failure.item.update).toHaveBeenCalledWith({ "system.frequency.value": 2 });
    expect(curseOf(r.failure).counteractDC).toBe(25);
  });
  it("Vanth Warrior: DC 34, Stupefied 2 / 3, maximum 6", async () => {
    const s = board({ ability: "vanth-warrior", live, degrees: { t1: "success" } });
    await run(s);
    expect(s.calls.saves[0].dc).toBe(34);
    expect(degreeApplied(s).conditions[0]).toMatchObject({ value: 2, durationSeconds: 60 });
    const f = board({ ability: "vanth-warrior", live, degrees: { t1: "failure" } });
    await run(f);
    expect(degreeApplied(f).conditions[0]).toMatchObject({ value: 3, durationSeconds: 3600 });
    expect(recordOf(f).maxValue).toBe(6);
  });
  it("Isolating Words: cut off for 1 minute or permanently, 24-hour immunity whatever the result, the rest a GM note", async () => {
    const f = board({ ability: "isolating", live, degrees: { t1: "failure" }, targets: [{ id: "t1", gx: 3 }] });
    const r = await run(f);
    expect(degreeApplied(f)).toMatchObject({ conditions: [], immuneSeconds: 86400 });
    expect(recordOf(f)).toMatchObject({ expiresAt: 1060, grants: [] });
    expect(r.gmNote).toMatch(/treats no one as an ally/);
    expect(r.text).toMatch(/the curse \(1 minute\)/);
    const c = board({ ability: "isolating", live, degrees: { t1: "criticalFailure" } });
    await run(c);
    expect(recordOf(c).expiresAt).toBeNull();
    const s = board({ ability: "isolating", live, degrees: { t1: "success" } });
    await run(s);
    expect(degreeApplied(s)).toMatchObject({ none: true, immuneSeconds: 86400 });
    expect(s.effectsOn("t1")).toEqual([]);
  });
  it("the Ravener's All Becomes Flame: Will DC 42 at 60 feet; a curse record of 1 round / 1 hour / 1 day, immune 24 hours whatever the result, not suppressible, the conversion and suppression save as the GM note", async () => {
    const want = { success: 1000 + 6, failure: 1000 + 3600, criticalFailure: 1000 + 86400 };
    for (const [d, expiresAt] of Object.entries(want)) {
      const b = board({ ability: "ravener", live, degrees: { t1: d }, targets: [{ id: "t1", gx: 12 }] });
      const r = await run(b);
      expect(b.calls.saves[0]).toMatchObject({ dc: 42, save: "will" });
      expect(degreeApplied(b)).toMatchObject({ conditions: [], immuneSeconds: 86400 });
      expect(recordOf(b)).toMatchObject({ expiresAt, grants: [], immuneUntil: 1000 + 86400 });
      expect(curseOf(b)).toMatchObject({ sourceAbility: "All Becomes Flame", suppressible: false });
      expect(b.calls.curse).toHaveLength(1);
      expect(r.gmNote).toMatch(/fire trait/);
      expect(r.gmNote).toMatch(/Will DC 42.*DC 44/);
    }
    const cs = board({ ability: "ravener", live, degrees: { t1: "criticalSuccess" } });
    await run(cs);
    expect(degreeApplied(cs)).toMatchObject({ none: true, immuneSeconds: 86400 });
    expect(cs.effectsOn("t1")).toEqual([]);
    expect(cs.calls.curse).toEqual([]);
  });
  it("Hurtful Critique: a -1 (-2) circumstance penalty to attack rolls for a minute; a critical success gives 1 hour of immunity", async () => {
    const f = board({ ability: "critique", live, degrees: { t1: "failure" }, targets: [{ id: "t1", gx: 5 }] });
    const r = await run(f);
    expect(degreeApplied(f).penalties).toEqual([{ selectors: ["attack-roll"], type: "circumstance", value: -1, durationSeconds: 60 }]);
    const c = board({ ability: "critique", live, degrees: { t1: "criticalFailure" } });
    await run(c);
    expect(degreeApplied(c).penalties[0].value).toBe(-2);
    const s = board({ ability: "critique", live, degrees: { t1: "criticalSuccess" } });
    await run(s);
    expect(degreeApplied(s)).toMatchObject({ none: true, immuneSeconds: 3600 });
    expect(f.effectsOn("t1")).toEqual([]); // the penalty effect is the core's applyTimedPenalty, not a record
    expect(r.gmNote).toMatch(/does not end it on that Strike/);
  });
  it("Wrath of Fate: a cone, Slowed 1 indefinitely, the pack effect granted, a curse record, the 1d4 recharge", async () => {
    const b = board({ ability: "wrath", live, targets: [{ id: "t1", gx: 2 }, { id: "t2", gx: 3 }], degrees: { t1: "failure", t2: "success" } });
    const r = await run(b);
    expect(r.performed).toBe(true);
    expect(b.calls.saves.map((s) => [s.target, s.dc])).toEqual([["t1", 26], ["t2", 26]]);
    expect(b.calls.applied[0].degree.conditions).toEqual([{ slug: "slowed", value: 1, durationSeconds: null }]);
    expect(b.calls.applied[1].degree.none).toBe(true);
    expect(b.core.fromUuid).toHaveBeenCalledWith("Compendium.pf2e.bestiary-effects.Item.QSy3KaLI1AYTR7rP");
    expect(curseOf(b).grantedItemIds).toEqual(["cond-t1-slowed", "granted-t1-0"]);
    expect(b.calls.recharge).toEqual([[expect.any(String), "1d4"]]);
    expect(r.gmNote).toMatch(/roll twice/);
  });
});

describe.each([[false], [true]])("group B: the stacking Caresses (live shape %s)", (live) => {
  const value = (b) => ongoingOf(b.effectsOn("t1")[0]).grants[0].value;
  it("the Lamia: Stupefied 1, then +1 per failure to 4, the decay time on the record, then nothing offered", async () => {
    const b = board({ ability: "lamia", live, degrees: { t1: "failure" } });
    await run(b);
    expect(recordOf(b)).toMatchObject({ grants: [{ slug: "stupefied", value: 1 }], maxValue: 4, decay: { everySeconds: 86400, nextAt: 1000 + 86400 }, nextSaveAt: null });
    expect(b.byId("t1").actor.getCondition("stupefied").value).toBe(1);
    const seen = [];
    for (let i = 0; i < 3; i++) { await run(b); seen.push([value(b), b.byId("t1").actor.getCondition("stupefied").value]); }
    expect(seen).toEqual([[2, 2], [3, 3], [4, 4]]);
    expect(b.effectsOn("t1")).toHaveLength(1); // one record, raised in place
    expect(await offer(b)).toEqual([]);
    expect(await run(b)).toEqual({ performed: false });
    expect(b.calls.saves).toHaveLength(4);
  });
  it("a foe already carrying the stack is offered after a fresh one", async () => {
    const b = board({ ability: "lamia", live, targets: [{ id: "t1", gx: 1 }, { id: "t2", gx: 1, gy: 0 }], degrees: { t1: "failure" } });
    await run(b);
    const out = await offer(b);
    expect(out.map((e) => e.targetId)).toEqual(["t2", "t1"]);
    expect(out[1].summary).toMatch(/raises the value it already carries/);
  });
  it("Ishti: Stupefied 2 on a critical failure, then +2 to the cap of 4; the Matriarch: 4 on a critical failure", async () => {
    const i = board({ ability: "ishti", live, degrees: { t1: "criticalFailure" } });
    await run(i);
    expect(value(i)).toBe(2);
    await run(i);
    expect(value(i)).toBe(4);
    expect(await offer(i)).toEqual([]);
    const m = board({ ability: "matriarch", live, degrees: { t1: "criticalFailure" } });
    await run(m);
    expect(value(m)).toBe(4);
    expect(m.calls.saves[0].dc).toBe(28);
  });
  it("a further success leaves the value alone and reports no effect", async () => {
    const b = board({ ability: "lamia", live, degrees: { t1: "failure" } });
    await run(b);
    b.setDegree("t1", "success");
    const r = await run(b);
    expect(value(b)).toBe(1);
    expect(r.text).toMatch(/no effect/);
  });
});

describe.each([[false], [true]])("nothing is spent without a legal target (live shape %s)", (live) => {
  it("no foe in range spends no use, no recharge and posts no card", async () => {
    const b = board({ ability: "prediction-hag", live, targets: [{ id: "t1", gx: 8 }], freqValue: 1 });
    expect(await run(b)).toEqual({ performed: false });
    expect(b.item.toMessage).not.toHaveBeenCalled();
    expect(b.core.setAbilityRecharge).not.toHaveBeenCalled();
    expect(b.core.rollSave).not.toHaveBeenCalled();
  });
  it("an immune foe is skipped and not rolled", async () => {
    const b = board({ ability: "braincloud", live });
    await b.combat.setFlag(MODULE_ID, "npcAbilityImmunity", { [b.item.id]: { t1: 5000 } });
    expect(await run(b)).toEqual({ performed: false });
    expect(b.core.rollSave).not.toHaveBeenCalled();
  });
  it("a mindless foe the system says is immune is skipped", async () => {
    const b = board({ ability: "braincloud", live });
    b.core.isImmuneToAbility = () => true;
    expect(await run(b)).toEqual({ performed: false });
  });
  it("a no-result save is reported for the GM and creates nothing", async () => {
    const b = board({ ability: "braincloud", live });
    b.core.rollSave = vi.fn(async () => null);
    const r = await run(b);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/no save result/);
    expect(b.effectsOn("t1")).toEqual([]);
  });
});

describe("carriedRecord", () => {
  it("finds an effect by key and source, reading a Collection or an Array", () => {
    const rec = { key: "k", sourceCombatantId: "a" };
    const eff = { flags: { [MODULE_ID]: { ongoing: rec } } };
    expect(carriedRecord({ itemTypes: { effect: [eff] } }, { key: "k" }, "a")?.record).toBe(rec);
    expect(carriedRecord({ itemTypes: { effect: new Set([eff]) } }, { key: "k" }, "b")).toBeNull();
    expect(carriedRecord({ itemTypes: { effect: [eff] } }, { key: "k" }, null)?.record).toBe(rec);
    expect(carriedRecord(null, { key: "k" }, "a")).toBeNull();
  });
});
