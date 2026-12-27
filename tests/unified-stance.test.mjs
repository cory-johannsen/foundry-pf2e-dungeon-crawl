// #4015: Unified Stance ("You and your united companion are within 15 feet of each other"; on entry the companion gains Quickened and, when Commanded, can use the
// extra action to Stride or Strike). Real pack feat (pf2e 8.7.2) and the shipped requirement table; made-up creature names. Live shapes the code reads (the verifier's
// #3985/#4077 reads and pf2e 8.7.2): the pair is the actor flag `unitedCompanion = { actorId, tokenId }` on BOTH actors; an UNLINKED token's synthetic actor has the SAME
// `actor.id` as its base actor (two unlinked duplicates share it), so the recorded `tokenId` is the key; a scene's `tokens` is a collection (iterable, `.get`, `.contents`);
// the animal companion is a minion NPC with no combatant (#4077); the stance's own effect is created by the system with the stance trait and `context.origin.item`.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { unitedCompanionOf } from "../scripts/united-companions.mjs";
import { evaluateStanceRequirement, validateStanceRequirementTable, STANCE_PREDICATE_FIELDS, stanceRequirementEntryFor } from "../scripts/stance-requirements.mjs";
import { handleStanceEffectCreated } from "../scripts/stance-guard.mjs";
import { onUnifiedStanceEntered, onUnifiedStanceEnded, unifiedStanceEffectSource, UNIFIED_STANCE_FLAG } from "../scripts/unified-stance.mjs";
import { seedRestrictedExtraActions, pf2eDistanceFeet } from "../scripts/combat-leaves.mjs";
import { permitsCandidate } from "../scripts/restricted-quickened-merge.mjs";

const MOD = "pf2e-dungeon-crawl";
const G = 100;
const { packsDir } = requirePf2eDataDir();
const root = new URL("..", import.meta.url).pathname;
const featJson = JSON.parse(readFileSync(join(packsDir, "feats/archetype/beast-lord/level-16/unified-stance.json"), "utf8"));
const { entries: table } = validateStanceRequirementTable(JSON.parse(readFileSync(join(root, "data/stance-requirements.json"), "utf8")));

const collection = (items) => Object.assign([...items], { contents: items, get: (id) => items.find((x) => x.id === id) });

function mkActor(id, { type = "npc", hp = 20, statuses = [], flag = null, unlinked = false } = {}) {
  const actor = {
    id, name: id, type, isToken: unlinked, flags: { [MOD]: flag ? { unitedCompanion: flag } : {} }, statuses: new Set(statuses),
    system: { attributes: { hp: { value: hp } }, traits: { value: type === "npc" ? ["animal", "minion"] : ["humanoid"] } }, items: [], itemTypes: { effect: [], feat: [], action: [] },
  };
  actor.getFlag = (m, k) => actor.flags[m]?.[k];
  actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s, i) => { const it = { ...structuredClone(s), id: `ce${actor.itemTypes.effect.length + i}`, parent: actor }; it.delete = vi.fn(async () => { actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => e !== it); }); actor.itemTypes.effect.push(it); return it; }));
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => !ids.includes(e.id)); });
  return actor;
}
function mkScene(id = "s1") {
  const scene = { id, grid: { size: G, distance: 5 }, tokens: collection([]) };
  return scene;
}
function mkToken(scene, id, gx, gy, actor, over = {}) {
  const t = { id, name: id, x: gx * G, y: gy * G, width: 1, height: 1, parent: scene, actor, actorLink: !actor.isToken, disposition: 1, ...over };
  scene.tokens.contents.push(t);
  scene.tokens.push?.call; // the collection is built from the same array via `contents`; keep both views in step
  scene.tokens.splice(0, scene.tokens.length, ...scene.tokens.contents);
  return t;
}
/** A Beast Lord and its united wolf, paired both ways; `gap` squares between their edges (adjacent = 1). */
function pair({ gap = 1, unlinkedWolf = false, wolfHp = 20, wolfStatuses = [], oneSided = false, wolfScene = null } = {}) {
  const scene = mkScene();
  const lord = mkActor("lord", { type: "character" });
  const wolf = mkActor("wolf", { unlinked: unlinkedWolf, hp: wolfHp, statuses: wolfStatuses });
  const lt = mkToken(scene, "lt", 2, 2, lord);
  const home = wolfScene ?? scene;
  const wt = mkToken(home, "wt", 2 + gap, 2, wolf);
  lord.flags[MOD].unitedCompanion = { actorId: "wolf", tokenId: "wt" };
  if (!oneSided) wolf.flags[MOD].unitedCompanion = { actorId: "lord", tokenId: "lt" };
  lord.getActiveTokens = () => [{ document: lt }];
  const scenes = collection([scene, ...(wolfScene ? [wolfScene] : [])]);
  return { scene, scenes, lord, wolf, lt, wt };
}

describe("unitedCompanionOf (#4015)", () => {
  it("finds the companion through its recorded token id and reports the edge-to-edge distance in feet", () => {
    const p = pair({ gap: 3 });
    const r = unitedCompanionOf(p.lord, p.scene, { ownToken: p.lt, scenes: p.scenes });
    expect(r).toMatchObject({ ok: true, feet: 15 });
    expect(r.token.id).toBe("wt");
  });
  it("matches pf2e's diagonal counting (the first diagonal 5 ft, the second 10 ft), the same measure #934 uses", () => {
    for (const [dx, dy] of [[3, 0], [2, 2], [3, 3], [1, 3]]) {
      const p = pair({ gap: 1 });
      p.wt.x = (2 + dx) * G; p.wt.y = (2 + dy) * G;
      const r = unitedCompanionOf(p.lord, p.scene, { ownToken: p.lt, scenes: p.scenes });
      expect(r.feet, `${dx},${dy}`).toBe(pf2eDistanceFeet(p.lt, p.wt, G, 5));
    }
  });
  it("an UNLINKED companion token (its synthetic actor shares the base actor's id) is found by token id", () => {
    const p = pair({ gap: 2, unlinkedWolf: true });
    const dup = mkActor("wolf", { unlinked: true });
    mkToken(p.scene, "wt2", 8, 8, dup); // a second unlinked wolf: same actor id, NOT the recorded token
    const r = unitedCompanionOf(p.lord, p.scene, { ownToken: p.lt, scenes: p.scenes });
    expect(r.ok).toBe(true);
    expect(r.token.id).toBe("wt");
  });
  it("no pair recorded: ok false, 'no united companion is recorded'", () => {
    const p = pair();
    delete p.lord.flags[MOD].unitedCompanion;
    expect(unitedCompanionOf(p.lord, p.scene, { ownToken: p.lt, scenes: p.scenes })).toEqual({ ok: false, why: "no united companion is recorded" });
  });
  it("a companion on another scene is ok false (found by token id on that scene)", () => {
    const other = mkScene("s2");
    const p = pair({ wolfScene: other });
    const r = unitedCompanionOf(p.lord, p.scene, { ownToken: p.lt, scenes: p.scenes });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/another scene/);
  });
  it("a dead or unconscious companion is ok false; so is one at 0 HP", () => {
    for (const over of [{ wolfStatuses: ["dead"] }, { wolfStatuses: ["unconscious"] }, { wolfHp: 0 }]) {
      const p = pair(over);
      const r = unitedCompanionOf(p.lord, p.scene, { ownToken: p.lt, scenes: p.scenes });
      expect(r.ok, JSON.stringify(over)).toBe(false);
      expect(r.why).toMatch(/dead|unconscious|0 HP/i);
    }
  });
  it("a one-sided flag is 'check it by hand' (ok null), not refused", () => {
    const p = pair({ oneSided: true });
    expect(unitedCompanionOf(p.lord, p.scene, { ownToken: p.lt, scenes: p.scenes }).ok).toBeNull();
  });
  it("two tokens of the same actor (the recorded token id is gone, the actor id matches two) is ok null", () => {
    const p = pair();
    p.lord.flags[MOD].unitedCompanion = { actorId: "wolf" }; // an older record: no token id
    mkToken(p.scene, "wt-b", 9, 9, mkActor("wolf", { unlinked: true, flag: { actorId: "lord", tokenId: "lt" } }));
    expect(unitedCompanionOf(p.lord, p.scene, { ownToken: p.lt, scenes: p.scenes }).ok).toBeNull();
  });
  it("a record without a token id finds the companion by actor id when exactly one token matches", () => {
    const p = pair({ gap: 2 });
    p.lord.flags[MOD].unitedCompanion = { actorId: "wolf" };
    const r = unitedCompanionOf(p.lord, p.scene, { ownToken: p.lt, scenes: p.scenes });
    expect(r.ok).toBe(true);
    expect(r.token.id).toBe("wt");
  });
});

describe("the unitedCompanionWithin predicate and the hash-pinned entry (#4015)", () => {
  const entry = stanceRequirementEntryFor({ slug: "unified-stance", system: featJson.system }, table);
  const actorOf = (p) => p.lord;
  it("the shipped table has a Unified Stance row pinned to the REAL feat's hash, and the predicate is in the closed vocabulary", () => {
    expect(entry?.key).toBe("unified-stance");
    expect(entry.requires).toEqual([{ predicate: "unitedCompanionWithin", feet: 15 }]);
    expect(STANCE_PREDICATE_FIELDS.unitedCompanionWithin).toEqual(["feet"]);
    expect(entry.reviewer).toContain("You and your united companion are within 15 feet of each other.");
  });
  it("a pair within 15 feet passes; at 20 feet it fails with the distance; the validator rejects a bad `feet`", () => {
    const near = pair({ gap: 3 });
    globalThis.game = { scenes: near.scenes };
    expect(evaluateStanceRequirement(entry, actorOf(near), near.lt).ok).toBe(true);
    const far = pair({ gap: 4 });
    globalThis.game = { scenes: far.scenes };
    const res = evaluateStanceRequirement(entry, actorOf(far), far.lt);
    expect(res.ok).toBe(false);
    expect(res.failed[0].fact).toMatch(/20 feet/);
    const bad = validateStanceRequirementTable({ version: 1, entries: [{ ...entry, requires: [{ predicate: "unitedCompanionWithin", feet: 0 }] }] });
    expect(bad.entries).toHaveLength(0);
    expect(bad.problems.join(" ")).toMatch(/feet/);
  });
  it("no pair, another scene, an unconscious companion: refused with the reason; a one-sided flag is ok null", () => {
    const none = pair(); delete none.lord.flags[MOD].unitedCompanion; globalThis.game = { scenes: none.scenes };
    expect(evaluateStanceRequirement(entry, none.lord, none.lt)).toMatchObject({ ok: false });
    const elsewhere = pair({ wolfScene: mkScene("s2") }); globalThis.game = { scenes: elsewhere.scenes };
    expect(evaluateStanceRequirement(entry, elsewhere.lord, elsewhere.lt).ok).toBe(false);
    const down = pair({ wolfStatuses: ["unconscious"] }); globalThis.game = { scenes: down.scenes };
    expect(evaluateStanceRequirement(entry, down.lord, down.lt).ok).toBe(false);
    const half = pair({ oneSided: true }); globalThis.game = { scenes: half.scenes };
    expect(evaluateStanceRequirement(entry, half.lord, half.lt).ok).toBeNull();
  });
});

// ---- the guard + the companion's effect ----

function stanceFeatItem() {
  return { id: "feat-us", type: "feat", name: featJson.name, slug: "unified-stance", system: { ...structuredClone(featJson.system), slug: "unified-stance" } };
}
function stanceEffect(actor) {
  const e = { id: "eff-us", type: "effect", name: "Stance: Unified Stance", slug: "stance-unified-stance", flags: {}, parent: actor, system: { traits: { rarity: "common", value: ["stance"] }, context: { origin: { item: "Actor.lord.Item.feat-us", actor: "Actor.lord" } } } };
  actor.itemTypes.effect.push(e);
  return e;
}
function setup(over) {
  const p = pair(over);
  const feat = stanceFeatItem();
  p.lord.itemTypes.feat.push(feat);
  p.lord.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { p.lord.itemTypes.effect = p.lord.itemTypes.effect.filter((e) => !ids.includes(e.id)); });
  globalThis.game = { scenes: p.scenes, user: { id: "u1" } };
  return { ...p, feat, effect: stanceEffect(p.lord), post: vi.fn() };
}
const originOf = (s) => (uuid) => (String(uuid).endsWith("feat-us") ? s.feat : null);
const guard = (s) => handleStanceEffectCreated(s.effect, "u1", { currentUserId: "u1", post: s.post, originOf: originOf(s), table });

describe("entering Unified Stance (#4015)", () => {
  it("within 15 feet: the guard lets it stand and the companion gets a restricted Quickened effect (Stride or Strike), tied to this stance", async () => {
    const s = setup({ gap: 3 });
    expect(await guard(s)).toBe("none");
    await onUnifiedStanceEntered(s.effect, { originOf: originOf(s), table, scenes: s.scenes });
    expect(s.wolf.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [made] = s.wolf.itemTypes.effect;
    expect(made.flags[MOD].restrictedQuickened).toEqual({ restrictTo: ["stride", "strike"], recurring: true });
    expect(made.flags[MOD][UNIFIED_STANCE_FLAG]).toMatchObject({ stanceItemId: "eff-us", lordActorId: "lord" });
    expect(made.system.rules.some((r) => r.key === "GrantItem")).toBe(true);
    expect(s.lord.itemTypes.effect.map((e) => e.id)).toEqual(["eff-us"]); // the lord keeps only the stance
  });
  it("at 20 feet the stance is refused and the companion gets nothing", async () => {
    const s = setup({ gap: 4 });
    expect(await guard(s)).toBe("refused");
    await onUnifiedStanceEntered(s.effect, { originOf: originOf(s), table, scenes: s.scenes });
    expect(s.wolf.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(s.post.mock.calls[0][0]).toMatch(/Unified Stance needs you .*united companion/);
  });
  it("an unlinked companion token's synthetic actor gets the effect", async () => {
    const s = setup({ gap: 2, unlinkedWolf: true });
    expect(await guard(s)).toBe("none");
    await onUnifiedStanceEntered(s.effect, { originOf: originOf(s), table, scenes: s.scenes });
    expect(s.wolf.itemTypes.effect).toHaveLength(1);
  });
  it("a one-sided pair is allowed with the check-by-hand note and creates no companion effect", async () => {
    const s = setup({ gap: 2, oneSided: true });
    expect(await guard(s)).toBe("none");
    expect(s.post.mock.calls[0][0]).toMatch(/check it by hand/);
    await onUnifiedStanceEntered(s.effect, { originOf: originOf(s), table, scenes: s.scenes });
    expect(s.wolf.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a stance that is not Unified Stance does nothing; entering twice leaves one companion effect; a failing create never throws", async () => {
    const s = setup({ gap: 2 });
    const other = { ...s.effect, id: "eff-x", slug: "stance-crane-stance", system: { ...s.effect.system, context: { origin: { item: "Actor.lord.Item.nope" } } } };
    await onUnifiedStanceEntered(other, { originOf: () => null, table, scenes: s.scenes });
    expect(s.wolf.createEmbeddedDocuments).not.toHaveBeenCalled();
    await onUnifiedStanceEntered(s.effect, { originOf: originOf(s), table, scenes: s.scenes });
    await onUnifiedStanceEntered(s.effect, { originOf: originOf(s), table, scenes: s.scenes });
    expect(s.wolf.itemTypes.effect).toHaveLength(1);
    const s2 = setup({ gap: 2 });
    s2.wolf.createEmbeddedDocuments = vi.fn(async () => { throw new Error("not owner"); });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(onUnifiedStanceEntered(s2.effect, { originOf: originOf(s2), table, scenes: s2.scenes })).resolves.toBeUndefined();
  });
});

describe("the race with the guard's deletion (#4015)", () => {
  it("a stance deleted while the companion effect is being made (a duplicate the guard removed) leaves no companion effect", async () => {
    const s = setup({ gap: 2 });
    const real = s.wolf.createEmbeddedDocuments;
    s.wolf.createEmbeddedDocuments = vi.fn(async (...args) => {
      const made = await real(...args);
      s.lord.itemTypes.effect = s.lord.itemTypes.effect.filter((e) => e !== s.effect); // the guard deleted the stance meanwhile
      return made;
    });
    await onUnifiedStanceEntered(s.effect, { originOf: originOf(s), table, scenes: s.scenes });
    expect(s.wolf.itemTypes.effect).toHaveLength(0);
  });
  it("the leaf does not rely on the guard having run: at 20 feet with the stance still present it makes nothing", async () => {
    const s = setup({ gap: 4 });
    await onUnifiedStanceEntered(s.effect, { originOf: originOf(s), table, scenes: s.scenes });
    expect(s.wolf.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("an already-deleted stance makes nothing", async () => {
    const s = setup({ gap: 2 });
    s.lord.itemTypes.effect = [];
    await onUnifiedStanceEntered(s.effect, { originOf: originOf(s), table, scenes: s.scenes });
    expect(s.wolf.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("ending Unified Stance (#4015)", () => {
  it("removes the companion's effect keyed to THIS stance and only it", async () => {
    const s = setup({ gap: 2 });
    await onUnifiedStanceEntered(s.effect, { originOf: originOf(s), table, scenes: s.scenes });
    const unrelated = { id: "keep", type: "effect", slug: "effect-other", flags: {}, delete: vi.fn() };
    s.wolf.itemTypes.effect.push(unrelated);
    const otherLord = { ...s.wolf.itemTypes.effect[0], id: "ce-other", flags: { [MOD]: { [UNIFIED_STANCE_FLAG]: { stanceItemId: "someone-else", lordActorId: "x" } } }, delete: vi.fn() };
    s.wolf.itemTypes.effect.push(otherLord);
    await onUnifiedStanceEnded(s.effect, { scenes: s.scenes });
    expect(s.wolf.itemTypes.effect.map((e) => e.id).sort()).toEqual(["ce-other", "keep"]);
  });
  it("finds the effect even when the companion has moved to another scene; a non-stance item does nothing", async () => {
    const s = setup({ gap: 2 });
    await onUnifiedStanceEntered(s.effect, { originOf: originOf(s), table, scenes: s.scenes });
    const elsewhere = mkScene("s9");
    s.scene.tokens.contents.splice(s.scene.tokens.contents.indexOf(s.wt), 1);
    s.scene.tokens.splice(0, s.scene.tokens.length, ...s.scene.tokens.contents);
    elsewhere.tokens.contents.push(s.wt); elsewhere.tokens.push(s.wt);
    await onUnifiedStanceEnded({ id: "armor1", type: "armor", system: { traits: { value: [] } } }, { scenes: collection([s.scene, elsewhere]) });
    expect(s.wolf.itemTypes.effect).toHaveLength(1);
    await onUnifiedStanceEnded(s.effect, { scenes: collection([s.scene, elsewhere]) });
    expect(s.wolf.itemTypes.effect).toHaveLength(0);
  });
});

describe("the effect source (#4015)", () => {
  it("is a module effect the #1772 seeding reads: Stride or Strike only, every turn while it exists, and it admits nothing else", () => {
    const src = unifiedStanceEffectSource({ stanceItemId: "e1", lordName: "Lord", lordActorId: "lord" });
    expect(src.type).toBe("effect");
    expect(src.flags[MOD].restrictedQuickened).toEqual({ restrictTo: ["stride", "strike"], recurring: true });
    expect(src.flags[MOD].agentSelfEffect).toBeUndefined(); // it lasts as long as the stance, not as long as a combat
    expect(src.system.duration.unit).toBe("unlimited");
    const combatant = { id: "c1", actor: { itemTypes: { effect: [src] } } };
    const state = seedRestrictedExtraActions({ round: 2, turn: 0, combatants: [combatant] }, "c1", {});
    expect(state.extraActions).toHaveLength(1);
    expect(permitsCandidate(state.extraActions[0], { type: "stride" })).toBe(true);
    expect(permitsCandidate(state.extraActions[0], { type: "strike" })).toBe(true);
    expect(permitsCandidate(state.extraActions[0], { type: "castSpell" })).toBe(false);
  });
  it("merges with another restricted Quickened source into ONE extra action (#2960)", () => {
    const a = unifiedStanceEffectSource({ stanceItemId: "e1", lordName: "Lord", lordActorId: "lord" });
    const b = { ...structuredClone(a), flags: { [MOD]: { restrictedQuickened: { restrictTo: ["step"], recurring: true } } } };
    const state = seedRestrictedExtraActions({ round: 2, turn: 0, combatants: [{ id: "c1", actor: { itemTypes: { effect: [a, b] } } }] }, "c1", {});
    expect(state.extraActions).toHaveLength(1);
    expect(state.extraActions[0].permits).toHaveLength(2);
  });
});
