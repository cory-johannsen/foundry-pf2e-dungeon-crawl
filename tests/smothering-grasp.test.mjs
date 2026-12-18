import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import Ajv from "ajv";
import { ABILITIES, validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer } from "../scripts/npc-grab-save.mjs";
import { graspProblems, graspMatches, graspTargets, describeGraspOffer, applySmotheringGrasp, smotheringBlindSource, GRASP_ABILITY } from "../scripts/smothering-grasp.mjs";
import { applyGrabSave } from "../scripts/npc-grab-save-apply.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { conditionItemUuid } from "../scripts/condition-uuid.mjs";
import { realSmotheringGrasp, liveFormSmotheringGrasp, SMOTHERING_HASH } from "./helpers/smothering-pack.mjs";

// #2371: the Smothering Grasp entry, its matcher and offer rule, and its resolution (pure, deps-injected), against the REAL pf2e 8.7.2 item
// and the real schema. The wiring through the real executor is tests/smothering-grasp-wiring.test.mjs.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const entry = entries.find((e) => e.ability === GRASP_ABILITY && e.descriptionHash === SMOTHERING_HASH); // #2382: the Omox's Smother is a second smotheringGrasp row
const omoxEntry = entries.find((e) => e.ability === GRASP_ABILITY && e.name === "Smother");
const real = realSmotheringGrasp();

describe("the entry", () => {
  it("is the one reviewed Smothering Grasp, valid against the schema and the runtime validator, pinned to the real text", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries.filter((e) => e.ability === GRASP_ABILITY)).toHaveLength(2); // the Slime Pool's Smothering Grasp and the Omox's Smother (#2382)
    expect(entry).toMatchObject({ name: "Smothering Grasp", descriptionHash: SMOTHERING_HASH, requires: "heldGrabbedOrRestrained", save: "fortitude", dc: 38, blinded: { whileGrabbed: true }, holdBreath: { whileGrabbed: true } });
    expect(entry).not.toHaveProperty("damage");
    expect(entry.fixture).toEqual({ name: entry.name, descriptionHash: entry.descriptionHash });
    expect(entry.limitations.join(" ")).toMatch(/omoxes/);
    expect(real.hash).toBe(SMOTHERING_HASH);
  });
  it("the ability is in the table's ABILITIES list (written after the code: the per-hunk pass found it unguarded)", () => {
    expect(ABILITIES).toContain(GRASP_ABILITY);
  });
  it("the real item matches exactly this entry through grabSaveEntryFor", () => {
    expect(grabSaveEntryFor(real.item, entries)).toBe(entry);
  });
  it("the LIVE-processed form of the item (ids and labels in the UUIDs) matches the same entry (guard: the hash normalises both)", () => {
    const live = liveFormSmotheringGrasp();
    expect(live.system.description.value).toMatch(/Item\.kWc1fhmv9LBiTuei\]\{Grabbed\}/);
    expect(real.item.system.description.value).not.toMatch(/\{Grabbed\}/);
    expect(grabSaveEntryFor(live, entries)).toBe(entry);
    expect(graspMatches(live, entry)).toBe(true);
  });
  it("graspProblems rejects each wrong field", () => {
    const bad = (patch) => graspProblems({ ...structuredClone(entry), ...patch });
    expect(graspProblems(entry)).toEqual([]);
    expect(bad({ requires: "heldGrabbed" })).not.toEqual([]);
    expect(bad({ save: undefined })).not.toEqual([]);
    expect(bad({ dc: 0 })).not.toEqual([]);
    expect(bad({ damage: { formula: "1d6", type: "fire" } })).not.toEqual([]);
    expect(bad({ blinded: { whileGrabbed: false } })).not.toEqual([]);
    expect(bad({ blinded: undefined })).not.toEqual([]);
    expect(bad({ holdBreath: { whileGrabbed: false } })).not.toEqual([]);
    expect(bad({ holdBreath: undefined })).not.toEqual([]);
    expect(bad({ extra: 1 })).not.toEqual([]);
    expect(bad({ descriptionHash: "zz" })).not.toEqual([]);
    expect(bad({ reviewer: "" })).not.toEqual([]);
    expect(bad({ fixture: { name: "x", descriptionHash: entry.descriptionHash } })).not.toEqual([]);
    expect(bad({ key: "bad" })).not.toEqual([]);
    expect(graspProblems(null)).not.toEqual([]);
  });
  it("the validator drops a Smothering entry that fails (the rest of the table still loads)", () => {
    const out = validateGrabSaveTable({ entries: [{ ...structuredClone(entry), dc: 0 }, structuredClone(raw.entries[0])] });
    expect(out.entries).toHaveLength(1);
    expect(out.problems.length).toBeGreaterThan(0);
  });
});

describe("the matcher", () => {
  const withHtml = (f) => ({ ...real.item, system: { ...real.item.system, description: { value: f(real.item.system.description.value) } } });
  const entryFor = (item) => ({ ...entry, descriptionHash: descriptionHash(item.system.description.value) }); // pass the hash gate so the other checks are what is tested
  it("matches the real item", () => expect(graspMatches(real.item, entry)).toBe(true));
  it("a changed text drops it (the hash)", () => {
    const item = withHtml((h) => h.replace("completely covering", "partly covering"));
    expect(graspMatches(item, entry)).toBe(false);
    expect(grabSaveEntryFor(item, entries)).toBeNull();
  });
  it("a different name drops it", () => expect(graspMatches({ ...real.item, name: "Smothering Embrace" }, entry)).toBe(false));
  it("a different DC in the text drops it even when the hash is re-pinned", () => {
    const item = withHtml((h) => h.replace("dc:38", "dc:40"));
    expect(graspMatches(item, entryFor(item))).toBe(false);
  });
  it("a basic save drops it even when the hash is re-pinned (the DC is not basic)", () => {
    const item = withHtml((h) => h.replace("dc:38]", "dc:38|basic]"));
    expect(graspMatches(item, entryFor(item))).toBe(false);
  });
  it("a damage enricher drops it (this ability deals none)", () => {
    const item = withHtml((h) => `${h}<p>@Damage[1d6[fire]]</p>`);
    expect(graspMatches(item, entryFor(item))).toBe(false);
  });
  it("a missing check, a non-Fortitude check and a null item drop it", () => {
    const none = withHtml((h) => h.replace(/@Check\[[^\]]*\]/, "a save"));
    expect(graspMatches(none, entryFor(none))).toBe(false);
    const will = withHtml((h) => h.replace("fortitude|", "will|"));
    expect(graspMatches(will, entryFor(will))).toBe(false);
    expect(graspMatches(null, entry)).toBe(false);
    expect(graspMatches(real.item, null)).toBe(false);
  });
});

describe("the offer rule (graspTargets)", () => {
  const user = { id: "u" };
  const mk = (id, o = {}) => ({ id, isDefeated: false, actor: { id, slugs: o.slugs ?? ["grabbed"], blind: o.blind ?? false } });
  const deps = (over = {}) => ({
    heldIds: () => ["a", "b", "c", "d"],
    hasCondition: (actor, slug) => actor.slugs.includes(slug),
    inReach: () => true,
    hasBlindEffect: (actor) => actor.blind,
    ...over,
  });
  const ids = (pool, d = deps()) => graspTargets({ combatant: user, entry, pool, deps: d }).map((t) => t.id);
  it("offers a held Grabbed or Restrained creature that is not already Blinded by this ability", () => {
    expect(ids([mk("a"), mk("b", { slugs: ["restrained"] }), mk("c", { blind: true }), mk("d", { slugs: [] }), mk("e")])).toEqual(["a", "b"]);
  });
  it("excludes the user, the defeated and the out of reach", () => {
    expect(ids([{ ...mk("u"), id: "u" }, { ...mk("a"), isDefeated: true }])).toEqual([]);
    expect(ids([mk("a")], deps({ inReach: () => false }))).toEqual([]);
  });
  it("fails closed on a missing or throwing reader", () => {
    expect(ids([mk("a")], deps({ hasBlindEffect: undefined }))).toEqual([]);
    expect(ids([mk("a")], deps({ hasBlindEffect: () => { throw new Error("x"); } }))).toEqual([]);
    expect(ids([mk("a")], deps({ heldIds: undefined }))).toEqual([]);
    expect(ids([mk("a")], deps({ heldIds: () => { throw new Error("x"); } }))).toEqual([]);
    expect(ids([mk("a")], deps({ hasCondition: undefined }))).toEqual([]);
    expect(ids([mk("a")], deps({ inReach: undefined }))).toEqual([]);
  });
  it("is reached through grabSaveTargets and describeGrabSaveOffer (the delegations)", () => {
    expect(grabSaveTargets({ combatant: user, entry, pool: [mk("a")], deps: deps() }).map((t) => t.id)).toEqual(["a"]);
    expect(describeGrabSaveOffer(entry, "Mara")).toBe(describeGraspOffer(entry, "Mara"));
    expect(describeGraspOffer(entry, "Mara")).toMatch(/Mara.*Fortitude DC 38 \(not basic\).*Blinded.*hold its breath.*suffocat.*end when/s);
  });
});

describe("the Blinded effect source", () => {
  const src = smotheringBlindSource({ sourceActor: { id: "omox1" }, itemName: "Smothering Grasp" });
  it("grants the real Blinded condition in memory, has no duration, and carries the whileGrabbed flag", () => {
    expect(src).toMatchObject({ type: "effect", name: "Effect: Smothering Grasp (Blinded)" });
    expect(src.system.rules).toEqual([{ key: "GrantItem", uuid: conditionItemUuid("blinded"), inMemoryOnly: true }]);
    expect(src.system.duration).toMatchObject({ value: -1, unit: "unlimited" });
    expect(src.flags["pf2e-dungeon-crawl"]).toEqual({ agentSelfEffect: true, saveOutcome: { kind: "smotheringBlind", whileGrabbed: true, sourceActorId: "omox1" } });
  });
});

describe("applySmotheringGrasp", () => {
  const target = { id: "v", name: "Mara", actor: { id: "va" } };
  const ctx = { combatant: { id: "c", actor: { id: "oa" } }, item: { name: "Smothering Grasp" }, entry, target };
  const mkDeps = (outcome = "failure", over = {}) => ({
    rollSave: vi.fn(async () => (outcome ? { outcome } : null)),
    createBlinded: vi.fn(async () => true),
    createAir: vi.fn(async () => ({ created: true, rounds: 8 })),
    breathes: vi.fn(() => true),
    hasBlindEffect: vi.fn(() => false),
    ...over,
  });
  it("rolls Fortitude DC 38", async () => {
    const d = mkDeps();
    await applySmotheringGrasp(ctx, d);
    expect(d.rollSave).toHaveBeenCalledWith(38);
  });
  it("no result from the save spends nothing", async () => {
    const d = mkDeps(null);
    expect(await applySmotheringGrasp(ctx, d)).toEqual({ performed: false });
    expect(d.createBlinded).not.toHaveBeenCalled();
  });
  it.each(["success", "criticalSuccess"])("%s: nothing is applied, tone failure for the user", async (o) => {
    const d = mkDeps(o);
    const r = await applySmotheringGrasp(ctx, d);
    expect(r).toMatchObject({ performed: true, tone: "failure", target: { id: "v", name: "Mara" } });
    expect(d.createBlinded).not.toHaveBeenCalled();
    expect(d.createAir).not.toHaveBeenCalled();
  });
  it.each(["failure", "criticalFailure"])("%s: Blinded with this ability's source and air", async (o) => {
    const d = mkDeps(o);
    const r = await applySmotheringGrasp(ctx, d);
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(d.createBlinded).toHaveBeenCalledTimes(1);
    expect(d.createBlinded.mock.calls[0][0]).toBe(target);
    expect(d.createBlinded.mock.calls[0][1].flags["pf2e-dungeon-crawl"].saveOutcome).toMatchObject({ kind: "smotheringBlind", whileGrabbed: true, sourceActorId: "oa" });
    expect(d.createAir).toHaveBeenCalledTimes(1);
    expect(r.text).toMatch(/Blinded/);
    expect(r.text).toMatch(/8 rounds/);
    expect(r.text).toMatch(/hold ends/);
  });
  it("does not breathe: Blinded only, no air call", async () => {
    const d = mkDeps("failure", { breathes: () => false });
    const r = await applySmotheringGrasp(ctx, d);
    expect(d.createBlinded).toHaveBeenCalled();
    expect(d.createAir).not.toHaveBeenCalled();
    expect(r.text).toMatch(/does not breathe/);
  });
  it("already tracking air: the reason is on the card and the counter is the caller's", async () => {
    const d = mkDeps("failure", { createAir: async () => ({ created: false, reason: "already holding its breath" }) });
    const r = await applySmotheringGrasp(ctx, d);
    expect(r.text).toMatch(/already holding its breath/);
    expect(d.createBlinded).toHaveBeenCalled();
  });
  it("a failing air step is a GM note and the Blinded stands; a failing Blinded step is a note and the air stands", async () => {
    const a = await applySmotheringGrasp(ctx, mkDeps("failure", { createAir: async () => { throw new Error("pack"); } }));
    expect(a.gmNote).toMatch(/Remaining Air.*pack/);
    expect(a.text).toMatch(/Blinded/);
    const d = mkDeps("failure", { createBlinded: async () => { throw new Error("refused"); } });
    const b = await applySmotheringGrasp(ctx, d);
    expect(b.gmNote).toMatch(/Blinded.*refused/);
    expect(d.createAir).toHaveBeenCalled();
    expect(b.text).not.toMatch(/becomes Blinded/);
  });
  it("a Blinded step that reports false is a note too", async () => {
    const b = await applySmotheringGrasp(ctx, mkDeps("failure", { createBlinded: async () => false }));
    expect(b.gmNote).toMatch(/Blinded/);
  });
  it("is reached through applyGrabSave; a creature already Blinded by it is refused without rolling", async () => {
    const d = mkDeps();
    expect(await applyGrabSave(ctx, d)).toMatchObject({ performed: true });
    expect(d.createBlinded).toHaveBeenCalled();
    const e = mkDeps("failure", { hasBlindEffect: () => true });
    expect(await applyGrabSave(ctx, e)).toEqual({ performed: false });
    expect(e.rollSave).not.toHaveBeenCalled();
  });
  it("never throws on a throwing save", async () => {
    const r = await applySmotheringGrasp(ctx, mkDeps("failure", { rollSave: async () => { throw new Error("dice"); } }));
    expect(r.performed).toBe(false);
  });
});

// #2382: the Omox's Smother, a second smotheringGrasp row (pf2e 8.7.2, pathfinder-monster-core: Fortitude DC 32, singular "the omox").
describe("the Omox's Smother row (#2382)", () => {
  const omox = () => JSON.parse(readFileSync(`${requirePf2eDataDir().packsDir}/pathfinder-monster-core/omox.json`, "utf8")).items.find((i) => i.name === "Smother" && i.type === "action");
  it("is valid against the schema and the runtime validator, pinned to the real Omox text", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(graspProblems(omoxEntry)).toEqual([]);
    expect(omoxEntry).toMatchObject({ key: "grab-save|smother-omox-0c03", name: "Smother", descriptionHash: "0c03ca5c770500", requires: "heldGrabbedOrRestrained", save: "fortitude", dc: 32, blinded: { whileGrabbed: true }, holdBreath: { whileGrabbed: true } });
    expect(omoxEntry).not.toHaveProperty("damage");
    expect(omoxEntry.fixture).toEqual({ name: "Smother", descriptionHash: "0c03ca5c770500" });
    expect(descriptionHash(omox().system.description.value)).toBe(omoxEntry.descriptionHash);
  });
  it("the real Omox item matches exactly this row, in the pack shape and in the live shape (slug set, traits a Set), and the Slime Pool's text does not", () => {
    const item = omox();
    expect(grabSaveEntryFor(item, entries)).toBe(omoxEntry);
    const live = { ...structuredClone(item), slug: "smother", traits: new Set(item.system.traits.value) };
    expect(grabSaveEntryFor(live, entries)).toBe(omoxEntry);
    expect(grabSaveEntryFor(real.item, entries)).toBe(entry);
    expect(graspMatches(real.item, omoxEntry)).toBe(false);
    expect(graspMatches(item, entry)).toBe(false);
  });
  it("a changed text drops only the Omox row", () => {
    const changed = omox();
    changed.system.description.value += "<p>Extra.</p>";
    expect(grabSaveEntryFor(changed, entries)).toBeNull();
    expect(grabSaveEntryFor(real.item, entries)).toBe(entry);
  });
  it("offers the same way as the Slime Pool's: only a creature this omox holds and that is not already smothered, with the entry's own DC in the summary", () => {
    const user = { id: "omox" };
    const held = { id: "pc", actor: { id: "pc" }, token: {} };
    const deps = { heldIds: () => ["pc"], hasCondition: (_a, slug) => slug === "grabbed", inReach: () => true, hasBlindEffect: () => false };
    expect(graspTargets({ combatant: user, entry: omoxEntry, pool: [held], deps }).map((t) => t.id)).toEqual(["pc"]);
    expect(graspTargets({ combatant: user, entry: omoxEntry, pool: [held], deps: { ...deps, heldIds: () => [] } })).toEqual([]);
    expect(describeGraspOffer(omoxEntry, "Pc")).toMatch(/Fortitude DC 32 \(not basic\)/);
  });
});
