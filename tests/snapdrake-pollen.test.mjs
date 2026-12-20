import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";
import { validateSaveOverridesTable, setSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadAfflictionTable, applyExposure, findAfflictions, MODULE_ID } from "../scripts/afflictions.mjs";
import { applyOutcomeEffects } from "../scripts/save-outcome-effects.mjs";

// #2764: the Snapdrake family's Spray Pollen (pf2e 8.7.2) read from the REAL pack items. A "basic" Reflex save that lists no damage
// is read as pass or fail (design point 1): a failure or critical failure exposes to the family's pollen, a success or critical success
// does not. The Elite Mutant Cryptid Snapdrake's affliction is DC 30 (design point 3). Live shapes: a target's `system.attributes.immunities`
// is an Array, an actor's items are documents with flags.
const data = checkPf2eDataDir();
const P = `${data.packsDir}/`;
const FILES = {
  snapdrake: "rage-of-elements-bestiary/snapdrake.json",
  marshy: "pfs-season-7-bestiary/7-07/marshy-snapdrake.json",
  elite: "pfs-season-5-bestiary/5-11/elite-mutant-cryptid-snapdrake.json",
};
const FAMILIES = {
  snapdrake: { hash: "1cb7cbdce82567", saveDc: 25, affliction: "snapdrake-pollen", afflictionDc: 25, pollenHash: "1c41c504db2600", basic: true },
  marshy: { hash: "123ad576df31ee", saveDc: 25, affliction: "marshy-snapdrake-pollen", afflictionDc: 25, pollenHash: "1c41c504db2600", basic: false },
  elite: { hash: "13d89c0d3bf80f", saveDc: 28, affliction: "elite-snapdrake-pollen", afflictionDc: 30, pollenHash: "08a2a967090a79", basic: true },
};
const load = (fam) => JSON.parse(readFileSync(P + FILES[fam], "utf8"));
const itemOf = (fam, name) => load(fam).items.find((i) => i.name === name);

const overrides = validateSaveOverridesTable(JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8")));
const afflictions = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const table = loadAfflictionTable(afflictions, { hashOf: descriptionHash });

beforeEach(() => setSaveOverridesTable(overrides.entries));
afterEach(() => setSaveOverridesTable([]));

describe.skipIf(data.missing)("the shipped rows", () => {
  it("the table has no problem line and the affliction table disables nothing", () => {
    requirePf2eDataDir();
    expect(overrides.problems).toEqual([]);
    expect(table.disabled).toEqual([]);
  });
  it.each(Object.keys(FAMILIES))("%s: Spray Pollen is pinned to the pack text's hash and the pollen to its own", (fam) => {
    requirePf2eDataDir();
    const spray = itemOf(fam, "Spray Pollen");
    expect(descriptionHash(spray.system.description.value)).toBe(FAMILIES[fam].hash);
    expect(overrides.entries.some((e) => e.name === "Spray Pollen" && e.descriptionHash === FAMILIES[fam].hash && e.save === "reflex")).toBe(true);
    const pollen = load(fam).items.find((i) => /Snapdrake Pollen$/.test(i.name));
    expect(descriptionHash(pollen.system.description.value)).toBe(FAMILIES[fam].pollenHash);
    expect(table.entries.get(FAMILIES[fam].affliction)?.reviewed.textHash).toBe(FAMILIES[fam].pollenHash);
  });
  it("the affliction stages follow each text: damage, conditions, durations, DC and maximum duration", () => {
    requirePf2eDataDir();
    const stage = (slug, n) => table.entries.get(slug).stages[n];
    for (const slug of ["snapdrake-pollen", "marshy-snapdrake-pollen", "elite-snapdrake-pollen"]) {
      const d = table.entries.get(slug);
      expect(d.save.type).toBe("fortitude");
      expect(d.maxDuration).toBe(48);
      expect(d.traits).toEqual(["plant", "poison"]);
      expect(d.stages.map((s) => s.duration)).toEqual([6, 12, 12]);
      expect(stage(slug, 0).damage).toEqual([{ formula: "1d6", type: "poison" }]);
      expect(stage(slug, 1).damage).toEqual([{ formula: "1d6", type: "poison" }]);
      expect(stage(slug, 2).damage).toEqual([{ formula: "2d6", type: "poison" }]);
      expect(stage(slug, 0).conditions.map((c) => c.slug)).toEqual(["dazzled"]);
      expect(stage(slug, 1).conditions).toEqual([{ slug: "dazzled" }, { slug: "sickened", value: 1 }]);
      expect(stage(slug, 2).conditions).toEqual([{ slug: "confused" }, { slug: "sickened", value: 1 }]);
    }
    expect(table.entries.get("snapdrake-pollen").save.dc).toBe(25);
    expect(table.entries.get("marshy-snapdrake-pollen").save.dc).toBe(25);
    expect(table.entries.get("elite-snapdrake-pollen").save.dc).toBe(30);
  });
});

describe.skipIf(data.missing)("Spray Pollen parsed through the real table", () => {
  const parsed = (fam) => parseSaveAbility(itemOf(fam, "Spray Pollen"), { siblings: [] });
  it.each(Object.keys(FAMILIES))("%s: a 40-foot cone, the item's own DC, 2 actions, a 1d6 recharge", (fam) => {
    requirePf2eDataDir();
    const d = parsed(fam);
    expect(d).toMatchObject({ mode: "auto", save: "reflex", dc: FAMILIES[fam].saveDc, cost: 2, rechargeFormula: "1d6" });
    expect(d.shape).toMatchObject({ areaType: "cone", distanceFeet: 40 });
  });
  it.each(Object.keys(FAMILIES))("%s: failure and critical failure expose to the family's pollen, success and critical success do not", (fam) => {
    requirePf2eDataDir();
    const g = parsed(fam).degrees;
    for (const k of ["failure", "criticalFailure"]) {
      expect(g[k].none).toBe(false);
      expect(g[k].effects).toEqual([expect.objectContaining({ kind: "expose", affliction: FAMILIES[fam].affliction })]);
    }
    for (const k of ["success", "criticalSuccess"]) {
      expect(g[k].none).toBe(true);
      expect(g[k].effects ?? []).toEqual([]);
    }
  });
  it.each(Object.keys(FAMILIES))("%s: a changed text drops its own row", (fam) => {
    requirePf2eDataDir();
    const it2 = structuredClone(itemOf(fam, "Spray Pollen"));
    it2.system.description.value = it2.system.description.value.replace("40", "50");
    expect(parseSaveAbility(it2, { siblings: [] })?.mode).not.toBe("auto");
  });
});

// The outcome path of the real executor (applyNpcAbilityDegree -> applyOutcomeEffects -> applyExposure), with stubbed saves.
function fakeEffect(d, actor) {
  const e = { id: `e${Math.random().toString(36).slice(2, 8)}`, name: d.name, type: "effect", flags: structuredClone(d.flags ?? {}), system: structuredClone(d.system ?? {}),
    update: vi.fn(async (u) => { for (const [k, v] of Object.entries(u)) { if (k === "name") e.name = v; else if (k.startsWith("flags.")) { const [, m, key] = k.split("."); e.flags[m] ??= {}; e.flags[m][key] = structuredClone(v); } } }) };
  actor.items.push(e);
  return e;
}
function victim() {
  const actor = { name: "PC", uuid: "Actor.pc", items: [], system: { attributes: { immunities: [] } },
    get itemTypes() { return { effect: actor.items.filter((i) => i.type === "effect") }; },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => fakeEffect(d, actor))),
    deleteEmbeddedDocuments: vi.fn(async () => {}) };
  return { name: "PC", actor, token: { id: "t1" } };
}
async function resolveDegree(fam, outcome) {
  const d = parseSaveAbility(itemOf(fam, "Spray Pollen"), { siblings: [] });
  expect(d?.degrees, "Spray Pollen parses with degrees").toBeTruthy();
  const degree = d.degrees[outcome];
  expect(degree, `the ${outcome} degree is read`).toBeTruthy();
  const target = victim();
  const applied = []; const damage = []; const saves = [];
  const afflictionDeps = { table, hashOf: descriptionHash, worldTime: () => 1000, round: () => 1,
    rollSave: vi.fn(async (_t, def) => { saves.push(def.save); return "failure"; }),
    applyCondition: vi.fn(async (_t, c) => { applied.push(c); return true; }), removeCondition: vi.fn(), applyDamage: vi.fn(async (_t, x) => { damage.push(x); }), post: vi.fn(), whisper: vi.fn() };
  const combatant = { name: "Snapdrake", token: { id: "src" }, actor: { items: [] } };
  const texts = degree.none ? [] : await applyOutcomeEffects({ combatant, item: { name: "Spray Pollen" }, target, dc: d.dc, afflictions: afflictionDeps, whisper: vi.fn() }, degree.effects ?? []);
  return { texts, markers: findAfflictions(target.actor), applied, damage, saves };
}
describe.skipIf(data.missing)("the exposure outcome", () => {
  it.each([["snapdrake", "failure"], ["marshy", "failure"], ["elite", "failure"], ["snapdrake", "criticalFailure"], ["elite", "criticalFailure"]])("%s %s starts the family's affliction at stage 1 (the initial save is the affliction's own DC)", async (fam, outcome) => {
    requirePf2eDataDir();
    const r = await resolveDegree(fam, outcome);
    expect(r.markers).toHaveLength(1);
    expect(r.markers[0].flags[MODULE_ID].affliction).toMatchObject({ slug: FAMILIES[fam].affliction, stage: 1, pending: false });
    expect(r.applied).toEqual([{ slug: "dazzled", value: null, durationSeconds: null }]);
    expect(r.damage).toEqual([{ formula: "1d6", type: "poison" }]);
    expect(table.entries.get(FAMILIES[fam].affliction).save.dc).toBe(FAMILIES[fam].afflictionDc);
  });
  it.each([["snapdrake", "success"], ["snapdrake", "criticalSuccess"], ["marshy", "success"], ["elite", "criticalSuccess"]])("%s %s exposes nobody", async (fam, outcome) => {
    requirePf2eDataDir();
    const r = await resolveDegree(fam, outcome);
    expect(r.markers).toHaveLength(0);
    expect(r.applied).toEqual([]);
    expect(r.damage).toEqual([]);
  });
});

// The offer: the real readiness builder and vocabulary (the cone path the breath weapons use, computeConePlacements; the plan named
// bestConeFacing, which is the prose-zone seam and not this one), a cone placement stubbed, the recharge read from the combat flag.
import { computeReadyNpcAbilities } from "../scripts/dungeon-combat.mjs";
import { computeNpcAbilityVocabulary } from "../scripts/combat-leaves-4.mjs";
describe.skipIf(data.missing)("the cone is offered through the real vocabulary and the recharge holds", () => {
  const liveItem = (fam) => { const raw = itemOf(fam, "Spray Pollen"); return { id: `sp-${fam}`, name: raw.name, type: "action", slug: null, system: structuredClone(raw.system), update: vi.fn() }; };
  const me = (fam, flags = {}) => { const it = liveItem(fam); const actor = { type: "npc", level: 8, items: [it], itemTypes: { action: [it], weapon: [], feat: [], effect: [] }, traits: new Set(["plant"]), conditions: [], isImmuneTo: () => false, getCondition: () => null }; it.actor = actor;
    return { id: "snap", name: "Snapdrake", isDefeated: false, token: { disposition: -1, width: 1, height: 1, x: 0, y: 0 }, actor, getFlag: () => undefined, flags }; };
  const pc = (id) => ({ id, name: id, token: { id, x: 500, y: 0, width: 1, height: 1 }, actor: { traits: new Set(["humanoid"]), conditions: [], isImmuneTo: () => false, getCondition: () => null } });
  const combatWith = (recharge) => ({ round: 3, turn: 0, scene: { grid: { size: 100, distance: 5 } }, getFlag: (_m, k) => (k === "abilityRecharge" ? recharge : undefined), combatants: [] });
  beforeEach(() => { globalThis.game = { time: { worldTime: 1000 }, i18n: { format: (k) => k }, user: { isGM: true } }; vi.spyOn(console, "warn").mockImplementation(() => {}); });
  afterEach(() => vi.restoreAllMocks());
  const cone = (ids) => async () => [{ centerType: "cone", centerId: ids[0], affected: ids.map((id) => ({ id })), affectedAllies: [] }];
  it.each(Object.keys(FAMILIES))("%s: a 2-action 40-foot cone entry naming who it catches", async (fam) => {
    requirePf2eDataDir();
    const v = await computeNpcAbilityVocabulary(combatWith({}), me(fam), [pc("a"), pc("b")], [], [{ id: "a", name: "a", distanceSquares: 5 }], 3, 100, { cone: cone(["a", "b"]) });
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ name: "Spray Pollen", cost: 2, affectedIds: ["a", "b"] });
  });
  it("is not ready while its 1d6-round recharge runs (round 3 < available at round 5), and ready again at round 5", () => {
    requirePf2eDataDir();
    const m = me("snapdrake");
    const slug = "spray-pollen";
    expect(computeReadyNpcAbilities(combatWith({ snap: { [slug]: { availableAtRound: 5 } } }), m, []).readyAreaAbilities).toHaveLength(0);
    const later = combatWith({ snap: { [slug]: { availableAtRound: 5 } } }); later.round = 5;
    expect(computeReadyNpcAbilities(later, m, []).readyAreaAbilities).toHaveLength(1);
  });
});

describe("the save-override validator's exposure effects (#2764)", () => {
  const raw = () => JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8"));
  const problemsOf = (mutate) => { const t = raw(); const row = t.entries.find((e) => e.name === "Spray Pollen"); mutate(row); return validateSaveOverridesTable(t).problems.join(" | "); };
  it("accepts the shipped rows and rejects a none degree with effects, empty effects, another kind, and a bad basicPassFail", () => {
    expect(validateSaveOverridesTable(raw()).problems).toEqual([]);
    expect(problemsOf((r) => { r.descriptor.degrees.failure.none = true; })).toMatch(/needs a degree that is not none/);
    expect(problemsOf((r) => { r.descriptor.degrees.failure.effects = []; })).toMatch(/non-empty array/);
    expect(problemsOf((r) => { r.descriptor.degrees.failure.effects[0].kind = "damage"; })).toMatch(/must be \{ kind: "expose"/);
    expect(problemsOf((r) => { r.descriptor.basicPassFail = false; })).toMatch(/basicPassFail/);
  });
});
