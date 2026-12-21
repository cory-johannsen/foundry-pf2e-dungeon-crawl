// #3147: the choice-effect classifier. Inline docs mirror the real 8.7.2 pack shape (always run);
// the real-data block reads the pinned pf2e packs and is skipped locally without them, run under CI.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { readPackDocs } from "../tools/lib/pf2e-pack-docs.mjs";
import { classifyChoiceEffect, buildChoiceEffectAudit, sluggify } from "../tools/lib/choice-effect-classify.mjs";

const ALLOWED = new Set(["arcane-cascade", "unfazed-assessment"]);
const cs = (choices, extra = {}) => ({ key: "ChoiceSet", flag: "f", choices, ...extra });
const effect = (name, rules, unit = "encounter") => ({ _id: `id-${name}`, name, type: "effect", system: { rules, duration: { unit, value: -1 } } });
const feat = (name, { actions = 1, type = "action", traits = [], via = "selfEffect" } = {}) => ({
  name, slug: sluggify(name), actions, actionType: type, traits, via,
});
const LIST = [{ value: "force", label: "PF2E.TraitForce" }, { value: "fire", label: "PF2E.TraitFire" }];

describe("classifyChoiceEffect (plain compendium shape)", () => {
  it("a fixed-list ChoiceSet of an action feat is `candidate: list`", () => {
    const r = classifyChoiceEffect(effect("Effect: Foo", [cs(LIST)]), { feats: [feat("Foo")], allowedSlugs: ALLOWED, pack: "feat-effects" });
    expect(r).toMatchObject({ name: "Effect: Foo", hide: ["ChoiceSet"], shape: "fixed-list", source: "action-feat", status: "candidate: list" });
    expect(r.reason).toBeTruthy();
  });
  it("a two-ChoiceSet effect says applyChoice takes an ordered pick list, never `needs code` (#3361)", () => {
    const r = classifyChoiceEffect(effect("Effect: Two", [cs(LIST), cs(LIST, { flag: "g" })]), { feats: [feat("Two")], allowedSlugs: ALLOWED, pack: "feat-effects" });
    expect(r.status).toBe("candidate: list");
    expect(r.reason).toMatch(/2 ChoiceSets \(applyChoice takes an ordered pick list, one pick per set/);
    expect(r.reason).toMatch(/combination cap/);
    expect(r.reason).not.toMatch(/needs code|exactly one/);
  });
  it("a two-ChoiceSet effect with an uninterpretable set keeps the module-support note after the pick-list note (#3361)", () => {
    const r = classifyChoiceEffect(effect("Effect: Two", [cs(LIST), cs({ config: "other" }, { flag: "g" })]), { feats: [feat("Two")], allowedSlugs: ALLOWED, pack: "feat-effects" });
    expect(r.reason).toMatch(/ordered pick list.*; choices legalChoices cannot resolve \(needs module support\)/);
  });
  it("an owned-item query ChoiceSet is `candidate: query`", () => {
    const r = classifyChoiceEffect(effect("Effect: Bar", [cs({ ownedItems: true, types: ["weapon"] })]), { feats: [feat("Bar", { actions: null, type: "free" })], allowedSlugs: ALLOWED, pack: "feat-effects" });
    expect(r).toMatchObject({ shape: "query", source: "action-feat", status: "candidate: query" });
  });
  it("a GrantItem-only stance is out of scope with its gate named", () => {
    const r = classifyChoiceEffect(effect("Stance: Baz", [{ key: "GrantItem", uuid: "Compendium.pf2e.conditionitems.Item.Off-Guard" }]), { feats: [feat("Baz", { traits: ["stance"] })], allowedSlugs: ALLOWED, pack: "feat-effects" });
    expect(r).toMatchObject({ hide: ["GrantItem"], shape: null, source: "stance", status: "out of scope" });
    expect(r.reason).toMatch(/GrantItem/);
  });
  it("an hours duration is out of scope (isUnsafeChoiceEffect never allows hours)", () => {
    const r = classifyChoiceEffect(effect("Effect: Qux", [cs(LIST)], "hours"), { feats: [feat("Qux")], allowedSlugs: ALLOWED, pack: "feat-effects" });
    expect(r.hide).toEqual(["ChoiceSet", "duration-hours"]);
    expect(r).toMatchObject({ status: "out of scope" });
    expect(r.reason).toMatch(/hours/);
  });
  it("a passive and a reaction feat's effect are out of scope", () => {
    for (const type of ["passive", "reaction"]) {
      const r = classifyChoiceEffect(effect("Effect: P", [cs(LIST)]), { feats: [feat("P", { actions: null, type })], allowedSlugs: ALLOWED, pack: "feat-effects" });
      expect(r).toMatchObject({ source: type, status: "out of scope" });
    }
  });
  it("an effect with a TokenMark needs a target and is out of scope", () => {
    const r = classifyChoiceEffect(effect("Effect: T", [cs(LIST), { key: "TokenMark", slug: "m" }]), { feats: [feat("T")], allowedSlugs: ALLOWED, pack: "feat-effects" });
    expect(r).toMatchObject({ shape: "needs-target", status: "out of scope" });
  });
  it("a slug in allowedSlugs is `allowed`, whatever else it is", () => {
    const r = classifyChoiceEffect(effect("Stance: Arcane Cascade", [cs(LIST)]), { feats: [feat("Arcane Cascade", { traits: ["stance"] })], allowedSlugs: ALLOWED, pack: "feat-effects" });
    expect(r).toMatchObject({ source: "stance", status: "allowed" });
  });
  it("an effect only a feat's text links (no selfEffect) is out of scope: the vocabulary never reads it", () => {
    const r = classifyChoiceEffect(effect("Effect: L", [cs(LIST)]), { feats: [feat("L", { via: "text" })], allowedSlugs: ALLOWED, pack: "feat-effects" });
    expect(r.status).toBe("out of scope");
    expect(r.reason).toMatch(/selfEffect/);
  });
  it("spell and equipment effects are listed out of scope", () => {
    for (const [pack, source] of [["spell-effects", "spell"], ["equipment-effects", "equipment"]]) {
      const r = classifyChoiceEffect(effect("Effect: S", [cs(LIST)]), { feats: [], allowedSlugs: ALLOWED, pack });
      expect(r).toMatchObject({ source, status: "out of scope" });
    }
  });
  it("sluggify matches the system's slug for a name (compendium JSON carries slug null)", () => {
    expect(sluggify("Twinned Defense (Swashbuckler)")).toBe("twinned-defense-swashbuckler");
    expect(sluggify("Assume Earth's Mantle")).toBe("assume-earths-mantle");
  });
});

describe("classifyChoiceEffect (live shape)", () => {
  // A live item: slug at the top level, traits.value a Set, system.rules an Array, uuid by id.
  it("classifies a live-shaped effect and feat the same as the compendium shape", () => {
    const plain = classifyChoiceEffect(effect("Effect: Foo", [cs(LIST)]), { feats: [feat("Foo", { traits: ["stance"] })], allowedSlugs: ALLOWED, pack: "feat-effects" });
    const liveFeat = { name: "Foo", slug: "foo", system: { slug: "foo", actions: { value: 1 }, actionType: { value: "action" }, traits: { value: new Set(["stance"]) } }, via: "selfEffect" };
    const liveEffect = { ...effect("Effect: Foo", [cs(LIST)]), slug: "effect-foo", system: { slug: "effect-foo", rules: [cs(LIST)], duration: { unit: "encounter", value: -1 } } };
    const live = classifyChoiceEffect(liveEffect, { feats: [liveFeat], allowedSlugs: ALLOWED, pack: "feat-effects" });
    expect(live.status).toBe(plain.status);
    expect(live.source).toBe("stance");
    expect(live.shape).toBe(plain.shape);
  });
  it("a null/absent rules array or missing system does not throw", () => {
    expect(() => classifyChoiceEffect({ name: "Effect: Z" }, { feats: [], allowedSlugs: ALLOWED, pack: "feat-effects" })).not.toThrow();
  });
});

describe("buildChoiceEffectAudit", () => {
  const eff = [
    { pack: "feat-effects", doc: effect("Effect: B", [cs(LIST)]) },
    { pack: "feat-effects", doc: effect("Effect: A", [cs({ ownedItems: true, types: ["weapon"] })]) },
    { pack: "spell-effects", doc: effect("Spell Effect: C", [cs(LIST)]) },
    { pack: "feat-effects", doc: effect("Effect: Plain", [{ key: "FlatModifier" }]) }, // no ChoiceSet/GrantItem: not listed
  ];
  const feats = [{ name: "A", slug: "a", system: { selfEffect: { name: "Effect: A", uuid: "Compendium.pf2e.feat-effects.Item.Effect: A" }, actions: { value: 1 }, actionType: { value: "action" }, traits: { value: [] } } }];
  it("lists only ChoiceSet/GrantItem effects, sorted by name, with counts", () => {
    const a = buildChoiceEffectAudit({ effects: eff, feats, allowedSlugs: ALLOWED, source: "s" });
    expect(a.rows.map((r) => r.name)).toEqual(["Effect: A", "Effect: B", "Spell Effect: C"]);
    expect(a.counts.total).toBe(3);
    expect(a.counts.byStatus).toEqual({ "candidate: query": 1, "out of scope": 2 });
    expect(a.rows[0].feats.map((f) => f.slug)).toEqual(["a"]);
  });
  it("is deterministic: input order does not change the output", () => {
    const x = buildChoiceEffectAudit({ effects: eff, feats, allowedSlugs: ALLOWED, source: "s" });
    const y = buildChoiceEffectAudit({ effects: [...eff].reverse(), feats, allowedSlugs: ALLOWED, source: "s" });
    expect(JSON.stringify(y)).toBe(JSON.stringify(x));
  });
  it("links a live selfEffect uuid given by document id as well as by name", () => {
    const byId = [{ ...feats[0], system: { ...feats[0].system, selfEffect: { name: "Effect: A", uuid: "Compendium.pf2e.feat-effects.Item.id-Effect: A" } } }];
    const a = buildChoiceEffectAudit({ effects: eff, feats: byId, allowedSlugs: ALLOWED, source: "s" });
    expect(a.rows[0].feats.map((f) => f.slug)).toEqual(["a"]);
  });
});

const data = checkPf2eDataDir();
const needsData = process.env.CI ? false : data.missing;
describe.skipIf(needsData)("real pf2e 8.7.2 effects classify as the audit expects", () => {
  let audit, scratch;
  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), "choice-classify-"));
    const effects = [];
    for (const pack of ["feat-effects"]) for (const doc of await readPackDocs(data.packsDir, pack, { scratchDir: scratch })) effects.push({ pack, doc });
    const feats = [...(await readPackDocs(data.packsDir, "feats", { scratchDir: scratch })), ...(await readPackDocs(data.packsDir, "actions", { scratchDir: scratch }))];
    audit = buildChoiceEffectAudit({ effects, feats, allowedSlugs: ALLOWED, source: "t" });
  }, 120000);
  afterAll(() => { if (scratch) rmSync(scratch, { recursive: true, force: true }); });
  const row = (n) => audit.rows.find((r) => r.name === n);
  it("Arcane Cascade is an allowed stance with a fixed list", () => {
    expect(row("Stance: Arcane Cascade")).toMatchObject({ shape: "fixed-list", source: "stance", status: "allowed" });
  });
  it("Divine Weapon (ownedItems) is a query, a free action feat", () => {
    expect(row("Effect: Divine Weapon")).toMatchObject({ shape: "query", source: "action-feat" });
  });
  it("Osteo Armaments (hours) is out of scope", () => {
    expect(row("Effect: Osteo Armaments")).toMatchObject({ status: "out of scope" });
  });
  it("Bullet Dancer Stance (GrantItem only) is out of scope naming its gate", () => {
    expect(row("Stance: Bullet Dancer Stance").reason).toMatch(/GrantItem/);
  });
  it("Unfazed Assessment needs a target (TokenMark) and is allowed through the targeted list", () => {
    expect(row("Effect: Unfazed Assessment")).toMatchObject({ shape: "needs-target", status: "allowed" });
  });
});
