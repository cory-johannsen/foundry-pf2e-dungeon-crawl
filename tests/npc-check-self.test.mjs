import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { validateCheckTable, checkEntryFor, describeCheckEntry } from "../scripts/npc-check-abilities.mjs";
import { simpleDcForLevel } from "../scripts/skill-challenge-mechanics.mjs";
import { levelStandardDc, bestSkillMod, selfCheckCandidate, resolveSelfCheck, applyNpcSelfCheck } from "../scripts/npc-check-self.mjs";

// #3215 Task 1: the `self` mode and the `levelStandard` DC of the check family (pure half).
// GM Core "DC by level" (-1..25: 13 14 15 16 18 19 20 22 23 24 26 27 28 30 31 32 34 35 36 38 39 40 42 44 46 48 50) was compared with
// SIMPLE_DC_BY_LEVEL in skill-challenge-mechanics.mjs line by line: they agree for every level, so levelStandardDc delegates to simpleDcForLevel.
const GM_CORE = [13, 14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];

const hash = "0123456789abcd";
function selfEntry(over = {}) {
  return {
    key: "check-vs-dc|test-stance", name: "Test Stance", descriptionHash: hash, cost: 1,
    check: { kind: "skill", skills: ["deception"], dc: "levelStandard" },
    targets: { mode: "self" },
    outcomes: { criticalSuccess: [{ kind: "grantEffect", uuid: "Compendium.pf2e.feat-effects.Item.kyrvZfZfzKK1vx9b", name: "Stance: Test", preset: { flag: "auraRadius", value: 20 } }] },
    immunity: { trigger: "critFailure", seconds: 60 },
    reviewer: "#3215 test entry, long enough",
    fixture: { name: "Test Stance", cost: 1, descriptionHash: hash },
    ...over,
  };
}
const problemsOf = (e) => validateCheckTable({ entries: [e] }).problems;

describe("levelStandardDc", () => {
  it("is the GM Core DC by level", () => {
    expect(levelStandardDc(4)).toBe(19);
    expect(levelStandardDc(0)).toBe(14);
    expect(levelStandardDc(1)).toBe(15);
    expect(levelStandardDc(10)).toBe(27);
    GM_CORE.forEach((dc, i) => expect(levelStandardDc(i - 1), `level ${i - 1}`).toBe(dc));
    expect(GM_CORE.map((_, i) => simpleDcForLevel(i - 1))).toEqual(GM_CORE);
  });
});

describe("validateCheckTable: the self mode and the levelStandard DC", () => {
  it("accepts a self entry with skills and the levelStandard DC", () => {
    expect(problemsOf(selfEntry())).toEqual([]);
    expect(problemsOf(selfEntry({ check: { kind: "skill", skills: ["society", "warfare-lore"], dc: "levelStandard" } }))).toEqual([]);
  });
  it("rejects a self entry carrying a range, hearing or understanding", () => {
    expect(problemsOf(selfEntry({ targets: { mode: "self", rangeFeet: 30 } })).join()).toMatch(/rangeFeet/);
    expect(problemsOf(selfEntry({ targets: { mode: "self", hear: true } })).join()).toMatch(/hear/);
  });
  it("rejects levelStandard with a foe mode, with a Demoralize, an empty skills list, or a single `skill` field", () => {
    expect(problemsOf(selfEntry({ targets: { mode: "one", rangeFeet: 30 } })).join()).toMatch(/levelStandard/);
    expect(problemsOf(selfEntry({ check: { kind: "demoralize" } })).join()).toMatch(/self/);
    expect(problemsOf(selfEntry({ check: { kind: "skill", skills: [], dc: "levelStandard" } })).join()).toMatch(/skills/);
    expect(problemsOf(selfEntry({ check: { kind: "skill", skill: "deception", dc: "levelStandard" } })).join()).toMatch(/skills/);
  });
  it("rejects a self entry whose check is a foe DC, or whose skills are not slugs", () => {
    expect(problemsOf(selfEntry({ check: { kind: "skill", skills: ["deception"], dc: "will" } })).join()).toMatch(/self/);
    expect(problemsOf(selfEntry({ check: { kind: "skill", skills: ["Not A Slug"], dc: "levelStandard" } })).join()).toMatch(/skill slug/);
  });
  it("rejects a self entry whose immunity is not { trigger: critFailure, seconds }", () => {
    expect(problemsOf(selfEntry({ immunity: { trigger: "always", seconds: 60 } })).join()).toMatch(/critFailure/);
    expect(problemsOf(selfEntry({ immunity: undefined }))).toEqual([]);
  });
  it("keeps every shipped foe entry valid", () => {
    const raw = JSON.parse(readFileSync(new URL("../data/npc-check-abilities.json", import.meta.url), "utf8"));
    expect(validateCheckTable(raw).problems).toEqual([]);
  });
});

describe("bestSkillMod (live shape: actor.skills keyed by slug, Lore included, each with a numeric mod)", () => {
  const actor = (skills, stats = {}) => ({ skills, getStatistic: (s) => stats[s] ?? null });
  it("returns the higher of two skills", () => {
    expect(bestSkillMod(actor({ society: { mod: 5 }, "warfare-lore": { mod: 9 } }), ["society", "warfare-lore"])).toEqual({ skill: "warfare-lore", mod: 9 });
    expect(bestSkillMod(actor({ society: { mod: 11 }, "warfare-lore": { mod: 9 } }), ["society", "warfare-lore"])).toEqual({ skill: "society", mod: 11 });
  });
  it("returns the one present when the other is absent, a tie keeps the first listed", () => {
    expect(bestSkillMod(actor({ society: { mod: 5 } }), ["society", "warfare-lore"])).toEqual({ skill: "society", mod: 5 });
    expect(bestSkillMod(actor({ society: { mod: 7 }, "warfare-lore": { mod: 7 } }), ["society", "warfare-lore"])).toEqual({ skill: "society", mod: 7 });
  });
  it("falls back to getStatistic and returns null when neither is readable", () => {
    expect(bestSkillMod(actor({}, { "warfare-lore": { mod: 4 } }), ["society", "warfare-lore"])).toEqual({ skill: "warfare-lore", mod: 4 });
    expect(bestSkillMod(actor({}), ["society", "warfare-lore"])).toBeNull();
    expect(bestSkillMod(actor({ society: { mod: "x" } }), ["society"])).toBeNull();
    expect(bestSkillMod(null, ["society"])).toBeNull();
  });
});

// ---- Task 2: the two shipped entries and the self-check runtime ----
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/npc-check-abilities-slice.json");
const idOf = (uuid) => uuid.split(".").at(-1);
const SHIPPED = validateCheckTable(load("data/npc-check-abilities.json"), { effectRules: (uuid) => SLICE.effects[idOf(uuid)]?.rules ?? null });
const featOf = (name) => structuredClone(SLICE.entries.find((e) => e.name === name).item);
const DEVRIN = "Devrin's Cunning Stance";
const STRATEGIST = "Strategist Stance";
const entryOf = (name) => checkEntryFor(featOf(name), SHIPPED.entries);
const EFFECT_IDS = { [DEVRIN]: "kyrvZfZfzKK1vx9b", [STRATEGIST]: "z6oLNlBs724PCcR6" };

/** A live-shaped NPC marshal: `skills` keyed by slug (Lore included), numeric `level`, effects in itemTypes. */
function marshal({ level = 4, skills = {}, effects = [] } = {}) {
  return { id: "m1", uuid: "Actor.m1", type: "npc", level, skills, itemTypes: { effect: effects, feat: [], action: [] }, getStatistic: () => null };
}
const withUuid = (item, id = "feat1") => ({ ...item, id, uuid: `Actor.m1.Item.${id}` });

describe("the two shipped entries (#3215)", () => {
  it("validate with their effects resolving, each pinned by hash to the real feat text", () => {
    expect(SHIPPED.problems).toEqual([]);
    for (const name of [DEVRIN, STRATEGIST]) {
      const e = entryOf(name);
      expect(e, name).toBeTruthy();
      expect(e).toMatchObject({ cost: 1, targets: { mode: "self" }, immunity: { trigger: "critFailure", seconds: 60 } });
      const grant = (d) => e.outcomes[d]?.[0];
      const uuid = `Compendium.pf2e.feat-effects.Item.${EFFECT_IDS[name]}`;
      expect(grant("criticalSuccess")).toMatchObject({ kind: "grantEffect", uuid, preset: { flag: "auraRadius", value: 20 } });
      expect(grant("success")).toMatchObject({ kind: "grantEffect", uuid, preset: { flag: "auraRadius", value: 15 } });
      expect(e.outcomes.failure).toBeUndefined();
      expect(e.outcomes.criticalFailure).toBeUndefined();
      // the ChoiceSet's real values are the numbers 20 and 15 under the flag auraRadius
      const choice = SLICE.effects[EFFECT_IDS[name]].rules.find((r) => r.key === "ChoiceSet");
      expect(choice.flag).toBe("auraRadius");
      expect(choice.choices.map((c) => c.value)).toEqual([20, 15]);
    }
    expect(entryOf(DEVRIN).check).toEqual({ kind: "skill", skills: ["deception"], dc: "levelStandard" });
    expect(entryOf(STRATEGIST).check).toEqual({ kind: "skill", skills: ["society", "warfare-lore"], dc: "levelStandard" });
  });
  it("a changed feat text turns the entry off", () => {
    const f = featOf(DEVRIN);
    f.system.description.value += "<p>Extra.</p>";
    expect(checkEntryFor(f, SHIPPED.entries)).toBeNull();
  });
  it("describes a self entry by its skills and the level-standard DC", () => {
    expect(describeCheckEntry(entryOf(STRATEGIST), [])).toMatch(/rolls society or warfare-lore against the level-standard DC/);
  });
});

describe("resolveSelfCheck (level 4 -> DC 19)", () => {
  const entry = () => entryOf(DEVRIN);
  const at = (total, natural = 10, level = 4) => resolveSelfCheck({ entry: entry(), actor: marshal({ level }), rolled: { total, natural } });
  it("maps the total to the degree, the level-standard DC, never the level number", () => {
    expect(at(29)).toMatchObject({ dc: 19, degree: "criticalSuccess" });
    expect(at(19)).toMatchObject({ dc: 19, degree: "success" });
    expect(at(12)).toMatchObject({ dc: 19, degree: "failure" });
    expect(at(8)).toMatchObject({ dc: 19, degree: "criticalFailure" });
  });
  it("a natural 20 and a natural 1 shift one step", () => {
    expect(at(19, 20).degree).toBe("criticalSuccess");
    expect(at(12, 20).degree).toBe("success");
    expect(at(19, 1).degree).toBe("failure");
    expect(at(12, 1).degree).toBe("criticalFailure");
  });
  it("carries the degree's outcomes: the preset 20 on a critical success, 15 on a success, none otherwise", () => {
    expect(at(29).outcomes[0].preset).toEqual({ flag: "auraRadius", value: 20 });
    expect(at(19).outcomes[0].preset).toEqual({ flag: "auraRadius", value: 15 });
    expect(at(12).outcomes).toEqual([]);
    expect(at(8).outcomes).toEqual([]);
  });
  it("reads the level from the live actor, falling back to system.details.level", () => {
    expect(resolveSelfCheck({ entry: entry(), actor: { system: { details: { level: { value: 10 } } } }, rolled: { total: 27, natural: 10 } }).dc).toBe(27);
  });
});

describe("selfCheckCandidate", () => {
  const base = (over = {}) => {
    const item = withUuid(featOf(DEVRIN));
    return { entry: entryOf(DEVRIN), item, combatant: { id: "c-m1", actor: marshal({ skills: { deception: { mod: 8 } } }) }, now: 1000, immunityUntil: 0, ...over };
  };
  it("offers the marshal itself as the one target", () => {
    const args = base();
    expect(selfCheckCandidate(args)).toEqual({ entry: args.entry, targets: [args.combatant] });
  });
  it("is null while the lockout window is live and offered again once it has passed", () => {
    expect(selfCheckCandidate(base({ immunityUntil: 1060 }))).toBeNull();
    expect(selfCheckCandidate(base({ immunityUntil: 1000 }))).not.toBeNull();
    expect(selfCheckCandidate(base({ immunityUntil: 999 }))).not.toBeNull();
  });
  it("is null when no listed skill is readable", () => {
    const args = base();
    args.combatant.actor.skills = {};
    expect(selfCheckCandidate(args)).toBeNull();
  });
  it("is null when the stance effect is already on the marshal (by origin item or by name)", () => {
    const args = base();
    args.combatant.actor.itemTypes.effect = [{ id: "e1", name: "Stance: Devrin's Cunning Stance", system: { context: { origin: { item: args.item.uuid } } } }];
    expect(selfCheckCandidate(args)).toBeNull();
    args.combatant.actor.itemTypes.effect = [{ id: "e1", name: "Stance: Devrin's Cunning Stance", system: { context: { origin: { item: "Compendium.pf2e.feats-srd.Item.x" } } } }];
    expect(selfCheckCandidate(args)).toBeNull();
    args.combatant.actor.itemTypes.effect = [{ id: "e2", name: "Stance: Strategist Stance", system: {} }];
    expect(selfCheckCandidate(args)).not.toBeNull(); // another stance does not block this one (entering swaps it)
  });
  it("Strategist Stance is offered with Society alone when there is no Warfare Lore", () => {
    const item = withUuid(featOf(STRATEGIST), "feat2");
    const args = { entry: entryOf(STRATEGIST), item, combatant: { id: "c", actor: marshal({ skills: { society: { mod: 3 } } }) }, now: 1, immunityUntil: 0 };
    expect(selfCheckCandidate(args)).not.toBeNull();
  });
});

describe("applyNpcSelfCheck (fake host)", () => {
  function run(name, { total, natural = 10, level = 4, skills, previous = null, rollNull = false, now = 1000 } = {}) {
    const entry = entryOf(name);
    const item = withUuid(featOf(name));
    const actor = marshal({ level, skills: skills ?? { deception: { mod: 6 }, society: { mod: 5 }, "warfare-lore": { mod: 9 } } });
    const combatant = { id: "c-m1", name: "Marshal", actor, token: { id: "t1" } };
    const host = {
      rollSkillTotal: vi.fn(async () => (rollNull ? null : { total, natural })),
      applyDegree: vi.fn(async () => "Stance applied"),
      setImmunity: vi.fn(async () => {}),
      findActiveStanceEffectId: vi.fn(async () => previous),
      now: () => now,
    };
    actor.deleteEmbeddedDocuments = vi.fn(async () => {});
    return { entry, item, combatant, host, actor, run: () => applyNpcSelfCheck({ combat: { id: "cb" }, combatant, item, entry }, host) };
  }
  it("a critical success grants the stance with preset 20 on the marshal itself and writes no lockout", async () => {
    const t = run(DEVRIN, { total: 29 });
    const r = await t.run();
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(t.host.rollSkillTotal).toHaveBeenCalledWith(t.actor, "deception");
    const [, , , target, degree] = t.host.applyDegree.mock.calls[0];
    expect(target).toBe(t.combatant);
    expect(degree.effects[0]).toMatchObject({ kind: "grantEffect", preset: { flag: "auraRadius", value: 20 } });
    expect(t.host.setImmunity).not.toHaveBeenCalled();
    expect(r.text).toMatch(/DC 19/);
    expect(r.text).toMatch(/critical success/);
  });
  it("a success grants preset 15", async () => {
    const t = run(DEVRIN, { total: 19 });
    await t.run();
    expect(t.host.applyDegree.mock.calls[0][4].effects[0].preset.value).toBe(15);
  });
  it("a failure grants nothing and records nothing, but the action is spent", async () => {
    const t = run(DEVRIN, { total: 12 });
    const r = await t.run();
    expect(r).toMatchObject({ performed: true, tone: "failure" });
    expect(t.host.applyDegree).not.toHaveBeenCalled();
    expect(t.host.setImmunity).not.toHaveBeenCalled();
  });
  it("a critical failure records the 60 s window on the marshal for this feat and grants nothing", async () => {
    const t = run(DEVRIN, { total: 8, now: 1000 });
    const r = await t.run();
    expect(r.tone).toBe("failure");
    expect(t.host.applyDegree).not.toHaveBeenCalled();
    expect(t.host.setImmunity).toHaveBeenCalledWith({ id: "cb" }, t.item.id, "c-m1", 1060);
    expect(r.text).toMatch(/can't use it again for 1 minute/);
  });
  it("Strategist Stance rolls the better of Society and Warfare Lore", async () => {
    const t = run(STRATEGIST, { total: 25 });
    await t.run();
    expect(t.host.rollSkillTotal).toHaveBeenCalledWith(t.actor, "warfare-lore");
    const t2 = run(STRATEGIST, { total: 25, skills: { society: { mod: 12 }, "warfare-lore": { mod: 9 } } });
    await t2.run();
    expect(t2.host.rollSkillTotal).toHaveBeenCalledWith(t2.actor, "society");
  });
  it("entering a stance ends the one the marshal was in, only after the new stance is in place", async () => {
    const t = run(DEVRIN, { total: 29, previous: "oldStance" });
    const order = [];
    t.host.applyDegree.mockImplementation(async () => { order.push("grant"); return "ok"; });
    t.actor.deleteEmbeddedDocuments.mockImplementation(async () => { order.push("delete"); });
    await t.run();
    expect(t.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["oldStance"]);
    expect(order).toEqual(["grant", "delete"]);
  });
  it("a failure does not end the stance the marshal is in", async () => {
    const t = run(DEVRIN, { total: 12, previous: "oldStance" });
    await t.run();
    expect(t.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("an unreadable roll performs nothing", async () => {
    expect(await run(DEVRIN, { total: 0, rollNull: true }).run()).toEqual({ performed: false });
  });
  it("never touches a foe: the host is given no foe, only the marshal", async () => {
    const t = run(DEVRIN, { total: 29 });
    await t.run();
    for (const call of t.host.applyDegree.mock.calls) expect(call[3]).toBe(t.combatant);
  });
});
