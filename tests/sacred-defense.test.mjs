import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { sacredDefenseDc, sacredDefenseExpectedTempHp, isSelfSequence, selfCheckExecutors, selfSequenceOffer, DC_PICKS } from "../scripts/sacred-defense.mjs";
import { validateSequence, runSequence, summarizeSequence } from "../scripts/feat-action-sequences.mjs";
import { FEAT_ACTION_OVERRIDES, findFeatActionOverride } from "../scripts/feat-action-overrides.mjs";
import { explainTargetedFeat } from "../scripts/feat-action-shapes.mjs";
import { frequencySpendUpdate, isFrequencyAvailable, frequencyLockUpdate } from "../scripts/frequency-refill.mjs";
import { spendTargetedFeatUse } from "../scripts/combat-primitives.mjs";
import { targetedActionUsable } from "../scripts/combat-leaves.mjs";

// #3338: Sacred Defense (pf2e 8.7.2): a Religion check against DC 30 (DC 40 at legendary for 15/25 temporary HP), the degree
// picks the effect's two ChoiceSets, a critical failure locks the feat for a day. Live shapes used here:
//  - actor.skills.religion: a Statistic with `rank` (0-4, a number), `mod` and `roll()` -> { degreeOfSuccess: 0-3 };
//  - the feat's frequency: `{ value, max, per: "PT1H" }`, spent with a refill stamp flag (#2289);
//  - the effect: a pack item whose two ChoiceSets (flags `dc`, `degree`) the module bakes with applyChoice (#991, #3214).
const PACKS = requirePf2eDataDir().packsDir;
const pack = (...p) => JSON.parse(readFileSync(join(PACKS, ...p), "utf8"));
const featJson = pack("feats", "skill", "level-7", "sacred-defense.json");
const effectJson = pack("feat-effects", "effect-sacred-defense.json");

const STEPS = [
  { kind: "selfSkillCheck", skill: "religion", dcFrom: "sacredDefense" },
  { kind: "applyEffectItem", effect: "selfEffect", dcFlag: "dc", degreeFlag: "degree", fromDegree: { success: { degree: 1 }, criticalSuccess: { degree: 1.5 } }, lockOnCriticalFailureSeconds: 86400 },
];
const ok = (steps, extra = {}) => validateSequence({ steps, ...extra }, { slug: "t" });

describe("sacredDefenseDc (#3338)", () => {
  it("is 30 below legendary whatever the modifier", () => {
    for (const rank of [0, 1, 2, 3]) for (const mod of [0, 10, 25, 40, 60, 80]) expect(sacredDefenseDc(mod, rank), `${rank}/${mod}`).toBe(30);
  });
  it("at legendary picks the DC with the higher expected temporary HP", () => {
    expect(sacredDefenseDc(20, 4)).toBe(30);
    expect(sacredDefenseDc(27, 4)).toBe(30); // equal expected temporary HP: the lower DC
    expect(sacredDefenseDc(30, 4)).toBe(40);
    expect(sacredDefenseDc(45, 4)).toBe(40);
    expect(sacredDefenseDc(60, 4)).toBe(40);
  });
  it("flips exactly where the expected values cross", () => {
    let flip = null;
    for (let mod = 10; mod <= 60; mod += 1) if (sacredDefenseDc(mod, 4) === 40) { flip = mod; break; }
    expect(flip).not.toBeNull();
    expect(sacredDefenseExpectedTempHp(flip, 40)).toBeGreaterThan(sacredDefenseExpectedTempHp(flip, 30));
    expect(sacredDefenseExpectedTempHp(flip - 1, 40)).toBeLessThanOrEqual(sacredDefenseExpectedTempHp(flip - 1, 30));
    for (let mod = flip; mod <= 70; mod += 1) expect(sacredDefenseDc(mod, 4), String(mod)).toBe(40);
  });
  it("counts a natural 20 as one step better and a natural 1 as one step worse", () => {
    // mod 15 vs DC 30: roll 15 totals 30 (a success, 5), a 20 totals 35 (a success raised to a critical success, 10), a 1 totals 16 (a failure worsened to a critical failure).
    // Rolls 15..19 succeed (5 x 5), 20 criticals (10); a 1-14 fails. Expected = (25 + 10) / 20.
    expect(sacredDefenseExpectedTempHp(15, 30)).toBeCloseTo(35 / 20, 10);
    // mod 29 vs DC 30: rolls 1..19 total 30..48: a 1 is a success (30) worsened to a failure; 2..10 succeed (5), 11..19 critical (10), a 20 criticals.
    expect(sacredDefenseExpectedTempHp(29, 30)).toBeCloseTo((9 * 5 + 10 * 10) / 20, 10);
    expect(sacredDefenseExpectedTempHp(-100, 30)).toBe(0);
    expect(sacredDefenseExpectedTempHp(20, 35)).toBe(0); // only DC 30 and 40 exist
  });
  it("tolerates unreadable input: DC 30", () => {
    expect(sacredDefenseDc(Number.NaN, 4)).toBe(30);
    expect(sacredDefenseDc(undefined, 4)).toBe(30);
    expect(sacredDefenseDc(50, undefined)).toBe(30);
  });
  it("maps the DC to the effect's pick: 30 -> 1, 40 -> 3", () => {
    expect(DC_PICKS).toEqual({ 30: 1, 40: 3 });
  });
});

describe("validateSequence: the self check and the effect-from-degree steps (#3338)", () => {
  it("accepts the Sacred Defense sequence", () => {
    expect(ok(STEPS)).toEqual({ ok: true });
  });
  it("rejects a self check with a bad skill, DC source or an extra field", () => {
    expect(ok([{ ...STEPS[0], skill: "nope" }, STEPS[1]]).ok).toBe(false);
    expect(ok([{ ...STEPS[0], dcFrom: "other" }, STEPS[1]]).ok).toBe(false);
    expect(ok([{ ...STEPS[0], dcFrom: undefined }, STEPS[1]]).ok).toBe(false);
    expect(ok([{ ...STEPS[0], against: "dc" }, STEPS[1]]).ok).toBe(false);
  });
  it("rejects an effect step with an unknown source, missing flags, a bad degree map or a bad lock", () => {
    const bad = (over) => ok([STEPS[0], { ...STEPS[1], ...over }]).ok;
    expect(bad({ effect: "someUuid" })).toBe(false);
    expect(bad({ dcFlag: undefined })).toBe(false);
    expect(bad({ degreeFlag: 3 })).toBe(false);
    expect(bad({ fromDegree: {} })).toBe(false);
    expect(bad({ fromDegree: { failure: { degree: 1 } } })).toBe(false);
    expect(bad({ fromDegree: { success: { degree: 0 } } })).toBe(false);
    expect(bad({ fromDegree: { success: 1 } })).toBe(false);
    expect(bad({ lockOnCriticalFailureSeconds: -1 })).toBe(false);
    expect(bad({ lockOnCriticalFailureSeconds: "day" })).toBe(false);
    expect(bad({ extra: true })).toBe(false);
    expect(bad({ lockOnCriticalFailureSeconds: undefined })).toBe(true);
  });
  it("the effect step needs a check before it", () => {
    expect(ok([STEPS[1]]).ok).toBe(false);
    expect(ok([STEPS[1], STEPS[0]]).ok).toBe(false);
  });
  it("existing step forms still validate", () => {
    expect(ok([{ kind: "stride", toward: "target" }, { kind: "strike", onHit: [] }]).ok).toBe(true);
  });
  it("isSelfSequence is true only when the first step is the self check", () => {
    expect(isSelfSequence({ steps: STEPS })).toBe(true);
    expect(isSelfSequence({ steps: [{ kind: "strike", onHit: [] }] })).toBe(false);
    expect(isSelfSequence(null)).toBe(false);
    expect(isSelfSequence({})).toBe(false);
  });
  it("summarises", () => {
    expect(summarizeSequence({ steps: STEPS }, "yourself")).toMatch(/Religion check/);
  });
});

describe("runSequence with the Sacred Defense steps (#3338)", () => {
  const harness = (check = { started: true, outcome: "success" }, effect = { started: true, silent: true }) => {
    const log = [];
    const deps = {
      selfSkillCheck: vi.fn(async () => (log.push("check"), check)),
      applyEffectItem: vi.fn(async () => (log.push("effect"), effect)),
      onFirstResolved: vi.fn(async () => log.push("spend")),
    };
    return { log, deps };
  };
  const run = (deps) => runSequence({ descriptor: { slug: "sacred-defense", params: { steps: STEPS } }, combat: {}, combatant: {}, target: { id: "self" }, deps });
  it("checks, spends the use, then applies the effect", async () => {
    const { log, deps } = harness();
    const r = await run(deps);
    expect(log).toEqual(["check", "spend", "effect"]);
    expect(r.performed).toBe(true);
    expect(r.attacks).toBe(0);
  });
  it("a check that could not be rolled spends nothing and applies nothing", async () => {
    const { log, deps } = harness({ started: false, text: "no Religion" });
    const r = await run(deps);
    expect(log).toEqual(["check"]);
    expect(r.performed).toBe(false);
  });
  it("a failed or critically failed check still spends the use (the action was taken)", async () => {
    for (const outcome of ["failure", "criticalFailure"]) {
      const { log, deps } = harness({ started: true, outcome });
      const r = await run(deps);
      expect(log, outcome).toEqual(["check", "spend", "effect"]);
      expect(r.performed, outcome).toBe(true);
    }
  });
});

// ---- the executors against a live-shaped actor ----

const NOW = 1_000_000;
const world = ({ rank = 3, mod = 25, degree = 2, frequency = { value: 1, max: 1, per: "PT1H" }, rollOptions = null } = {}) => {
  const created = [];
  const updates = [];
  const item = {
    id: "feat1", name: "Sacred Defense", slug: "sacred-defense", uuid: "Actor.a.Item.feat1",
    system: { selfEffect: { uuid: featJson.system.selfEffect.uuid }, frequency: { ...frequency } },
    flags: {},
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    update: vi.fn(async (data) => { updates.push(data); }),
  };
  const roll = vi.fn(async () => ({ degreeOfSuccess: degree }));
  const actor = {
    type: "character", id: "a1", uuid: "Actor.a",
    skills: { religion: { rank, mod, roll } },
    getRollOptions: () => rollOptions ?? [`skill:religion:rank:${rank}`],
    items: [],
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => { created.push(d); return { ...d, id: `e${i}` }; })),
  };
  const executors = selfCheckExecutors({
    combatant: { actor, token: null },
    item,
    now: () => NOW,
    loadEffect: vi.fn(async () => ({ toObject: () => structuredClone(effectJson) })),
    sourceOf: (_c, _i, effect) => effect.toObject(),
    localize: (k) => k,
  });
  return { actor, item, roll, created, updates, executors, ctx: { state: {}, index: 0 } };
};
const tempHpOf = (source) => {
  const sel = source.flags.pf2e.rulesSelections;
  return Math.ceil(sel.dc * sel.degree) * 5; // the effect's own TempHP formula: ceil(dc * degree) * 5
};
const CHECK = STEPS[0];
const EFFECT = STEPS[1];

describe("selfSkillCheck (#3338)", () => {
  it("rolls Religion against DC 30 below legendary and records the degree and the DC pick", async () => {
    const w = world({ rank: 3, mod: 25, degree: 2 });
    const r = await w.executors.selfSkillCheck(CHECK, w.ctx);
    expect(r).toMatchObject({ started: true, outcome: "success" });
    expect(w.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 30 } }));
    expect(w.ctx.state.selfCheck).toEqual({ outcome: "success", dc: 30, dcPick: 1 });
  });
  it("rolls DC 40 when a legendary character does better there", async () => {
    const w = world({ rank: 4, mod: 50, degree: 3 });
    const r = await w.executors.selfSkillCheck(CHECK, w.ctx);
    expect(w.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 40 } }));
    expect(r.outcome).toBe("criticalSuccess");
    expect(w.ctx.state.selfCheck.dcPick).toBe(3);
  });
  it("keeps DC 30 for a legendary character who does better there", async () => {
    const w = world({ rank: 4, mod: 24, degree: 2 });
    await w.executors.selfSkillCheck(CHECK, w.ctx);
    expect(w.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 30 } }));
  });
  it("is not started without a Religion skill or a roll result, and rolls nothing", async () => {
    const w = world();
    delete w.actor.skills.religion;
    expect((await w.executors.selfSkillCheck(CHECK, w.ctx)).started).toBe(false);
    const n = world();
    n.actor.skills.religion.roll = vi.fn(async () => ({}));
    expect((await n.executors.selfSkillCheck(CHECK, n.ctx)).started).toBe(false);
    expect(n.ctx.state.selfCheck).toBeUndefined();
  });
  it("refuses a skill or DC source it does not know", async () => {
    const w = world();
    expect((await w.executors.selfSkillCheck({ ...CHECK, skill: "arcana" }, w.ctx)).started).toBe(false);
    expect((await w.executors.selfSkillCheck({ ...CHECK, dcFrom: "other" }, w.ctx)).started).toBe(false);
    expect(w.roll).not.toHaveBeenCalled();
  });
});

describe("applyEffectItem (#3338)", () => {
  const go = async (opts, outcome, dcPick = 1) => {
    const w = world(opts);
    w.ctx.state.selfCheck = { outcome, dc: dcPick === 3 ? 40 : 30, dcPick };
    const r = await w.executors.applyEffectItem(EFFECT, w.ctx);
    return { w, r };
  };
  it("success at DC 30 creates the effect with picks dc 1, degree 1: 5 temporary HP", async () => {
    const { w, r } = await go({}, "success");
    expect(r.started).toBe(true);
    expect(w.created).toHaveLength(1);
    expect(w.created[0].flags.pf2e.rulesSelections).toEqual({ dc: 1, degree: 1 });
    expect(tempHpOf(w.created[0])).toBe(5);
  });
  it("critical success at DC 30 gives 10", async () => {
    const { w } = await go({}, "criticalSuccess");
    expect(tempHpOf(w.created[0])).toBe(10);
  });
  it("legendary at DC 40: 15 on a success, 25 on a critical success", async () => {
    const a = await go({ rank: 4 }, "success", 3);
    expect(tempHpOf(a.w.created[0])).toBe(15);
    const b = await go({ rank: 4 }, "criticalSuccess", 3);
    expect(tempHpOf(b.w.created[0])).toBe(25);
  });
  it("bakes both ChoiceSet selections into the rules, so the system never prompts", async () => {
    const { w } = await go({}, "success");
    const sets = w.created[0].system.rules.filter((x) => x.key === "ChoiceSet");
    expect(sets.map((s) => s.selection)).toEqual([1, 1]);
  });
  it("a failure and a critical failure apply nothing (the use was still taken)", async () => {
    for (const outcome of ["failure", "criticalFailure"]) {
      const { w, r } = await go({}, outcome);
      expect(r.started, outcome).toBe(true);
      expect(w.created, outcome).toEqual([]);
    }
  });
  it("without a recorded check it applies nothing and is not started", async () => {
    const w = world();
    const r = await w.executors.applyEffectItem(EFFECT, w.ctx);
    expect(r.started).toBe(false);
    expect(w.created).toEqual([]);
  });
  it("a DC 40 pick is refused for a character below legendary (the effect's own rank gate), applying nothing", async () => {
    const { w, r } = await go({ rank: 3 }, "success", 3);
    expect(r.started).toBe(false);
    expect(w.created).toEqual([]);
  });
  it("marks the effect to end with the combat, besides its 1-minute duration", async () => {
    const { w } = await go({}, "success");
    expect(w.created[0].flags["pf2e-dungeon-crawl"].endsWithCombat).toBe(true);
    expect(w.created[0].system.duration).toMatchObject({ unit: "minutes", value: 1 });
  });
  it("a critical failure locks the feat for a day on its frequency record, a failure does not", async () => {
    const crit = await go({}, "criticalFailure");
    expect(crit.w.updates).toEqual([{ "system.frequency.value": 0, "flags.pf2e-dungeon-crawl.frequencyRefillAt": NOW + 86400 }]);
    const plain = await go({}, "failure");
    expect(plain.w.updates).toEqual([]);
    const win = await go({}, "success");
    expect(win.w.updates).toEqual([]);
  });
  it("refuses an effect source other than the feat's own, equal flags, and applies swapped flags in rule order", async () => {
    const w = world();
    w.ctx.state.selfCheck = { outcome: "success", dc: 30, dcPick: 1 };
    expect((await w.executors.applyEffectItem({ ...EFFECT, effect: "someUuid" }, w.ctx)).started).toBe(false);
    expect((await w.executors.applyEffectItem({ ...EFFECT, degreeFlag: "dc" }, w.ctx)).started).toBe(false);
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    const r = await w.executors.applyEffectItem({ ...EFFECT, dcFlag: "degree", degreeFlag: "dc" }, w.ctx);
    expect(r.started).toBe(true);
    expect(w.created[0].flags.pf2e.rulesSelections).toEqual({ dc: 1, degree: 1 });
  });
  it("refuses an effect that cannot be loaded or lacks the named ChoiceSet flags, creating nothing", async () => {
    const w = world();
    w.ctx.state.selfCheck = { outcome: "success", dc: 30, dcPick: 1 };
    const gone = selfCheckExecutors({ combatant: { actor: w.actor }, item: w.item, now: () => NOW, loadEffect: async () => null, sourceOf: () => null, localize: (k) => k });
    expect((await gone.applyEffectItem(EFFECT, w.ctx)).started).toBe(false);
    const wrongFlags = await w.executors.applyEffectItem({ ...EFFECT, dcFlag: "nope" }, w.ctx);
    expect(wrongFlags.started).toBe(false);
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("the frequency: once an hour, a day after a critical failure (#3338)", () => {
  const item = (frequency, flags = {}) => ({ system: { frequency }, getFlag: (s, k) => flags[s]?.[k], update: vi.fn(async () => {}) });
  it("frequencyLockUpdate zeroes the use and stamps the refill a day on", () => {
    expect(frequencyLockUpdate(item({ value: 1, max: 1, per: "PT1H" }), NOW, 86400)).toEqual({ "system.frequency.value": 0, "flags.pf2e-dungeon-crawl.frequencyRefillAt": NOW + 86400 });
  });
  it("without a timed frequency there is no stamp to write: the use is just emptied", () => {
    expect(frequencyLockUpdate(item({ value: 1, max: 1, per: "P1D" }), NOW, 86400)).toEqual({ "system.frequency.value": 0 });
    expect(frequencyLockUpdate(item(undefined), NOW, 86400)).toBeNull();
  });
  it("the locked feat is unavailable for the day and available afterwards", () => {
    const flags = { "pf2e-dungeon-crawl": { frequencyRefillAt: NOW + 86400 } };
    const locked = item({ value: 0, max: 1, per: "PT1H" }, flags);
    expect(isFrequencyAvailable(locked, NOW + 3600)).toBe(false);
    expect(isFrequencyAvailable(locked, NOW + 86399)).toBe(false);
    expect(isFrequencyAvailable(locked, NOW + 86400)).toBe(true);
  });
  it("a spent hourly use comes back after an hour", () => {
    const spent = item({ value: 0, max: 1, per: "PT1H" }, { "pf2e-dungeon-crawl": { frequencyRefillAt: NOW + 3600 } });
    expect(isFrequencyAvailable(spent, NOW + 3599)).toBe(false);
    expect(isFrequencyAvailable(spent, NOW + 3600)).toBe(true);
  });
  it("targetedActionUsable honours the refill stamp (a sequence feat's hourly use returns), and an unstamped empty use stays empty", () => {
    globalThis.game = { time: { worldTime: NOW + 7200 } };
    const actor = { itemTypes: { effect: [] } };
    const descriptor = { cost: 1, traits: [] };
    const turn = { actionsRemaining: 3 };
    const stamped = { ...item({ value: 0, max: 1, per: "PT1H" }, { "pf2e-dungeon-crawl": { frequencyRefillAt: NOW + 3600 } }), system: { frequency: { value: 0, max: 1, per: "PT1H" } } };
    expect(targetedActionUsable(actor, stamped, descriptor, turn)).toBe(true);
    const empty = item({ value: 0, max: 1, per: "P1D" });
    expect(targetedActionUsable(actor, empty, descriptor, turn)).toBe(false);
    globalThis.game = { time: { worldTime: NOW } };
    expect(targetedActionUsable(actor, stamped, descriptor, turn)).toBe(false);
    delete globalThis.game;
  });
  it("spendTargetedFeatUse spends an hourly use with the refill stamp (and a daily one as before)", async () => {
    globalThis.game = { time: { worldTime: NOW } };
    const hourly = item({ value: 1, max: 1, per: "PT1H" });
    await spendTargetedFeatUse(hourly);
    expect(hourly.update).toHaveBeenCalledWith(frequencySpendUpdate(hourly, NOW));
    expect(hourly.update.mock.calls[0][0]).toEqual({ "system.frequency.value": 0, "flags.pf2e-dungeon-crawl.frequencyRefillAt": NOW + 3600 });
    const daily = item({ value: 2, max: 2, per: "P1D" });
    await spendTargetedFeatUse(daily);
    expect(daily.update).toHaveBeenCalledWith({ "system.frequency.value": 1 });
    const empty = item({ value: 0, max: 1, per: "P1D" });
    await spendTargetedFeatUse(empty);
    expect(empty.update).not.toHaveBeenCalled();
    delete globalThis.game;
  });
});

describe("the shipped sacred-defense override (#3338)", () => {
  const item = { id: "f1", slug: "sacred-defense", name: "Sacred Defense", type: "feat", system: { ...featJson.system, slug: "sacred-defense" } };
  it("is a sequence entry that passes validation and pins to the real feat text", () => {
    const entry = FEAT_ACTION_OVERRIDES.get("sacred-defense");
    expect(entry?.shape).toBe("sequence");
    expect(entry.params.steps).toEqual(STEPS);
    expect(entry.reviewer).toBeTruthy();
    expect(findFeatActionOverride(item)).toBe(entry);
  });
  it("is offered through the sequence route although the feat has a selfEffect (the override handles it)", () => {
    expect(item.system.selfEffect).toBeTruthy();
    const { descriptor, reason } = explainTargetedFeat(item);
    expect(reason).toBeNull();
    expect(descriptor.shape).toBe("sequence");
    expect(descriptor.source).toBe("override");
    expect(descriptor.cost).toBe(1);
  });
  it("is disabled when the item's text drifts", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const drifted = { ...item, system: { ...item.system, description: { value: item.system.description.value.replace("5 temporary Hit Points", "6 temporary Hit Points") } } };
    expect(findFeatActionOverride(drifted)).toBeNull();
    warn.mockRestore();
  });
});

describe("the self offer (#3338)", () => {
  const descriptor = { shape: "sequence", params: { steps: STEPS }, cost: 1 };
  const item = { id: "f1", slug: "sacred-defense", name: "Sacred Defense", type: "feat", system: { traits: { value: ["divine", "general", "skill"] } } };
  it("one entry with no target, naming the check and the temporary HP", () => {
    const entries = selfSequenceOffer({ skills: { religion: { rank: 3 } } }, item, descriptor);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ itemId: "f1", slug: "sacred-defense", cost: 1, targetId: null, attack: false });
    expect(entries[0].effectSummary).toMatch(/Religion/);
  });
  it("none for an actor with no Religion skill", () => {
    expect(selfSequenceOffer({ skills: {} }, item, descriptor)).toEqual([]);
    expect(selfSequenceOffer({}, item, descriptor)).toEqual([]);
  });
});
