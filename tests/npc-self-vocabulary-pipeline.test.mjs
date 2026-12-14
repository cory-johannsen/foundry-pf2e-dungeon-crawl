import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { buildNpcSelfVocabulary, buildCandidateList } from "../scripts/agent-candidates.mjs";
import { adjacentRecordedEffects } from "../scripts/dungeon-combat.mjs";
import { fireSourcesOnScene, fireSourcesInEmanation } from "../scripts/fire-sources.mjs";

// #1956 (second live failure, 0.134.133): the previous fix's pipeline test started from the prose vocabulary
// and fed it straight into buildNpcSelfCandidates, skipping buildNpcSelfVocabulary -- the projection that builds the entry the
// agent is actually served -- so it passed while the live entry had no effectId/holderId/fireId.
// Every test here runs the whole chain with nothing hand-built between the stages:
//   real pack items -> buildNpcProseVocabulary -> buildNpcSelfVocabulary -> (model pick) -> buildCandidateList
//   -> the candidate found by its id string (what applyAgentDecision does) -> executeNpcProseCandidate.
const MID = "pf2e-dungeon-crawl";
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const pack = (rel) => JSON.parse(readFileSync(`${PACKS}/${rel}.json`, "utf8"));

/** A pack action as the live actor holds it: `id` (not `_id`), `slug` null for an action (dungeon-combat's actionItemSlug note),
 * `system.frequency.value` filled in from max by prepared data, and `traits.value` an Array on the source system data. */
const liveItem = (src) => {
  const frequency = src.system.frequency?.max ? { ...src.system.frequency, value: src.system.frequency.max } : src.system.frequency ?? null;
  return { ...structuredClone(src), id: src._id, slug: null, system: { ...structuredClone(src.system), frequency }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
};
/** An actor with the live accessors the producers read: itemTypes.action as an Array, actor.uuid. */
function liveNpc(file, uuid, extra = {}) {
  const src = pack(file);
  const items = src.items.filter((i) => i.type === "action").map(liveItem);
  return { name: src.name, uuid, type: "npc", level: src.system.details.level.value, system: { ...structuredClone(src.system), attributes: { ...src.system.attributes, hp: { value: 5, max: 60 }, reach: { base: 5 } } }, itemTypes: { action: items, effect: [] }, items: new Map(), getFlag: () => undefined, ...extra, __items: items };
}
const turnState = { actionsRemaining: 3, mapIncrement: 0 };
const libFor = (npc, name) => ({ item: npc.itemTypes.action.find((i) => i.name === name) });

const baseDeps = (npc) => ({
  table,
  actorActionItems: (actor) => actor.itemTypes.action,
  actionItemSlug: (item) => item.slug || item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || item.id,
  isAbilityRecharged: () => true,
  announce: vi.fn(async () => {}), rng: () => 0.99,
});

/** The chain after the producer: the vocabulary the agent is served, every entry picked, the candidate list, a candidate by its id string. */
function chain(vocabularyFromProducer) {
  const served = buildNpcSelfVocabulary({ npcSelfEntries: vocabularyFromProducer, turnState });
  const picks = served.map((v) => ({ type: "npcSelf", slug: v.slug, itemId: v.itemId, targetId: null, rationale: "r" }));
  const list = buildCandidateList({ opponents: [], readyActions: [], turnState, npcSelfVocabulary: served, maneuverPicks: picks });
  const candidates = list.filter((c) => c.type === "npcSelf");
  const byId = (id) => list.find((c) => c.id === id);
  return { served, candidates, byId };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("Arcane Consumption end to end (Hexmoth, recorded Effect: Rage)", () => {
  /** An effect as the module stores a recorded one: flags.<module>.saveOutcome (save-outcome-effects.mjs hostileActionBlock). */
  const effect = (id, name, over = {}) => ({ id, name, type: "effect", flags: { [MID]: { saveOutcome: { kind: "hostileActionBlock", sourceActorUuid: "Actor.hero", rank: 1, counteractDC: 5, counteractRank: 1, counteractLevel: 1, ...over } } }, system: { context: { origin: { actor: "Actor.hero" } } }, getFlag(m, k) { return this.flags?.[m]?.[k]; }, delete: vi.fn(async () => {}) });
  class Coll extends Map {
    constructor(list) { super(list.map((c) => [c.id, c])); }
    [Symbol.iterator]() { return this.values(); }
    filter(fn) { return Array.from(this.values()).filter(fn); }
  }
  const holder = (id, x, uuid, effects) => ({ id, name: id, isDefeated: false, token: { id: `t-${id}`, x: x * 100, y: 0, width: 1, height: 1, disposition: 1 }, actor: { uuid, itemTypes: { effect: effects } } });

  function setup(holders) {
    const moth = liveNpc("howl-of-the-wild-bestiary/hexmoth", "Actor.moth");
    const me = { id: "me", name: "Hexmoth", isDefeated: false, token: { id: "t-me", x: 0, y: 0, width: 1, height: 1, disposition: -1 }, actor: moth };
    const combat = { scene: { grid: { size: 100, distance: 5 } }, combatants: new Coll([me, ...holders]), getFlag: () => undefined };
    const deps = { ...baseDeps(moth), adjacentRecordedEffects, endRecordedEffect: vi.fn(async () => ({ removed: true })), rollTotal: vi.fn(async () => 9), healActor: vi.fn(async () => {}) };
    return { me, combat, deps };
  }
  const run = (s) => chain(buildNpcProseVocabulary(s.combat, s.me, 3, s.deps));

  it("the served vocabulary entry for each recorded effect carries effectId and holderId", () => {
    const rage = effect("rage1", "Effect: Rage");
    const s = setup([holder("h1", 1, "Actor.hero", [rage])]);
    const { served } = run(s);
    expect(served).toHaveLength(1);
    expect(served[0]).toMatchObject({ effectId: "rage1", holderId: "h1" });
  });

  it("using the offered candidate (found by its id string) consumes that effect and heals", async () => {
    const rage = effect("rage1", "Effect: Rage");
    const s = setup([holder("h1", 1, "Actor.hero", [rage])]);
    const { candidates, byId } = run(s);
    expect(candidates).toHaveLength(1);
    const candidate = byId(candidates[0].id);
    expect(candidate).toMatchObject({ effectId: "rage1", holderId: "h1" });
    const res = await executeNpcProseCandidate(s.combat, s.me, candidate, s.deps);
    expect(res.performed).toBe(true);
    expect(s.deps.endRecordedEffect).toHaveBeenCalledWith(rage);
    expect(s.deps.healActor).toHaveBeenCalled();
  });

  it("two effects on one holder and the same effect id on two holders are four distinct candidates with distinct ids, each consuming its own", async () => {
    const [a, b, c, d] = [effect("a", "Effect: Rage", { counteractRank: 3 }), effect("b", "Effect: Rage"), effect("a", "Effect: Rage", { counteractRank: 2 }), effect("x", "Effect: Rage", { counteractRank: 1, counteractLevel: 1 })];
    const s = setup([holder("h1", 1, "Actor.hero", [a, b]), holder("h2", 1, "Actor.hero2", [c, d])]);
    s.combat.combatants.get("h2").token.y = 100; // diagonal: still adjacent
    const { candidates, byId } = run(s);
    // Arcane Consumption lists at most three, highest rank first: a(h1,3), c(h2,2), then one of the rank-1 effects
    expect(candidates).toHaveLength(3);
    expect(new Set(candidates.map((x) => x.id)).size).toBe(3);
    expect(candidates.map((x) => x.holderId).filter((h) => h === "h2")).toHaveLength(1);
    const second = byId(candidates.find((x) => x.holderId === "h2" && x.effectId === "a").id);
    await executeNpcProseCandidate(s.combat, s.me, second, s.deps);
    expect(s.deps.endRecordedEffect).toHaveBeenCalledTimes(1);
    expect(s.deps.endRecordedEffect).toHaveBeenCalledWith(c);
  });
});

describe("the light-source abilities end to end", () => {
  /** A scene as the registry reads it: tokens/tiles Arrays of documents (plain `flags`), the spell fires in a scene flag. */
  const sceneWith = ({ tokenFires = [], spellFires = [] } = {}) => ({
    id: "sc1", grid: { size: 100, distance: 5 },
    tokens: tokenFires.map((f) => ({ id: f.id, x: f.x, y: f.y, width: 1, height: 1, flags: { [MID]: { fireSource: f.tag } } })),
    tiles: [],
    getFlag: (m, k) => (m === MID && k === "spellFires" ? spellFires : undefined),
  });
  const near = (scene, tokenDoc) => (_c, feet) => fireSourcesInEmanation(fireSourcesOnScene(scene), tokenDoc, feet, { gridSize: 100, gridDistanceFt: 5 });
  // Two magical fires on the same square: only the fire id tells them apart.
  const twoFires = (extra = {}) => ({ spellFires: [{ id: "s1", position: { x: 200, y: 0 }, magical: true, spellRank: 3, casterDc: 25, ...extra }, { id: "s2", position: { x: 200, y: 0 }, magical: true, spellRank: 3, casterDc: 25, ...extra }] });
  function setup(file, uuid, scene, extraActor = {}) {
    const npc = liveNpc(file, uuid, extraActor);
    const token = { id: "tk", x: 0, y: 0, width: 1, height: 1 };
    const me = { id: "me", name: npc.name, actor: npc, token, isDefeated: false };
    const combat = { round: 2, scene, combatants: [me] };
    const deps = { ...baseDeps(npc), fireSourcesNear: vi.fn(near(scene, token)), extinguishFire: vi.fn(async () => ({ extinguished: true })), createLinkedEffect: vi.fn(async () => true), linkedEffectName: vi.fn(async () => "Effect: Inhale Light"), rollTotal: vi.fn(async () => 22), healActor: vi.fn(async () => {}) };
    return { me, combat, deps };
  }
  const run = (s) => chain(buildNpcProseVocabulary(s.combat, s.me, 3, s.deps));

  it("Inhale Light (Torcheater): each fire is its own candidate and the chosen one is the one extinguished", async () => {
    const s = setup("myth-speaker-bestiary/book-1-the-acropolis-pyre/torcheater", "Actor.torch", sceneWith(twoFires()));
    const { candidates, byId } = run(s);
    expect(candidates.length).toBeGreaterThanOrEqual(2);
    expect(new Set(candidates.map((c) => c.id)).size).toBe(candidates.length);
    const one = byId(candidates.find((c) => c.fireId === "spell:s2").id);
    const res = await executeNpcProseCandidate(s.combat, s.me, one, s.deps);
    expect(res.performed).toBe(true);
    expect(s.deps.extinguishFire).toHaveBeenCalledWith(expect.objectContaining({ id: "spell:s2" }));
  });

  it("Drain Light (Shimmerthief): each fire is its own candidate and the chosen one is drained", async () => {
    const src = pack("season-of-ghosts-bestiary/book-3-no-breath-to-cry/shimmerthief");
    const entry = src.items.find((i) => i.type === "spellcastingEntry");
    const spellcasting = [{ id: entry._id, system: structuredClone(entry.system), statistic: { check: { mod: entry.system.spelldc.value }, dc: { value: entry.system.spelldc.dc } } }];
    const s = setup("season-of-ghosts-bestiary/book-3-no-breath-to-cry/shimmerthief", "Actor.thief", sceneWith(twoFires()), { spellcasting });
    const { candidates, byId } = run(s);
    expect(candidates).toHaveLength(2);
    expect(new Set(candidates.map((c) => c.id)).size).toBe(2);
    const second = byId(candidates.find((c) => c.fireId === "spell:s2").id);
    const res = await executeNpcProseCandidate(s.combat, s.me, second, s.deps);
    expect(res.performed).toBe(true);
    expect(s.deps.extinguishFire).toHaveBeenCalledWith(expect.objectContaining({ id: "spell:s2" }));
    expect(s.deps.healActor).toHaveBeenCalled();
  });

  it("Manipulate Flames (red dragon): its executor exists (#1978); the chosen fire is the one it works on", async () => {
    const scene = sceneWith({ spellFires: [{ id: "s1", position: { x: 300, y: 0 }, magical: true, spellRank: 3, casterDc: 25, casterActorUuid: "Actor.mage" }, { id: "s2", position: { x: 300, y: 0 }, magical: true, spellRank: 3, casterDc: 25, casterActorUuid: "Actor.mage" }] });
    const s = setup("pathfinder-bestiary/red-dragon-ancient", "Actor.dragon", scene);
    Object.assign(s.deps, { alliesOf: vi.fn(() => []), fireControllerOf: vi.fn(() => null), setFireController: vi.fn(async () => {}), whisperGm: vi.fn(async () => {}), rng: () => 0.99 });
    const { candidates, byId } = run(s);
    const flames = candidates.filter((c) => c.fireId);
    expect(flames).toHaveLength(2);
    expect(new Set(flames.map((c) => c.id)).size).toBe(2);
    const second = byId(flames.find((c) => c.fireId === "spell:s2").id);
    const res = await executeNpcProseCandidate(s.combat, s.me, second, s.deps);
    expect(res.performed).toBe(true);
    expect(s.deps.extinguishFire).toHaveBeenCalledWith(expect.objectContaining({ id: "spell:s2" }));
  });
});

describe("guard: every candidate field the prose executor reads survives the vocabulary projection and the candidate builder", () => {
  it("a maximal producer entry comes out of buildNpcSelfVocabulary -> buildCandidateList with every field npc-prose-execute.mjs reads", () => {
    const source = readFileSync(new URL("../scripts/npc-prose-execute.mjs", import.meta.url), "utf8");
    const read = [...new Set([...source.matchAll(/\bcandidate\??\.([A-Za-z]+)/g)].map((m) => m[1]))];
    expect(read.length).toBeGreaterThan(5); // the scan itself works
    const maximal = {
      type: "npcSelf", family: "prose", itemId: "i1", slug: "x:on:y", name: "X", cost: 1, targetId: null, traits: [], tier: 2, summary: "s",
      entryKey: "k|v", mode: "on", point: { x: 1, y: 2 }, formSlug: "f", effectId: "e1", holderId: "h1", fireId: "spell:s1", lootTokenId: "l1", itemRefId: "it1", targetTokenId: "tt1", chosenTokenId: "ct1",
    };
    const { candidates } = chain([maximal]);
    expect(candidates).toHaveLength(1);
    // A field the executor starts reading must be added to `maximal` above AND carried by the projection and the builder,
    // or this fails naming it.
    const missing = read.filter((field) => candidates[0][field] === undefined);
    expect(missing).toEqual([]);
  });
});
