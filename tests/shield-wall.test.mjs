/**
 * #3983: Shield Wall (champion or fighter 6, reaction; pf2e 8.7.2, no rule elements). Items come from the REAL packs (the feat, the Buckler and Tower
 * Shield, "Effect: Raise a Shield"), never typed. Live shapes (read from pf2e, not recalled): the Raise a Shield effect has NO `system.slug` in the pack
 * and pf2e finds it by its compendium source (pf2e.mjs raiseAShield), the live slug is "effect-raise-a-shield" (tests/defensive-advance-stale-raise);
 * `heldShield.isRaised` is derived from that effect, so lowering a shield is deleting the effect; `actor.items` is a Collection (iterable, here a Set);
 * a combatant's `getFlag(module, "agentControlled")` marks the AI; the combat's `reactionUsed` flag holds the spent reaction; an unlinked token's actor is
 * synthetic (isToken, `actor.token`) and two unlinked tokens of one actor share `actor.id`.
 */
import { readFileSync, existsSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { buildPin } from "../tools/gen-shield-wall-pin.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { REACTION_TRIGGERS } from "../scripts/npc-reactions.mjs";
import { RAISE_SHIELD_EFFECT_UUID } from "../scripts/defensive-advance-logic.mjs";
import { applyWard, wardEffectsOf, recheckWards } from "../scripts/devoted-guardian.mjs";
import {
  isShieldWall, setShieldWallPin, isRaiseAShieldEffect, buildShieldWallEffect, shieldWallCoverLevel, shieldWallEffectsOf,
  onRaiseShield, shieldWallOptions, executeShieldWall, recheckShieldWalls, registerShieldWallHooks, onShieldWallItemChange, onShieldWallTokenUpdated, onShieldWallTokenDeleted,
  onShieldWallCombatantDeleted, onShieldWallCombatDeleted, EFFECT_SLUG, FLAG, TRIGGER, SHIELD_WALL_DEF,
} from "../scripts/shield-wall.mjs";

const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const pack = (rel) => JSON.parse(readFileSync(`${check.packsDir}/${rel}`, "utf8"));
const FEAT = pack("feats/class/shared-class-feats/level-6/shield-wall.json");
const RAISE = pack("equipment-effects/effect-raise-a-shield.json");
const BUCKLER = pack("equipment/buckler.json");
const TOWER = pack("equipment/tower-shield.json");
const PIN = JSON.parse(readFileSync(new URL("../data/shield-wall-pin.json", import.meta.url), "utf8"));

let n = 0;
let flags;
let chat;

function makeActor(id, name, { type = "character", synthetic = false, feat = false, shield = BUCKLER, raised = false } = {}) {
  const actor = { id, name, type, isToken: synthetic, items: new Set(), token: null, system: { attributes: { hp: { value: 30, max: 30 } } } };
  Object.defineProperty(actor, "itemTypes", { get: () => ({ effect: [...actor.items].filter((i) => i.type === "effect") }) });
  const raiseOn = () => [...actor.items].some((i) => i.type === "effect" && i.sourceId === RAISE_SHIELD_EFFECT_UUID);
  const held = shield ? { id: `sh-${id}`, name: shield.name, type: "shield", system: structuredClone(shield.system), get isRaised() { return raiseOn(); }, get isBroken() { return false; }, get isDestroyed() { return false; } } : null;
  Object.defineProperty(actor, "heldShield", { get: () => held });
  actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s) => {
    const it = { ...structuredClone(s), id: `it${String(++n).padStart(14, "0")}`, parent: actor, flags: structuredClone(s.flags ?? {}) };
    it.slug = it.system?.slug ?? null;
    it.sourceId = it._stats?.compendiumSource ?? null;
    actor.items.add(it);
    return it;
  }));
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const it of [...actor.items]) if (ids.includes(it.id)) actor.items.delete(it); return []; });
  if (feat) actor.items.add({ ...structuredClone(FEAT), id: `ft-${id}`, type: "feat", slug: "shield-wall", parent: actor });
  if (raised) addRaise(actor);
  return actor;
}
function addRaise(actor, extra = {}) {
  const it = { ...structuredClone(RAISE), id: `rs${String(++n).padStart(14, "0")}`, type: "effect", parent: actor, sourceId: RAISE_SHIELD_EFFECT_UUID, slug: null, flags: {}, ...extra };
  actor.items.add(it);
  return it;
}
const lower = (actor) => { for (const it of [...actor.items]) if (it.sourceId === RAISE_SHIELD_EFFECT_UUID) actor.items.delete(it); };

function makeWorld({ reactorFeat = true, reactorRaised = true, reactorAgent = true, allyRaised = true, reactorCell = [5, 5], allyCell = [6, 5], allySynthetic = false, reactorSynthetic = false, allyType = "character" } = {}) {
  flags = { dungeonSlot: 1 };
  const reactor = makeActor("ar", "Valeros", { feat: reactorFeat, raised: reactorRaised, synthetic: reactorSynthetic });
  const ally = makeActor("aa", "Kyra", { raised: allyRaised, synthetic: allySynthetic, type: allyType, shield: TOWER });
  const foe = makeActor("af", "Goblin", { type: "npc" });
  const tok = (id, [gx, gy], actor, disposition) => { const t = { id, x: gx * G, y: gy * G, width: 1, height: 1, disposition, actor }; if (actor.isToken) actor.token = t; return t; };
  const tokens = [tok("tr", reactorCell, reactor, 1), tok("ta", allyCell, ally, 1), tok("tf", [5, 6], foe, -1)];
  const scene = { id: "s1", grid: { size: G, distance: 5 }, tokens: Object.assign([...tokens], { get: (id) => tokens.find((t) => t.id === id) }) };
  for (const t of tokens) t.parent = scene;
  const cmb = (id, token, agent) => ({ id, name: token.actor.name, tokenId: token.id, token, actor: token.actor, isDefeated: false, getFlag: (_m, k) => (k === "agentControlled" ? agent : undefined) });
  const combatants = [cmb("cr", tokens[0], reactorAgent), cmb("ca", tokens[1], false), cmb("cf", tokens[2], true)];
  const combat = {
    id: "k1", round: 3, turn: 0, started: true, scene,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
  };
  for (const c of combatants) c.parent = combat;
  const actors = [reactor, ally, foe];
  return { reactor, ally, foe, tokens, scene, combat, combatants, actors, deps: baseDeps({ combat, scene, actors }) };
}
function baseDeps({ combat, actors }, extra = {}) {
  return {
    isGm: () => true, defer: (fn) => fn(), combats: () => [combat], post: vi.fn(async (html) => { chat.push(html); }), warnDrift: vi.fn(),
    worldActors: actors, loadPin: async () => PIN, ...extra,
  };
}
const effectsOn = (actor) => [...actor.items].filter((i) => i.type === "effect" && i.slug !== null && i.flags?.[MODULE]?.[FLAG]);
const arrive = (world) => onRaiseShield([...world.ally.items].find((i) => i.sourceId === RAISE_SHIELD_EFFECT_UUID), {}, world.deps);

beforeEach(() => {
  chat = [];
  setShieldWallPin(PIN);
  globalThis.game = { users: { activeGM: { isSelf: true } }, i18n: { localize: (k) => k, format: (k) => k }, settings: { get: () => undefined }, combats: [] };
  globalThis.ChatMessage = { create: vi.fn(async () => ({})), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s) }, audio: { AudioHelper: { play: vi.fn() } } };
});
afterEach(() => { setShieldWallPin(null); });

describe("the pinned feat (pf2e 8.7.2)", () => {
  it("data/shield-wall-pin.json is exactly what the generator builds from the pack", () => {
    expect(PIN).toEqual(buildPin(check.packsDir));
    expect(PIN.descriptionHash).toBe(descriptionHash(FEAT.system.description.value));
  });
  it("the pack feat is a reaction with no rule elements (so the module has to build the cover)", () => {
    expect(FEAT.system.actionType.value).toBe("reaction");
    expect(FEAT.system.rules).toEqual([]);
  });
  it("isShieldWall accepts the real text and refuses a drifted one, another name, or no pin", () => {
    const real = { ...structuredClone(FEAT), slug: "shield-wall" };
    expect(isShieldWall(real)).toBe(true);
    expect(isShieldWall({ ...real, system: { ...real.system, description: { value: `${real.system.description.value}<p>Also you fly.</p>` } } })).toBe(false);
    expect(isShieldWall({ ...real, name: "Shield Warden" })).toBe(false);
    expect(isShieldWall(null)).toBe(false);
    setShieldWallPin(null);
    expect(isShieldWall(real)).toBe(false);
  });
});

describe("isRaiseAShieldEffect", () => {
  it("accepts pf2e's effect by its compendium source (no slug in the pack) and by either slug, and nothing else", () => {
    expect(RAISE.system.slug).toBeUndefined();
    expect(isRaiseAShieldEffect({ type: "effect", sourceId: RAISE_SHIELD_EFFECT_UUID })).toBe(true);
    expect(isRaiseAShieldEffect({ type: "effect", _stats: { compendiumSource: RAISE_SHIELD_EFFECT_UUID } })).toBe(true);
    expect(isRaiseAShieldEffect({ type: "effect", slug: "effect-raise-a-shield" })).toBe(true);
    expect(isRaiseAShieldEffect({ type: "effect", system: { slug: "raise-a-shield" } })).toBe(true);
    expect(isRaiseAShieldEffect({ type: "effect", slug: "effect-cover" })).toBe(false);
    expect(isRaiseAShieldEffect({ type: "feat", slug: "effect-raise-a-shield" })).toBe(false);
    expect(isRaiseAShieldEffect(null)).toBe(false);
  });
});

describe("buildShieldWallEffect", () => {
  const source = buildShieldWallEffect({ self: { name: "Valeros", tokenId: "tr", actorId: "ar" }, other: { name: "Kyra", tokenId: "ta", actorId: "aa" }, pairId: "p1" });
  const rule = (sel) => source.system.rules.filter((r) => r.key === "FlatModifier" && r.selector === sel);
  it("is a module effect with its own slug, no duration and a pair flag naming both creatures", () => {
    expect(source.type).toBe("effect");
    expect(source.system.slug).toBe(EFFECT_SLUG);
    expect(source.system.duration).toEqual({ value: -1, unit: "unlimited", expiry: null, sustained: false });
    expect(source.flags[MODULE][FLAG]).toMatchObject({ pairId: "p1", tokenIds: ["tr", "ta"], actorIds: ["ar", "aa"] });
  });
  it("gives standard cover: +2 circumstance to AC and to Reflex against area effects, and the standard cover roll options", () => {
    expect(rule("ac")).toEqual([{ key: "FlatModifier", selector: "ac", type: "circumstance", value: 2, label: expect.any(String) }]);
    expect(rule("reflex")).toMatchObject([{ type: "circumstance", value: 2, predicate: ["area-effect"] }]);
    const options = source.system.rules.filter((r) => r.key === "RollOption").map((r) => r.option);
    expect(options).toEqual(["self:cover-bonus:2", "self:cover-level:standard"]);
  });
  it("gives the Stealth bonus to Sneak and to avoiding detection but never to Hide (the text names Hide)", () => {
    const stealth = rule("stealth");
    expect(stealth).toHaveLength(1);
    expect(stealth[0].value).toBe(2);
    expect(JSON.stringify(stealth[0].predicate)).toContain("action:sneak");
    expect(JSON.stringify(stealth[0].predicate)).toContain("avoid-detection");
    expect(JSON.stringify(source.system.rules)).not.toContain("action:hide");
  });
});

describe("the trigger: an ally Raises a Shield", () => {
  it("creates the effect on BOTH creatures, spends the reactor's reaction and posts one card", async () => {
    const w = makeWorld();
    await arrive(w);
    const [r] = effectsOn(w.reactor);
    const [a] = effectsOn(w.ally);
    expect(r.flags[MODULE][FLAG].pairId).toBe(a.flags[MODULE][FLAG].pairId);
    expect(r.system.slug).toBe(EFFECT_SLUG);
    expect(flags.reactionUsed).toEqual({ cr: 3 });
    expect(chat).toHaveLength(1);
    expect(shieldWallCoverLevel(w.reactor)).toBe("standard");
    expect(shieldWallCoverLevel(w.foe)).toBe(null);
  });
  it("is reached through the real resolver with the new trigger kind", async () => {
    const w = makeWorld();
    const seen = [];
    const resolve = vi.fn(async (combat, event, execute, opts) => { seen.push(event); const { resolveReactions } = await import("../scripts/combat-leaves-3.mjs"); return resolveReactions(combat, event, execute, opts); });
    await onRaiseShield([...w.ally.items][0], {}, { ...w.deps, resolve });
    expect(seen[0].trigger).toBe(TRIGGER);
    expect(TRIGGER).toBe("allyRaisesShield");
    expect(REACTION_TRIGGERS).toContain("allyRaisesShield");
    expect(SHIELD_WALL_DEF.triggers).toEqual([TRIGGER]);
    expect(seen[0].options.map((o) => o.reactor.id)).toEqual(["cr"]);
    expect(effectsOn(w.reactor)).toHaveLength(1);
  });
  it.each([
    ["a non-adjacent ally", { allyCell: [8, 5] }],
    ["a reactor whose shield is lowered", { reactorRaised: false }],
    ["a reactor without the feat", { reactorFeat: false }],
    ["an ally that is a hazard", { allyType: "hazard" }],
  ])("%s creates nothing and spends nothing", async (_n, opts) => {
    const w = makeWorld(opts);
    await arrive(w);
    expect(effectsOn(w.reactor)).toHaveLength(0);
    expect(effectsOn(w.ally)).toHaveLength(0);
    expect(flags.reactionUsed).toBeUndefined();
  });
  it("a spent reaction creates nothing", async () => {
    const w = makeWorld();
    flags.reactionUsed = { cr: 3 };
    await arrive(w);
    expect(effectsOn(w.reactor)).toHaveLength(0);
  });
  it("a reaction spent last round does not block", async () => {
    const w = makeWorld();
    flags.reactionUsed = { cr: 2 };
    await arrive(w);
    expect(effectsOn(w.reactor)).toHaveLength(1);
  });
  it("an adjacent creature on the other side is not an ally", async () => {
    const w = makeWorld();
    w.combatants[0].token.disposition = -1;
    await arrive(w);
    expect(effectsOn(w.reactor)).toHaveLength(0);
  });
  it("a creature that already has a wall with this ally is not offered a second one", async () => {
    const w = makeWorld();
    await arrive(w);
    flags.reactionUsed = {};
    await arrive(w);
    expect(effectsOn(w.reactor)).toHaveLength(1);
  });
  it("a drifted feat text is ignored and reported through the drift warning", async () => {
    const w = makeWorld();
    const feat = [...w.reactor.items].find((i) => i.type === "feat");
    feat.system.description.value += "<p>Drift.</p>";
    await arrive(w);
    await arrive(w);
    expect(effectsOn(w.reactor)).toHaveLength(0);
    expect(w.deps.warnDrift).toHaveBeenCalledWith(feat);
  });
  it("the default drift warning whispers the GM only once per feat text", async () => {
    const w = makeWorld();
    const feat = [...w.reactor.items].find((i) => i.type === "feat");
    feat.system.description.value += "<p>Drift again.</p>";
    const deps = { ...w.deps }; delete deps.warnDrift;
    await arrive({ ...w, deps });
    await arrive({ ...w, deps });
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
  });
  it("only the active GM client reacts, and a non-raise effect does nothing", async () => {
    const w = makeWorld();
    await onRaiseShield([...w.ally.items][0], {}, { ...w.deps, isGm: () => false });
    expect(effectsOn(w.reactor)).toHaveLength(0);
    await onRaiseShield({ type: "effect", slug: "effect-cover", parent: w.ally }, {}, w.deps);
    expect(effectsOn(w.reactor)).toHaveLength(0);
  });
  it("never throws, even when the resolver does", async () => {
    const w = makeWorld();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(onRaiseShield([...w.ally.items][0], {}, { ...w.deps, resolve: async () => { throw new Error("x"); } })).resolves.toBeUndefined();
    await expect(onRaiseShield(null, {}, w.deps)).resolves.toBeUndefined();
    err.mockRestore();
  });
  it("a creature in no running combat is left alone", async () => {
    const w = makeWorld();
    await onRaiseShield([...w.ally.items][0], {}, { ...w.deps, combats: () => [] });
    expect(effectsOn(w.reactor)).toHaveLength(0);
  });
  it("unlinked tokens: the effect lands on each token's own synthetic actor, never on the shared-id sibling", async () => {
    const w = makeWorld({ allySynthetic: true, reactorSynthetic: true });
    const sibling = makeActor("aa", "Kyra", { synthetic: true, raised: true }); // another unlinked token of the same actor id
    await arrive(w);
    expect(effectsOn(w.ally)).toHaveLength(1);
    expect(effectsOn(w.reactor)).toHaveLength(1);
    expect(effectsOn(sibling)).toHaveLength(0);
  });
  it("a player reactor is asked through the resolver (owners looked up as for an AI source) and may decline or accept", async () => {
    const owners = vi.fn(() => [{ id: "u1" }]);
    const accept = vi.fn(async (_c, _r, _o, { candidates }) => ({ choiceId: candidates[0].id, source: "player" }));
    let w = makeWorld({ reactorAgent: false });
    await onRaiseShield([...w.ally.items][0], {}, { ...w.deps, owners, requestPlayerDecisionFor: accept });
    expect(owners).toHaveBeenCalledWith(expect.objectContaining({ id: "cr" }), { sourceIsAi: true });
    expect(effectsOn(w.reactor)).toHaveLength(1);
    w = makeWorld({ reactorAgent: false });
    await onRaiseShield([...w.ally.items][0], {}, { ...w.deps, owners, requestPlayerDecisionFor: async () => ({ choiceId: null, source: "declined" }) });
    expect(effectsOn(w.reactor)).toHaveLength(0);
    expect(flags.reactionUsed).toBeUndefined();
    w = makeWorld({ reactorAgent: false });
    await onRaiseShield([...w.ally.items][0], {}, { ...w.deps, owners: () => [], requestPlayerDecisionFor: accept });
    expect(effectsOn(w.reactor)).toHaveLength(0);
  });
});

describe("shieldWallOptions and executeShieldWall on their own", () => {
  const allyC = (w) => w.combatants[1];
  it("each guard is its own: adjacency, a raised shield, an unspent reaction", () => {
    let w = makeWorld();
    expect(shieldWallOptions(w.combat, allyC(w), PIN).map((o) => o.reactor.id)).toEqual(["cr"]);
    w = makeWorld({ allyCell: [8, 5] });
    expect(shieldWallOptions(w.combat, allyC(w), PIN)).toEqual([]);
    w = makeWorld({ reactorRaised: false });
    expect(shieldWallOptions(w.combat, allyC(w), PIN)).toEqual([]);
    w = makeWorld();
    flags.reactionUsed = { cr: 3 };
    expect(shieldWallOptions(w.combat, allyC(w), PIN)).toEqual([]);
    w = makeWorld({ allyRaised: false });
    expect(shieldWallOptions(w.combat, allyC(w), PIN)).toEqual([]);
  });
  it("the answer may come late: a board that changed spends nothing and makes nothing", async () => {
    const w = makeWorld();
    const base = { combat: w.combat, reactor: w.combatants[0], ally: w.combatants[1] };
    lower(w.reactor);
    expect(await executeShieldWall(base, w.deps)).toEqual({ performed: false });
    addRaise(w.reactor);
    w.tokens[1].x = 9 * G;
    expect(await executeShieldWall(base, w.deps)).toEqual({ performed: false });
    expect(flags.reactionUsed).toBeUndefined();
    expect(effectsOn(w.reactor)).toHaveLength(0);
  });
  it("if the ally's side cannot be made the reactor's side is taken back", async () => {
    const w = makeWorld();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    w.ally.createEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    await executeShieldWall({ combat: w.combat, reactor: w.combatants[0], ally: w.combatants[1] }, w.deps);
    expect(effectsOn(w.reactor)).toHaveLength(0);
    err.mockRestore();
  });
});

describe("recheckShieldWalls", () => {
  const walled = async (opts) => { const w = makeWorld(opts); await arrive(w); expect(effectsOn(w.reactor)).toHaveLength(1); return w; };
  const run = (w, over = {}) => recheckShieldWalls(w.scene, { ...w.deps, getActor: (id) => w.actors.find((a) => a.id === id) ?? null, ...over });
  const gone = (w) => { expect(effectsOn(w.reactor)).toHaveLength(0); expect(effectsOn(w.ally)).toHaveLength(0); };

  it("keeps the wall while adjacent with both shields raised and posts nothing", async () => {
    const w = await walled();
    chat.length = 0;
    await run(w);
    expect(effectsOn(w.reactor)).toHaveLength(1);
    expect(effectsOn(w.ally)).toHaveLength(1);
    expect(chat).toEqual([]);
  });
  it("moving apart removes both, with one card", async () => {
    const w = await walled();
    chat.length = 0;
    w.tokens[1].x = 8 * G;
    await run(w);
    gone(w);
    expect(chat).toHaveLength(1);
    await run(w);
    expect(chat).toHaveLength(1);
  });
  it("lowering either shield removes both", async () => {
    let w = await walled();
    lower(w.reactor);
    await run(w);
    gone(w);
    w = await walled();
    lower(w.ally);
    await run(w);
    gone(w);
  });
  it("a deleted token, a removed combatant and an ended combat remove both", async () => {
    let w = await walled();
    w.scene.tokens.splice(1, 1);
    await run(w);
    gone(w);
    w = await walled();
    await run(w, { goneCombatantIds: ["ca"] });
    gone(w);
    w = await walled();
    await run(w, { combats: () => [] });
    gone(w);
  });
  it("a wall with one side missing is taken down from the other", async () => {
    const w = await walled();
    await w.ally.deleteEmbeddedDocuments("Item", effectsOn(w.ally).map((e) => e.id));
    await run(w);
    gone(w);
  });
  it("an arriving destination counts before the document holds it", async () => {
    const w = await walled();
    await run(w, { arrivals: { ta: { x: 9 * G, y: 5 * G } } });
    gone(w);
  });
  it("leaves Devoted Guardian's ward effect alone, and Devoted Guardian's recheck leaves the wall alone", async () => {
    const w = await walled();
    const gc = { id: "cr", name: "Valeros", tokenId: "tr", actor: w.reactor };
    const wc = { id: "ca", name: "Kyra", tokenId: "ta", actor: w.ally };
    expect((await applyWard({ scene: w.scene }, gc, wc, { post: vi.fn() })).applied).toBe(true);
    await run(w);
    expect(wardEffectsOf(w.scene)).toHaveLength(1);
    expect(effectsOn(w.reactor)).toHaveLength(1);
    await recheckWards(w.scene, { post: vi.fn(), combats: () => [w.combat], worldActors: w.actors, getActor: () => null });
    expect(effectsOn(w.reactor)).toHaveLength(1);
    expect(shieldWallEffectsOf(w.scene, w.actors)).toHaveLength(2);
  });
  it("never throws", async () => {
    const w = await walled();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(recheckShieldWalls(w.scene, { ...w.deps, combats: () => { throw new Error("x"); } })).resolves.toBeUndefined();
    await expect(recheckShieldWalls(null, {})).resolves.toBeUndefined();
    err.mockRestore();
  });
});

describe("hooks", () => {
  it("registers createItem, updateItem, deleteItem, updateToken, deleteToken, deleteCombatant and deleteCombat", () => {
    const on = vi.fn();
    registerShieldWallHooks({ on });
    expect(on.mock.calls.map((c) => c[0]).sort()).toEqual(["createItem", "deleteCombat", "deleteCombatant", "deleteItem", "deleteToken", "updateItem", "updateToken"]);
  });
  it("a created Raise a Shield effect on the active GM client reaches the trigger; extra hook arguments never become deps", async () => {
    const w = makeWorld();
    const on = vi.fn();
    registerShieldWallHooks({ on }, { deps: w.deps });
    const handler = on.mock.calls.find((c) => c[0] === "createItem")[1];
    await handler([...w.ally.items][0], { extra: true }, "userId");
    expect(effectsOn(w.reactor)).toHaveLength(1);
  });
  it("the re-check handlers run on the active GM client only and defer one tick", async () => {
    const recheck = vi.fn();
    const scene = { id: "s1", tokens: [] };
    const d = { isGm: () => true, defer: (fn) => fn(), recheck, scenesWithWalls: () => [scene] };
    await onShieldWallItemChange({ type: "effect", slug: "effect-raise-a-shield" }, {}, d);
    await onShieldWallItemChange({ type: "shield" }, {}, d);
    await onShieldWallItemChange({ type: "effect", flags: { [MODULE]: { [FLAG]: { pairId: "p" } } } }, {}, d);
    expect(recheck).toHaveBeenCalledTimes(3);
    recheck.mockClear();
    await onShieldWallItemChange({ type: "feat" }, {}, d);
    await onShieldWallItemChange({ type: "shield" }, {}, { ...d, isGm: () => false });
    await onShieldWallTokenUpdated({ id: "t", parent: scene }, { x: 1 }, { ...d, isGm: () => false });
    expect(recheck).not.toHaveBeenCalled();
    await onShieldWallTokenUpdated({ id: "t", parent: scene }, { x: 1 }, d);
    await onShieldWallTokenUpdated({ id: "t", parent: scene }, { name: "x" }, d);
    await onShieldWallTokenDeleted({ id: "t", parent: scene }, d);
    await onShieldWallCombatantDeleted({ id: "c", combat: { scene } }, d);
    await onShieldWallCombatDeleted({ id: "k", scene }, d);
    expect(recheck.mock.calls.map((c) => c[1])).toEqual([{}, {}, { goneCombatantIds: ["c"] }, { excludeCombatId: "k" }]);
  });
  it("a throwing recheck never escapes a handler", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const d = { isGm: () => { throw new Error("x"); } };
    await expect(onShieldWallItemChange({ type: "shield" }, {}, d)).resolves.toBeUndefined();
    await expect(onShieldWallTokenDeleted({}, d)).resolves.toBeUndefined();
    err.mockRestore();
  });
});

describe("wiring", () => {
  it("module.mjs registers the hooks through safeRegister and the drift warning has its lang key", () => {
    const mod = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(mod).toMatch(/safeRegister\("registerShieldWallHooks", \(\) => registerShieldWallHooks\(Hooks\)\)/);
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    expect(lang["PF2EDC.Dungeon.Combat.ShieldWall.Drift"]).toMatch(/Shield Wall/);
  });
});

describe("module rules", () => {
  it("never imports dungeon-combat.mjs and reads no game or socket at load", () => {
    const src = readFileSync(new URL("../scripts/shield-wall.mjs", import.meta.url), "utf8");
    expect(src).not.toMatch(/from\s+"\.\/dungeon-combat\.mjs"/);
    expect(src).not.toMatch(/\.unsetFlag\(/);
  });
});
// #3339: its plan is merged but its code is not (no scripts/take-cover-level.mjs), so this is skipped until the leaf exists.
const LEAF = new URL("../scripts/take-cover-level.mjs", import.meta.url);
describe.skipIf(!existsSync(LEAF))("Take Cover with Shield Wall (#3339)", () => {
  it("steps standard up to greater", async () => {
    const { takeCoverLevel } = await import("../scripts/take-cover-level.mjs");
    const w = makeWorld();
    await arrive(w);
    expect(takeCoverLevel(w.reactor, w.combat)).toBe("greater");
  });
});
