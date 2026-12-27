/**
 * #3984: Barrier Shield (Spell Trickster archetype feat 4, passive; pf2e 8.7.2) for a PLAYER-cast Shield. Items come from the REAL packs (the feat,
 * Spell Effect: Shield, Effect: Cover, the Prone condition), never typed. Live shapes read from pf2e and the module, not recalled: `actor.items` is a
 * Collection (iterable, here a Set); the pack's Spell Effect: Shield has NO `system.slug` (pf2e's live slug is the sluggified name, "spell-effect-shield",
 * and it carries its compendium source); its duration is 1 round, expiry turn-start; the Spell Trickster toggle is a RollOption on the CASTER, read as
 * `actor.rollOptions.all["spell-trickster:barrier-shield"]` (a boolean). The module's Take Cover effects carry `flags[module].takeCover = { level, group }`.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { buildPin } from "../tools/gen-barrier-shield-pin.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  hasBarrierShieldFeat, setBarrierShieldPin, isShieldEffect, barrierShieldActive, barrierShieldFeature, barrierShieldEffectsOf, barrierShieldCoverOf,
  onShieldEffectCreated, onBarrierShieldDeleted, registerBarrierShieldHooks, buildBarrierShieldEffect, BARRIER_SHIELD_FLAG, FROM_BARRIER_SHIELD_FLAG, BARRIER_OPTION,
} from "../scripts/barrier-shield.mjs";
import { takeCoverLevel, takeCoverEffectsOf } from "../scripts/take-cover-level.mjs";
import { executeTakeCover } from "../scripts/take-cover.mjs";
import { collectDefensiveReactionOptions } from "../scripts/dungeon-combat.mjs";

const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const pack = (rel) => JSON.parse(readFileSync(`${check.packsDir}/${rel}`, "utf8"));
const FEAT = pack("feats/archetype/spell-trickster/barrier-shield.json");
const SHIELD = pack("spell-effects/spell-effect-shield.json");
const FIRE_SHIELD = pack("spell-effects/spell-effect-fire-shield.json");
const COVER = pack("other-effects/effect-cover.json");
const PRONE = pack("conditions/prone.json");
const PIN = JSON.parse(readFileSync(new URL("../data/barrier-shield-pin.json", import.meta.url), "utf8"));
const SHIELD_UUID = `Compendium.pf2e.spell-effects.Item.${SHIELD._id}`;
const COVER_UUID = `Compendium.pf2e.other-effects.Item.${COVER._id}`;

let n = 0;
let scene;
const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function makeItem(owner, source, extra = {}) {
  const it = { ...structuredClone(source), id: `it${String(++n).padStart(14, "0")}`, parent: owner, flags: structuredClone(source.flags ?? {}), ...extra };
  it.delete = vi.fn(async () => { owner.items.delete(it); owner.conditions.delete(it.id); });
  it.getFlag = (m, k) => it.flags?.[m]?.[k];
  return it;
}
function makeActor(id, name, { type = "character", feat = true, option = true, prone = false } = {}) {
  const actor = { id, name, type, uuid: `Actor.${id}`, isToken: false, token: null, items: new Set(), conditions: new Map(), flags: { [MODULE]: {} }, system: { attributes: { hp: { value: 30, max: 30 } }, traits: { size: { value: "med" } } } };
  Object.defineProperty(actor, "itemTypes", { get: () => ({ action: [], feat: [...actor.items].filter((i) => i.type === "feat"), effect: [...actor.items].filter((i) => i.type === "effect"), condition: [...actor.conditions.values()] }) });
  actor.getFlag = (m, k) => actor.flags[m]?.[k];
  actor.rollOptions = { all: option ? { [BARRIER_OPTION]: true } : {} };
  actor.getRollOptions = () => [...(prone || [...actor.conditions.values()].some((c) => c.slug === "prone") ? ["self:condition:prone"] : [])];
  actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s) => {
    const it = makeItem(actor, s, { slug: s.system?.slug ?? slugOf(s.name), sourceId: s._stats?.compendiumSource ?? null });
    actor.items.add(it);
    if (it.type === "condition") actor.conditions.set(it.id, it);
    return it;
  }));
  actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const it of [...actor.items]) if (ids.includes(it.id)) actor.items.delete(it); return []; });
  if (feat) actor.items.add(makeItem(actor, FEAT, { type: "feat", slug: "barrier-shield" }));
  if (prone) { const c = makeItem(actor, PRONE, { type: "condition", slug: "prone" }); actor.items.add(c); actor.conditions.set(c.id, c); }
  return actor;
}
/** The Spell Effect: Shield as pf2e creates it on the caster: no pack slug, the sluggified name live, the compendium source kept, origin = the caster. */
function addShieldEffect(actor, { source = SHIELD, sourceId = SHIELD_UUID } = {}) {
  const it = makeItem(actor, source, { type: "effect", slug: slugOf(source.name), sourceId, _stats: { compendiumSource: sourceId } });
  it.system.context = { origin: { actor: actor.uuid, token: null, item: null, spellcasting: null, rollOptions: [] }, target: null, roll: null };
  it.system.start = { value: 1000, initiative: 12 };
  actor.items.add(it);
  return it;
}
function addCover(actor, extraFlags = {}, level = "standard") {
  const it = makeItem(actor, COVER, { type: "effect", slug: "effect-cover", sourceId: COVER_UUID, _stats: { compendiumSource: COVER_UUID }, flags: { pf2e: { rulesSelections: { cover: { level, bonus: 2 } } }, ...extraFlags } });
  actor.items.add(it);
  return it;
}
function token(id, gx, gy, actor, disposition) {
  const t = { id, x: gx * G, y: gy * G, width: 1, height: 1, disposition, actor, parent: scene, uuid: `Scene.s.Token.${id}`, name: actor?.name, getFlag: () => undefined, flags: {} };
  scene.tokens.push(t);
  return t;
}
function arena(opts = {}) {
  scene = { id: "s", grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: [] }, tokens: [] };
  const combat = { id: "k1", round: 2, turn: 0, started: true, scene, combatants: [], getFlag: () => undefined };
  const add = (tok) => { const c = { id: `c-${tok.id}`, name: tok.name, tokenId: tok.id, token: tok, actor: tok.actor, isDefeated: false, combat, getFlag: () => undefined, initiative: 10 }; combat.combatants.push(c); return c; };
  const hero = makeActor("hero", "Kyra", opts);
  const goblin = makeActor("gob", "Goblin", { type: "npc", feat: false });
  const hc = add(token("th", 4, 3, hero, 1));
  const gc = add(token("tg", 0, 3, goblin, -1));
  return { combat, add, hero, goblin, hc, gc };
}
const deps = (over = {}) => ({ isGm: () => true, defer: async (fn) => fn(), ...over });

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.game = { users: { activeGM: { isSelf: true } }, i18n: { localize: (k) => k, format: (k) => k }, settings: { get: () => undefined }, combats: [], modules: { get: () => ({ version: "0" }) }, time: { worldTime: 1000 } };
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s) } };
  globalThis.fromUuid = vi.fn(async (uuid) => (String(uuid).endsWith(COVER._id) ? { name: COVER.name, slug: "effect-cover", toObject: () => structuredClone(COVER) } : null));
  setBarrierShieldPin(PIN);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); setBarrierShieldPin(null); });

describe("the pack facts this code stands on (pf2e 8.7.2)", () => {
  it("the feat is passive with a toggleable Spell Trickster RollOption whose suboption is barrier-shield", () => {
    expect(FEAT.system.actionType.value).toBe("passive");
    const option = FEAT.system.rules.find((r) => r.key === "RollOption");
    expect(option).toMatchObject({ option: "spell-trickster", toggleable: true });
    expect(option.suboptions.map((s) => s.value)).toContain("barrier-shield");
    expect(BARRIER_OPTION).toBe("spell-trickster:barrier-shield");
  });
  it("Spell Effect: Shield lasts 1 round to the start of the caster's next turn, with no pack slug", () => {
    expect(SHIELD.system.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
    expect(SHIELD.system.slug).toBeUndefined();
  });
  it("the pin matches the pack: name, id and description hash", () => {
    expect(buildPin(check.packsDir)).toEqual(PIN);
    expect(PIN.descriptionHash).toBe(descriptionHash(FEAT.system.description.value));
  });
});

describe("hasBarrierShieldFeat (hash-pinned)", () => {
  it("is true for the real feat text", () => {
    expect(hasBarrierShieldFeat(makeActor("a", "A"))).toBe(true);
  });
  it("is false with no feat, a drifted text, a renamed feat, or no pin", () => {
    expect(hasBarrierShieldFeat(makeActor("a", "A", { feat: false }))).toBe(false);
    const drifted = makeActor("b", "B");
    [...drifted.items][0].system.description.value += " (changed)";
    expect(hasBarrierShieldFeat(drifted)).toBe(false);
    const renamed = makeActor("c", "C");
    [...renamed.items][0].name = "Barrier Shield II";
    expect(hasBarrierShieldFeat(renamed)).toBe(false);
    setBarrierShieldPin(null);
    expect(hasBarrierShieldFeat(makeActor("d", "D"))).toBe(false);
  });
});

describe("isShieldEffect", () => {
  it("matches the Shield spell effect by its live slug, its compendium source or its name, and no other shield effect", () => {
    const a = makeActor("a", "A");
    expect(isShieldEffect(addShieldEffect(a))).toBe(true);
    expect(isShieldEffect({ type: "effect", slug: "spell-effect-shield", name: "x" })).toBe(true);
    expect(isShieldEffect({ type: "effect", slug: null, name: "x", sourceId: SHIELD_UUID })).toBe(true);
    expect(isShieldEffect({ type: "effect", slug: null, name: "Spell Effect: Shield" })).toBe(true);
    expect(isShieldEffect(addShieldEffect(a, { source: FIRE_SHIELD, sourceId: `Compendium.pf2e.spell-effects.Item.${FIRE_SHIELD._id}` }))).toBe(false);
    expect(isShieldEffect({ type: "feat", slug: "spell-effect-shield" })).toBe(false);
    expect(isShieldEffect(null)).toBe(false);
  });
});

describe("onShieldEffectCreated (the createItem hook)", () => {
  it("creates the Barrier Shield effect on the caster with the Shield effect's duration, when the feat and the roll option are on", async () => {
    const a = makeActor("a", "A");
    const shield = addShieldEffect(a);
    await onShieldEffectCreated(shield, deps());
    expect(a.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [, [source]] = a.createEmbeddedDocuments.mock.calls[0];
    expect(source).toMatchObject({ name: "Barrier Shield", type: "effect" });
    expect(source.system.duration).toEqual(SHIELD.system.duration);
    expect(source.system.start).toEqual({ value: 1000, initiative: 12 });
    expect(source.system.rules).toEqual([]);
    expect(source.flags[MODULE][BARRIER_SHIELD_FLAG]).toBe(true);
    expect(source.flags[MODULE].shieldEffectId).toBe(shield.id);
    expect(barrierShieldActive(a)).toBe(true);
  });
  it.each([
    ["the roll option off", { option: false }],
    ["no feat", { feat: false }],
  ])("creates nothing with %s", async (_n, opts) => {
    const a = makeActor("a", "A", opts);
    await onShieldEffectCreated(addShieldEffect(a), deps());
    expect(a.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(barrierShieldActive(a)).toBe(false);
  });
  it("creates nothing for a drifted feat text, another shield effect, or a non-GM client", async () => {
    const drifted = makeActor("a", "A");
    [...drifted.items][0].system.description.value += " x";
    await onShieldEffectCreated(addShieldEffect(drifted), deps());
    expect(drifted.createEmbeddedDocuments).not.toHaveBeenCalled();
    const b = makeActor("b", "B");
    await onShieldEffectCreated(addShieldEffect(b, { source: FIRE_SHIELD, sourceId: null }), deps());
    await onShieldEffectCreated(addShieldEffect(b), deps({ isGm: () => false }));
    expect(b.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("does not rely on the effect's origin: one with no context at all still makes the barrier for its parent", async () => {
    const a = makeActor("a", "A");
    const shield = addShieldEffect(a);
    delete shield.system.context;
    await onShieldEffectCreated(shield, deps());
    expect(barrierShieldActive(a)).toBe(true);
  });
  it("reads a truthy roll option and the roll option list too", async () => {
    const a = makeActor("a", "A", { option: false });
    a.getRollOptions = () => [BARRIER_OPTION];
    await onShieldEffectCreated(addShieldEffect(a), deps());
    expect(barrierShieldActive(a)).toBe(true);
  });
  it("is idempotent: a second creation event for the same Shield effect adds no second barrier", async () => {
    const a = makeActor("a", "A");
    const shield = addShieldEffect(a);
    await onShieldEffectCreated(shield, deps());
    await onShieldEffectCreated(shield, deps());
    expect(a.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(barrierShieldEffectsOf(a)).toHaveLength(1);
  });
  it("a creation failure is logged, never thrown", async () => {
    const a = makeActor("a", "A");
    a.createEmbeddedDocuments.mockRejectedValue(new Error("nope"));
    await expect(onShieldEffectCreated(addShieldEffect(a), deps())).resolves.toBeUndefined();
  });
});

describe("takeCoverLevel with the barrier up (#3339's extraNearFeatures)", () => {
  it("a creature in the open with the barrier is offered Take Cover, standard, never greater from the barrier alone", async () => {
    const s = arena();
    expect(takeCoverLevel(s.hero, s.combat)).toBeNull();
    await onShieldEffectCreated(addShieldEffect(s.hero), deps());
    expect(barrierShieldFeature(s.hero)).toBe(true);
    expect(takeCoverLevel(s.hero, s.combat)).toBe("standard");
  });
  it("with real standard cover as well it is greater, as usual", async () => {
    const s = arena();
    await onShieldEffectCreated(addShieldEffect(s.hero), deps());
    const barrel = makeActor("cv", "Barrel", { type: "hazard", feat: false });
    token("barrel", 2, 3, barrel, 0).getFlag = (m, k) => (k === "coverItem" ? true : undefined);
    expect(takeCoverLevel(s.hero, s.combat)).toBe("greater");
  });
  it("prone keeps greater-prone; a creature already wearing an Effect: Cover is refused as before", async () => {
    const s = arena({ prone: true });
    await onShieldEffectCreated(addShieldEffect(s.hero), deps());
    expect(takeCoverLevel(s.hero, s.combat)).toBe("greater-prone");
    const t = arena();
    await onShieldEffectCreated(addShieldEffect(t.hero), deps());
    addCover(t.hero);
    expect(takeCoverLevel(t.hero, t.combat)).toBeNull();
  });
  it("without the barrier nothing changes: a Shield cast with the option off gives no Take Cover", async () => {
    const s = arena({ option: false });
    await onShieldEffectCreated(addShieldEffect(s.hero), deps());
    expect(barrierShieldFeature(s.hero)).toBe(false);
    expect(takeCoverLevel(s.hero, s.combat)).toBeNull();
  });
  it("another creature's barrier gives this one nothing: only the caster", async () => {
    const s = arena();
    const ally = makeActor("ally", "Seoni");
    s.add(token("tally", 6, 3, ally, 1));
    await onShieldEffectCreated(addShieldEffect(ally), deps());
    expect(takeCoverLevel(s.hero, s.combat)).toBeNull();
    expect(takeCoverLevel(ally, s.combat)).toBe("standard");
  });
});

describe("Take Cover while the barrier is up", () => {
  it("tags the cover it creates fromBarrierShield when the barrier is the only reason, and not otherwise", async () => {
    const s = arena();
    await onShieldEffectCreated(addShieldEffect(s.hero), deps());
    const result = await executeTakeCover(s.hc);
    expect(result.performed).toBe(true);
    const [cover] = takeCoverEffectsOf(s.hero);
    expect(cover.flags[MODULE][FROM_BARRIER_SHIELD_FLAG]).toBe(true);
    expect(cover.flags[MODULE].takeCover.level).toBe("standard");
    expect(barrierShieldCoverOf(s.hero)).toHaveLength(1);

    const t = arena();
    await onShieldEffectCreated(addShieldEffect(t.hero), deps());
    const barrel = makeActor("cv", "Barrel", { type: "hazard", feat: false });
    token("barrel", 2, 3, barrel, 0).getFlag = (m, k) => (k === "coverItem" ? true : undefined);
    expect((await executeTakeCover(t.hc)).performed).toBe(true);
    const [greater] = takeCoverEffectsOf(t.hero);
    expect(greater.flags[MODULE][FROM_BARRIER_SHIELD_FLAG]).toBeUndefined(); // the real cover stands without the barrier

    const u = arena({ prone: true });
    await onShieldEffectCreated(addShieldEffect(u.hero), deps());
    await executeTakeCover(u.hc);
    expect(barrierShieldCoverOf(u.hero)).toHaveLength(0);
  });
  it("a wall beside the creature already allowed Take Cover, so the cover is not the barrier's and stays when it ends", async () => {
    const s = arena();
    scene.walls.contents.push({ move: 20, door: 0, ds: 0, c: [3 * G, 4 * G, 6 * G, 4 * G] });
    await onShieldEffectCreated(addShieldEffect(s.hero), deps());
    expect((await executeTakeCover(s.hc)).performed).toBe(true);
    expect(takeCoverEffectsOf(s.hero)[0].flags[MODULE].takeCover.level).toBe("standard");
    expect(barrierShieldCoverOf(s.hero)).toHaveLength(0);
  });
  it("a creature with no barrier gets an untagged cover from a wall, as before", async () => {
    const s = arena();
    scene.walls.contents.push({ move: 20, door: 0, ds: 0, c: [3 * G, 4 * G, 6 * G, 4 * G] });
    expect((await executeTakeCover(s.hc)).performed).toBe(true);
    expect(barrierShieldCoverOf(s.hero)).toHaveLength(0);
  });
});

describe("the barrier ends with the Shield (the deleteItem hook)", () => {
  it("deleting the barrier deletes the cover tagged from it, and only that cover", async () => {
    const s = arena();
    await onShieldEffectCreated(addShieldEffect(s.hero), deps());
    await executeTakeCover(s.hc);
    const wallCover = addCover(s.hero, {}, "standard");
    wallCover.flags[MODULE] = { takeCover: { level: "standard", group: "other" } };
    const [barrier] = barrierShieldEffectsOf(s.hero);
    s.hero.items.delete(barrier);
    await onBarrierShieldDeleted(barrier, deps());
    expect(barrierShieldCoverOf(s.hero)).toHaveLength(0);
    expect([...s.hero.items].includes(wallCover)).toBe(true);
  });
  it("deleting the Shield effect deletes the barrier made from it (and its cover), not another Shield's barrier", async () => {
    const s = arena();
    const shield = addShieldEffect(s.hero);
    await onShieldEffectCreated(shield, deps());
    await executeTakeCover(s.hc);
    const otherBarrier = makeItem(s.hero, buildBarrierShieldEffect(addShieldEffect(s.hero), s.hero), { type: "effect", slug: "barrier-shield" });
    otherBarrier.flags[MODULE].shieldEffectId = "another";
    s.hero.items.add(otherBarrier);
    s.hero.items.delete(shield);
    await onBarrierShieldDeleted(shield, deps());
    expect(barrierShieldEffectsOf(s.hero).map((b) => b.flags[MODULE].shieldEffectId)).toEqual(["another"]);
    expect(barrierShieldCoverOf(s.hero)).toHaveLength(0);
  });
  it("with no cover tagged from it, nothing is deleted", async () => {
    const s = arena();
    await onShieldEffectCreated(addShieldEffect(s.hero), deps());
    const [barrier] = barrierShieldEffectsOf(s.hero);
    s.hero.items.delete(barrier);
    s.hero.deleteEmbeddedDocuments.mockClear();
    await onBarrierShieldDeleted(barrier, deps());
    expect(s.hero.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("an unrelated effect's deletion does nothing; a non-GM client does nothing", async () => {
    const s = arena();
    await onShieldEffectCreated(addShieldEffect(s.hero), deps());
    await executeTakeCover(s.hc);
    const [barrier] = barrierShieldEffectsOf(s.hero);
    await onBarrierShieldDeleted(makeItem(s.hero, COVER, { type: "effect", slug: "effect-cover" }), deps());
    await onBarrierShieldDeleted(barrier, deps({ isGm: () => false }));
    expect(barrierShieldCoverOf(s.hero)).toHaveLength(1);
  });
});

describe("Shield Block is withheld while the barrier is up (combat-leaves-4)", () => {
  const reactor = (items) => ({
    id: "pal", name: "pal", tokenId: "pal-t", isDefeated: false,
    token: { id: "pal-t", uuid: "Token.pal", x: 100, y: 0, width: 1, height: 1, disposition: 1 },
    getFlag: (_m, key) => (key === "agentControlled" ? true : undefined),
    actor: { id: "pal-a", uuid: "Actor.pal", type: "character", level: 5, items, itemTypes: { effect: items.filter((i) => i.type === "effect") }, conditions: [], hasCondition: () => false, attributes: { shield: { raised: true, hardness: 5, name: "Spell Effect: Shield" } }, system: { details: { level: { value: 5 } }, actions: [], attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } } },
  });
  const orc = { id: "orc", name: "orc", tokenId: "orc-t", isDefeated: false, token: { id: "orc-t", uuid: "Token.orc", x: 0, y: 0, width: 1, height: 1, disposition: -1 }, getFlag: () => undefined, actor: { id: "orc-a", type: "npc", items: [], attributes: {}, system: {} } };
  const combatOf = (list) => ({ id: "c", round: 1, turn: 0, started: true, combatants: Object.assign([...list], { get: (id) => list.find((c) => c.id === id) }), scene: { id: "s", grid: { size: G, distance: 5 }, tokens: [] }, getFlag: () => undefined });
  const shieldBlock = { type: "feat", name: "Shield Block", system: { actionType: { value: "reaction" }, rules: [] } };
  const barrier = (flagged = true) => ({ type: "effect", name: "Barrier Shield", slug: "barrier-shield", flags: { [MODULE]: flagged ? { [BARRIER_SHIELD_FLAG]: true } : {} } });
  const run = (items) => { const pal = reactor(items); return collectDefensiveReactionOptions(combatOf([orc, pal]), pal, orc, "damageIncoming", { incomingDamage: 9, damageTypes: ["slashing"] }); };
  it("is offered with a raised shield and no barrier", () => {
    expect(run([shieldBlock])).toHaveLength(1);
  });
  it("is refused while the Barrier Shield effect is up", () => {
    expect(run([shieldBlock, barrier()])).toHaveLength(0);
  });
  it("an unrelated effect named alike does not refuse it", () => {
    expect(run([shieldBlock, barrier(false)])).toHaveLength(1);
  });
});

describe("registerBarrierShieldHooks", () => {
  it("registers createItem and deleteItem, reading no game or socket at registration", () => {
    const on = vi.fn();
    const saved = globalThis.game;
    delete globalThis.game;
    registerBarrierShieldHooks({ on });
    globalThis.game = saved;
    expect(on.mock.calls.map((c) => c[0]).sort()).toEqual(["createItem", "deleteItem"]);
  });
  it("the handlers ignore Foundry's extra hook arguments", async () => {
    const handlers = {};
    registerBarrierShieldHooks({ on: (name, fn) => { handlers[name] = fn; } }, { deps: deps() });
    const a = makeActor("a", "A");
    await handlers.createItem(addShieldEffect(a), { some: "options" }, "userId");
    expect(barrierShieldActive(a)).toBe(true);
  });
});
