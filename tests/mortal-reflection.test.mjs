import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import Ajv from "ajv";
import { ABILITIES, validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer } from "../scripts/npc-grab-save.mjs";
import { REFLECTION_ABILITY, reflectionProblems, reflectionMatches, reflectionTargets, describeReflectionOffer, copyableEffects, copySource, applyMortalReflection, COPY_FLAG } from "../scripts/mortal-reflection.mjs";
import { originTraitsOf, reflectionCopyableCount, mortalReflectionDeps } from "../scripts/mortal-reflection-live.mjs";
import { applyGrabSave } from "../scripts/npc-grab-save-apply.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { realMortalReflection, liveFormMortalReflection, MORTAL_HASH, MORTAL_EFFECT_UUID } from "./helpers/mortal-pack.mjs";

// #2372: the Mortal Reflection entry, matcher, offer rule, copy selection and resolution (pure, deps-injected) against the REAL pf2e 8.7.2
// item and the real schema. The wiring through the real executor is tests/mortal-reflection-wiring.test.mjs.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const entry = entries.find((e) => e.ability === REFLECTION_ABILITY);
const real = realMortalReflection();
const MOD = "pf2e-dungeon-crawl";

describe("the entry", () => {
  it("is the one reviewed Mortal Reflection, valid against the schema and the runtime validator, pinned to the real text", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries.filter((e) => e.ability === REFLECTION_ABILITY)).toHaveLength(1);
    expect(entry).toMatchObject({ name: "Mortal Reflection", descriptionHash: MORTAL_HASH, requires: "heldGrabbedOrRestrained", effectUuid: MORTAL_EFFECT_UUID, copy: { traits: ["mental", "emotion"], maxRank: 4, durationSeconds: 60 } });
    for (const k of ["save", "dc", "damage"]) expect(entry).not.toHaveProperty(k);
    expect(entry.fixture).toEqual({ name: entry.name, descriptionHash: entry.descriptionHash });
    expect(real.hash).toBe(MORTAL_HASH);
    expect(ABILITIES).toContain(REFLECTION_ABILITY);
  });
  it("the schema rejects a Mortal Reflection with a save, a damage or a bad copy block", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const bad = (patch) => validate({ ...raw, entries: [{ ...structuredClone(entry), ...patch }] });
    expect(bad({})).toBe(true);
    expect(bad({ save: "fortitude", dc: 20 })).toBe(false);
    expect(bad({ damage: { formula: "1d6", type: "fire" } })).toBe(false);
    expect(bad({ copy: undefined })).toBe(false);
    expect(bad({ copy: { traits: ["mental"], maxRank: 4, durationSeconds: 61 } })).toBe(false);
    expect(bad({ effectUuid: undefined })).toBe(false);
  });
  it("the real item matches exactly this entry through grabSaveEntryFor; so does the LIVE-processed form (guard)", () => {
    expect(grabSaveEntryFor(real.item, entries)).toBe(entry);
    const live = liveFormMortalReflection();
    expect(real.item.system.description.value).not.toBe(live.system.description.value);
    expect(grabSaveEntryFor(live, entries)).toBe(entry);
  });
  it("reflectionProblems rejects each wrong field", () => {
    const bad = (patch) => reflectionProblems({ ...structuredClone(entry), ...patch });
    expect(reflectionProblems(entry)).toEqual([]);
    expect(bad({ requires: "heldGrabbed" })).not.toEqual([]);
    expect(bad({ save: "fortitude" })).not.toEqual([]);
    expect(bad({ effectUuid: "nope" })).not.toEqual([]);
    expect(bad({ copy: undefined })).not.toEqual([]);
    expect(bad({ copy: { ...entry.copy, traits: [] } })).not.toEqual([]);
    expect(bad({ copy: { ...entry.copy, traits: ["fire"] } })).not.toEqual([]);
    expect(bad({ copy: { ...entry.copy, maxRank: 0 } })).not.toEqual([]);
    expect(bad({ copy: { ...entry.copy, durationSeconds: 6 } })).not.toEqual([]);
    expect(bad({ copy: { ...entry.copy, extra: 1 } })).not.toEqual([]);
    expect(bad({ descriptionHash: "zz" })).not.toEqual([]);
    expect(bad({ reviewer: "" })).not.toEqual([]);
    expect(bad({ key: "bad" })).not.toEqual([]);
    expect(bad({ name: "" })).not.toEqual([]);
    expect(bad({ fixture: { name: "x", descriptionHash: entry.descriptionHash } })).not.toEqual([]);
    expect(reflectionProblems(null)).not.toEqual([]);
  });
  it("the validator drops a failing Mortal Reflection entry (the rest of the table still loads)", () => {
    const out = validateGrabSaveTable({ entries: [{ ...structuredClone(entry), copy: undefined }, structuredClone(raw.entries[0])] });
    expect(out.entries).toHaveLength(1);
    expect(out.problems.length).toBeGreaterThan(0);
  });
});

describe("the matcher", () => {
  const withHtml = (f) => ({ ...real.item, system: { ...real.item.system, description: { value: f(real.item.system.description.value) } } });
  const entryFor = (item) => ({ ...entry, descriptionHash: descriptionHash(item.system.description.value) });
  it("matches the real item", () => expect(reflectionMatches(real.item, entry)).toBe(true));
  it("a changed text drops it (the hash), a different name drops it", () => {
    const item = withHtml((h) => h.replace("1 minute", "2 minutes"));
    expect(reflectionMatches(item, entry)).toBe(false);
    expect(grabSaveEntryFor(item, entries)).toBeNull();
    expect(reflectionMatches({ ...real.item, name: "Mortal Reflections" }, entry)).toBe(false);
    expect(reflectionMatches(null, entry)).toBe(false);
  });
  it("a check or a damage enricher in the text drops it even when the hash is re-pinned (this ability has neither)", () => {
    for (const add of ["<p>@Check[fortitude|dc:20]</p>", "<p>@Damage[1d6[fire]]</p>"]) {
      const item = withHtml((h) => `${h}${add}`);
      expect(reflectionMatches(item, entryFor(item))).toBe(false);
    }
  });
});

describe("copyableEffects", () => {
  const fx = (name, { traits, value, flags } = {}) => ({ name, id: `id-${name}`, traits, system: { traits: { value: value ?? [] } }, flags: flags ?? {} });
  const rec = (effect, rank, dc = 20) => ({ effect, rank, dc });
  const actorOf = (effects) => ({ itemTypes: { effect: effects } });
  const opts = (records, originMap = {}) => ({ maxRank: 4, traits: ["mental", "emotion"], originTraits: (e) => originMap[e.name] ?? null, recorded: () => records });
  it("rank 3 and 4 are copyable (4 first), rank 5 is not (tooHigh)", () => {
    const [a, b, c] = [fx("A", { traits: new Set(["mental"]) }), fx("B", { traits: new Set(["emotion"]) }), fx("C", { traits: new Set(["mental"]) })];
    const out = copyableEffects(actorOf([a, b, c]), opts([rec(a, 3), rec(b, 4), rec(c, 5)]));
    expect(out.copyable.map((x) => x.effect.name)).toEqual(["B", "A"]);
    expect(out.tooHigh.map((x) => x.effect.name)).toEqual(["C"]);
    expect(out.unrecorded).toEqual([]);
  });
  it("a mental effect with no recorded rank is listed unrecorded, never copyable", () => {
    const a = fx("A", { traits: new Set(["mental"]) });
    expect(copyableEffects(actorOf([a]), opts([]))).toMatchObject({ copyable: [], unrecorded: [a] });
  });
  it("the traits come from the effect (a Set live, or system.traits.value on a plain object), else from its origin item", () => {
    const live = fx("Live", { traits: new Set(["mental"]) });
    const plain = fx("Plain", { value: ["emotion"] });
    const viaOrigin = fx("Origin", { traits: new Set() });
    const none = fx("None", { traits: new Set() });
    const out = copyableEffects(actorOf([live, plain, viaOrigin, none]), opts([rec(live, 1), rec(plain, 1), rec(viaOrigin, 1), rec(none, 1)], { Origin: new Set(["mental"]), None: new Set(["fire"]) }));
    expect(out.copyable.map((x) => x.effect.name)).toEqual(["Live", "Origin", "Plain"]);
  });
  it("an origin lookup that throws, or returns an Array, is read safely; an unresolved origin is not mental", () => {
    const a = fx("A", { traits: new Set() });
    const b = fx("B", { traits: new Set() });
    const out = copyableEffects(actorOf([a, b]), { ...opts([rec(a, 1), rec(b, 1)]), originTraits: (e) => { if (e === a) throw new Error("x"); return ["mental"]; } });
    expect(out.copyable.map((x) => x.effect.name)).toEqual(["B"]);
  });
  it("an effect flagged as a copy is skipped; a throwing recorded reader fails closed", () => {
    const a = fx("A", { traits: new Set(["mental"]), flags: { [MOD]: { [COPY_FLAG]: { sourceEffectId: "x" } } } });
    expect(copyableEffects(actorOf([a]), opts([rec(a, 1)])).copyable).toEqual([]);
    const b = fx("B", { traits: new Set(["mental"]) });
    expect(copyableEffects(actorOf([b]), { ...opts([]), recorded: () => { throw new Error("x"); } })).toMatchObject({ copyable: [], unrecorded: [b] });
    expect(copyableEffects(null, opts([]))).toMatchObject({ copyable: [] });
    expect(copyableEffects(actorOf([b]), { traits: ["mental"] }).copyable).toEqual([]);
  });
  it("ties on rank are the first by name", () => {
    const [z, a] = [fx("Zeal", { traits: new Set(["mental"]) }), fx("Awe", { traits: new Set(["mental"]) })];
    expect(copyableEffects(actorOf([z, a]), opts([rec(z, 2), rec(a, 2)])).copyable.map((x) => x.effect.name)).toEqual(["Awe", "Zeal"]);
  });
  it("the real recordedEffectsOn is the default reader (flag record, live Set traits)", () => {
    const e = { ...fx("Charm", { traits: new Set(["mental"]) }), flags: { [MOD]: { saveOutcome: { counteractDC: 22, counteractRank: 2 } } } };
    expect(copyableEffects(actorOf([e]), { maxRank: 4 }).copyable).toMatchObject([{ rank: 2, dc: 22 }]);
  });
});

describe("originTraitsOf and reflectionCopyableCount (live reads)", () => {
  it("reads the Set of the item at system.context.origin.item through fromUuidSync; null when absent or unresolved", () => {
    globalThis.fromUuidSync = vi.fn((u) => (u === "Item.s" ? { traits: new Set(["mental"]) } : u === "Item.arr" ? { traits: ["emotion"] } : null));
    expect(originTraitsOf({ system: { context: { origin: { item: "Item.s" } } } })).toEqual(new Set(["mental"]));
    expect(originTraitsOf({ system: { context: { origin: { item: "Item.arr" } } } })).toEqual(new Set(["emotion"]));
    expect(originTraitsOf({ system: { context: { origin: { item: "Item.gone" } } } })).toBeNull();
    expect(originTraitsOf({ system: { context: { origin: {} } } })).toBeNull();
    expect(originTraitsOf({})).toBeNull();
    globalThis.fromUuidSync = () => { throw new Error("x"); };
    expect(originTraitsOf({ system: { context: { origin: { item: "Item.s" } } } })).toBeNull();
    expect(reflectionCopyableCount(null, entry)).toBe(0);
    delete globalThis.fromUuidSync;
  });
});

describe("the offer rule (reflectionTargets)", () => {
  const user = { id: "u" };
  const mk = (id, o = {}) => ({ id, isDefeated: false, actor: { id, slugs: o.slugs ?? ["grabbed"], n: o.n ?? 0 } });
  const deps = (over = {}) => ({ heldIds: () => ["a", "b", "c", "d"], hasCondition: (actor, slug) => actor.slugs.includes(slug), inReach: () => true, copyableCount: (actor) => actor.n, ...over });
  const ids = (pool, d = deps()) => reflectionTargets({ combatant: user, entry, pool, deps: d }).map((t) => t.id);
  it("offers a held Grabbed or Restrained creature, the one with a copyable effect first (stable otherwise)", () => {
    expect(ids([mk("a"), mk("b", { slugs: ["restrained"], n: 1 }), mk("c", { slugs: [] }), mk("d", { n: 2 }), mk("e")])).toEqual(["b", "d", "a"]);
  });
  it("excludes the user, the defeated and the out of reach", () => {
    expect(ids([mk("u"), { ...mk("a"), isDefeated: true }])).toEqual([]);
    expect(ids([mk("a")], deps({ inReach: () => false }))).toEqual([]);
  });
  it("fails closed on a missing or throwing reader; an unreadable copy count only loses the ordering", () => {
    expect(ids([mk("a")], deps({ heldIds: undefined }))).toEqual([]);
    expect(ids([mk("a")], deps({ heldIds: () => { throw new Error("x"); } }))).toEqual([]);
    expect(ids([mk("a")], deps({ hasCondition: undefined }))).toEqual([]);
    expect(ids([mk("a")], deps({ inReach: undefined }))).toEqual([]);
    expect(ids([mk("a"), mk("b", { n: 1 })], deps({ copyableCount: () => { throw new Error("x"); } }))).toEqual(["a", "b"]);
    expect(ids([mk("a"), mk("b", { n: 1 })], deps({ copyableCount: undefined }))).toEqual(["a", "b"]);
  });
  it("is reached through grabSaveTargets and describeGrabSaveOffer (the delegations)", () => {
    expect(grabSaveTargets({ combatant: user, entry, pool: [mk("a")], deps: deps() }).map((t) => t.id)).toEqual(["a"]);
    expect(describeGrabSaveOffer(entry, "Mara")).toBe(describeReflectionOffer(entry, "Mara"));
    expect(describeReflectionOffer(entry, "Mara")).toMatch(/Mara.*\+5-foot.*Speed.*1 minute.*rank 4/s);
  });
});

describe("copySource", () => {
  it("a 1-minute turn-start clone, the automaton as holder, the original's origin and record kept, the _id cleared, flagged with its source", () => {
    const effect = { id: "e1", name: "Effect: Charm", toObject: () => ({ _id: "e1", name: "Effect: Charm", type: "effect", system: { duration: { value: 1, unit: "hours" }, context: { origin: { actor: "Actor.c" }, target: { actor: "Actor.v" } } }, flags: { [MOD]: { saveOutcome: { counteractDC: 20, counteractRank: 2 } } } }) };
    const src = copySource({ effect, combatant: { initiative: 12, actor: { uuid: "Actor.a" }, token: { uuid: "T.a" } }, target: { actor: { uuid: "Actor.v" } }, entry, worldTime: 500 });
    expect(src._id).toBeNull();
    expect(src.system.duration).toEqual({ value: 1, unit: "minutes", expiry: "turn-start", sustained: false });
    expect(src.system.context).toEqual({ origin: { actor: "Actor.c" }, target: { actor: "Actor.a", token: "T.a" } });
    expect(src.system.start).toEqual({ value: 500, initiative: 12 });
    expect(src.flags[MOD]).toEqual({ saveOutcome: { counteractDC: 20, counteractRank: 2 }, [COPY_FLAG]: { sourceEffectId: "e1", sourceActorUuid: "Actor.v", name: "Effect: Charm" } });
    expect(effect.toObject().system.duration.unit).toBe("hours"); // the original is not touched
  });
  it("a plain (non-document) effect object is cloned the same way, and a missing initiative is null", () => {
    const src = copySource({ effect: { id: "e", name: "N", system: { traits: { value: ["mental"] } }, flags: {} }, combatant: { actor: { uuid: "Actor.a" } }, target: {}, entry });
    expect(src.system.start).toEqual({ value: 0, initiative: null });
    expect(src.flags[MOD][COPY_FLAG].sourceActorUuid).toBeNull();
  });
});

describe("applyMortalReflection", () => {
  const eff = { id: "e1", name: "Effect: Charm", traits: new Set(["mental"]), flags: { [MOD]: { saveOutcome: { counteractDC: 20, counteractRank: 2 } } }, toObject: () => ({ name: "Effect: Charm", system: {}, flags: {} }) };
  const target = { id: "v", name: "Mara", actor: { id: "va", uuid: "Actor.va", itemTypes: { effect: [eff] } } };
  const ctx = { combatant: { id: "c", name: "Automaton", actor: { id: "oa", uuid: "Actor.oa" } }, item: { name: "Mortal Reflection" }, entry, target };
  const mkDeps = (over = {}) => ({ createSpeedEffect: vi.fn(async () => true), createCopy: vi.fn(async () => true), existingCopy: vi.fn(() => null), originTraits: () => null, worldTime: () => 9, ...over });
  it("gives the Speed bonus and copies the effect; the card says both", async () => {
    const d = mkDeps();
    const r = await applyMortalReflection(ctx, d);
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "v", name: "Mara" } });
    expect(r.text).toMatch(/\+5-foot.*Speed.*1 minute.*copies Effect: Charm \(counteract rank 2\)/s);
    expect(r.gmNote).toBeUndefined();
    expect(d.createSpeedEffect).toHaveBeenCalledWith(entry);
    expect(d.createCopy.mock.calls[0][0].flags[MOD][COPY_FLAG]).toMatchObject({ sourceEffectId: "e1" });
    expect(d.createCopy.mock.calls[0][1]).toBeNull();
  });
  it("an earlier copy of the same source is handed to createCopy to replace", async () => {
    const earlier = { id: "old" };
    const d = mkDeps({ existingCopy: vi.fn(() => earlier) });
    await applyMortalReflection(ctx, d);
    expect(d.createCopy.mock.calls[0][1]).toBe(earlier);
  });
  it("nothing copyable: the Speed bonus and the reason on the card", async () => {
    const d = mkDeps();
    const r = await applyMortalReflection({ ...ctx, target: { ...target, actor: { itemTypes: { effect: [] } } } }, d);
    expect(d.createCopy).not.toHaveBeenCalled();
    expect(r.text).toMatch(/Speed/);
    expect(r.text).toMatch(/nothing to copy/);
  });
  it("an unrecorded mental effect is named on the card and in a GM note, and not copied", async () => {
    const u = { id: "u", name: "Unknown Dread", traits: new Set(["mental"]), flags: {} };
    const d = mkDeps();
    const r = await applyMortalReflection({ ...ctx, target: { ...target, actor: { itemTypes: { effect: [u] } } } }, d);
    expect(d.createCopy).not.toHaveBeenCalled();
    expect(r.text).toMatch(/Unknown Dread/);
    expect(r.gmNote).toMatch(/Unknown Dread/);
  });
  it("a failing or throwing Speed step is a GM note and the copy stands; a failing copy is a GM note and the Speed stands", async () => {
    for (const bad of [async () => false, async () => { throw new Error("boom"); }]) {
      const d = mkDeps({ createSpeedEffect: vi.fn(bad) });
      const r = await applyMortalReflection(ctx, d);
      expect(r.gmNote).toMatch(/Speed/);
      expect(d.createCopy).toHaveBeenCalled();
      expect(r.text).toMatch(/copies/);
    }
    for (const bad of [async () => false, async () => { throw new Error("boom"); }]) {
      const r = await applyMortalReflection(ctx, mkDeps({ createCopy: vi.fn(bad) }));
      expect(r.gmNote).toMatch(/copy of Effect: Charm|copy Effect: Charm/);
      expect(r.text).toMatch(/Speed/);
    }
  });
  it("never throws: a broken target is { performed: false }", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await applyMortalReflection({ ...ctx, entry: null }, mkDeps())).toEqual({ performed: false });
    spy.mockRestore();
  });
  it("is reached through applyGrabSave (the delegation)", async () => {
    const r = await applyGrabSave(ctx, mkDeps());
    expect(r.text).toMatch(/copies Effect: Charm/);
  });
});

describe("mortalReflectionDeps.existingCopy (written after the code: the per-hunk pass found the source-actor match unguarded)", () => {
  const mk = (copies) => ({ itemTypes: { effect: copies } });
  const copyOf = (id, sourceEffectId, sourceActorUuid) => ({ id, flags: { [MOD]: { [COPY_FLAG]: { sourceEffectId, sourceActorUuid } } } });
  it("finds the earlier copy of the SAME source effect on the SAME source creature only (an equal effect id on another creature is not it)", () => {
    const deps = mortalReflectionDeps({ combatant: { actor: mk([copyOf("c1", "e1", "Actor.x"), copyOf("c2", "e1", "Actor.y"), { id: "plain", flags: {} }]) }, item: {}, effectSource: () => ({}) });
    const effect = { id: "e1", parent: { uuid: "Actor.y" } };
    expect(deps.existingCopy(mk([copyOf("c1", "e1", "Actor.x"), copyOf("c2", "e1", "Actor.y")]), effect)?.id).toBe("c2");
    expect(deps.existingCopy(mk([copyOf("c1", "e1", "Actor.x")]), effect)).toBeNull();
    expect(deps.existingCopy(mk([copyOf("c3", "e2", "Actor.y")]), effect)).toBeNull();
  });
});
