import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { descriptionHash, matchProseEntry, validateProseEntry, validateProseTable } from "../scripts/npc-prose-table.mjs";
import { validateFireTable, fireEntryFor } from "../scripts/npc-fire-abilities.mjs";
import {
  fireSourcesOnScene, fireSourcesInEmanation, fireControllerOf, setFireController, extinguish,
} from "../scripts/fire-sources.mjs";
import { parseCounteractStats } from "../scripts/counteract.mjs";
import { fireTakenFromEnemy, fireSideOf } from "../scripts/npc-counteract-targets.mjs";
import { takeSpellControl } from "../scripts/spells-in-play-turn.mjs";
import { recordOf } from "../scripts/spells-in-play.mjs";
import { spellAreaRegion, installCaster } from "./helpers/reaction-wiring-stubs.mjs";

// #1978: Manipulate Flames (Red Dragon, Ancient, both variants): a counteract (rank 10, +32, read from the item's
// own text) against a magical fire within 100 ft; a success ends an enemy's fire or takes an unowned one under control.
const MID = "pf2e-dungeon-crawl";
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const shipped = table.find((e) => e.key === "manipulate-flames|red-dragon-ancient");
const realItem = (file, name = "Manipulate Flames") => JSON.parse(readFileSync(`${PACKS}/${file}.json`, "utf8")).items.find((i) => i.name === name);

const HTML = "<p>The red dragon attempts to take control of a magical fire or a fire spell within 100 feet.</p><p>If it succeeds at a counteract check (counteract rank 10, counteract modifier +32), the original caster loses control.</p>";
// The entry as shipped, hashed against the test text (the shipped hash is pinned to the real pack text below).
const entryFor = (html = HTML) => ({ ...structuredClone(shipped), fixture: { name: "Manipulate Flames", cost: 1, descriptionHash: descriptionHash(html) } });

const fire = (over = {}) => ({ id: "spell:s1", kind: "spellFire", magical: true, spellRank: 5, casterDc: 30, lit: true, position: { x: 800, y: 500 }, width: 1, height: 1, __ft: 80, ...over });
const enemyFire = fire({ casterActorUuid: "Actor.mage1" });

function setup({ near = [], controllers = {}, allies = [{ actor: { uuid: "Actor.ally1" } }], rng, html = HTML, actions = 1 } = {}) {
  const item = { id: "i1", name: "Manipulate Flames", system: { description: { value: html }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
  const actor = { name: "Red Dragon", uuid: "Actor.dragon1", type: "npc", level: 19, system: { details: { level: { value: 19 } } }, getFlag: () => undefined, items: new Map(), itemTypes: { effect: [] } };
  const combatant = { id: "c1", name: "Red Dragon", actor, token: { id: "dragonTok" } };
  const combat = { round: 4, scene: { id: "sc1" } };
  const deps = {
    table: [entryFor(html)],
    actorActionItems: () => [item],
    actionItemSlug: () => "manipulate-flames",
    isAbilityRecharged: () => true,
    fireSourcesNear: vi.fn((_c, feet) => near.filter((s) => (s.__ft ?? 0) <= feet)),
    alliesOf: vi.fn(() => allies),
    fireControllerOf: vi.fn((_combat, source) => controllers[source.id] ?? null),
    setFireController: vi.fn(async () => {}),
    extinguishFire: vi.fn(async () => ({ extinguished: true })),
    whisperGm: vi.fn(async () => {}),
    rng,
  };
  return { item, actor, combatant, combat, deps, actions };
}
const vocab = (s) => buildNpcProseVocabulary(s.combat, s.combatant, s.actions, s.deps);
const cand = (source, outcome = "end") => ({ type: "npcSelf", family: "prose", itemId: "i1", entryKey: "manipulate-flames|red-dragon-ancient", mode: "on", fireId: source.id, outcome, cost: 1 });
const run = (s, source, outcome) => executeNpcProseCandidate(s.combat, s.combatant, cand(source, outcome), s.deps);

describe("Manipulate Flames entry", () => {
  it("is shipped, valid and pinned to the real red dragon text", () => {
    expect(shipped).toBeTruthy();
    expect(validateProseEntry(shipped)).toEqual([]);
    expect(shipped.name).toBe("Manipulate Flames");
    expect(shipped.cost).toBe(1);
    expect(shipped.fixture).toEqual({ name: "Manipulate Flames", cost: 1, descriptionHash: "1ab8752a6e971f" });
    expect(shipped.steps).toEqual([{ op: "counteractFire", radiusFeet: 100 }]);
    expect(shipped.limitations.join(" ")).toMatch(/2346/);
  });
  it("hashes both real red dragon items (pf2e 8.7.2) and carries the real source book", () => {
    for (const file of ["pathfinder-bestiary/red-dragon-ancient", "pathfinder-bestiary/red-dragon-ancient-spellcaster"]) {
      const item = realItem(file);
      expect(descriptionHash(item.system.description.value)).toBe(shipped.fixture.descriptionHash);
      expect(item.system.actions.value).toBe(1);
      expect(matchProseEntry(table, item).entry?.key).toBe(shipped.key);
    }
    expect(shipped.source).toBe("pathfinder-bestiary");
  });
  it("the counteract numbers are in the real text: rank 10 and +32, and the entry types neither", () => {
    expect(parseCounteractStats(realItem("pathfinder-bestiary/red-dragon-ancient").system.description.value)).toEqual({ rank: 10, modifier: 32 });
    expect(JSON.stringify(shipped.steps)).not.toMatch(/32|"rank"|"modifier"/);
  });
  it("the Ravener's Manipulate Flames is not matched by this entry and still classifies as foeAreaDamage", () => {
    const slice = load("tests/fixtures/npc-fire-abilities-slice.json").entries.find((e) => e.name === "Manipulate Flames");
    expect(slice.item.name).toBe("Manipulate Flames");
    expect(descriptionHash(slice.item.system.description.value)).toBe("10f62a0360895e");
    expect(matchProseEntry(table, slice.item)).toEqual({ entry: null, stale: expect.objectContaining({ key: shipped.key }) });
    expect(fireEntryFor(slice.item, validateFireTable(load("data/npc-fire-abilities.json")).entries)).toMatchObject({ family: "foeAreaDamage" });
  });
  it("a changed text drops the entry (hash drift)", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup({ near: [enemyFire] });
    s.item.system.description.value = HTML + "<p>edited</p>";
    expect(vocab(s)).toEqual([]);
  });
  it("a bad step is dropped by the validator", () => {
    const bad = structuredClone(shipped);
    bad.steps[0].radiusFeet = 0;
    expect(validateProseTable([bad]).entries).toEqual([]);
  });
});

describe("Manipulate Flames candidates", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
  it("offers a magical fire 80 ft away with both numbers and an enemy caster as an end", () => {
    const s = setup({ near: [enemyFire] });
    const out = vocab(s);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: "npcSelf", family: "prose", cost: 1, entryKey: "manipulate-flames|red-dragon-ancient", mode: "on", fireId: "spell:s1", outcome: "end", point: { x: 800, y: 500 } });
    expect(s.deps.fireSourcesNear).toHaveBeenCalledWith(s.combatant, 100);
  });
  it("offers the same fire with no recorded caster as a control", () => {
    expect(vocab(setup({ near: [fire()] }))[0]).toMatchObject({ outcome: "control", fireId: "spell:s1" });
  });
  it("does not offer: no DC, no rank, 110 ft, unlit, non-magical, an ally's fire, a fire this dragon controls", () => {
    const near = [
      fire({ id: "a", casterDc: undefined }), fire({ id: "b", spellRank: undefined }), fire({ id: "c", __ft: 110 }),
      fire({ id: "d", lit: false }), fire({ id: "e", magical: false }), fire({ id: "f", casterActorUuid: "Actor.ally1" }),
      fire({ id: "g", casterActorUuid: "Actor.dragon1" }), fire({ id: "h", casterActorUuid: "Actor.mage1" }),
    ];
    const controllers = { h: { controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1", since: 1 } };
    const out = vocab(setup({ near, controllers }));
    expect(out).toEqual([]);
  });
  it("is offered once per fire, and not without an action", () => {
    expect(vocab(setup({ near: [enemyFire, fire({ id: "spell:s2" })] }))).toHaveLength(2);
    expect(vocab(setup({ near: [enemyFire], actions: 0 }))).toEqual([]);
  });
  it("is hidden when the deps cannot see fires or allies", () => {
    for (const dep of ["fireSourcesNear", "alliesOf"]) {
      const s = setup({ near: [enemyFire] });
      delete s.deps[dep];
      expect(vocab(s)).toEqual([]);
    }
  });
  it("a Foundry Collection of allies (iterates values, no array methods) is read like an array", () => {
    class FoundryCollection extends Map {
      constructor(docs) { super(docs.map((d) => [d.id, d])); }
      [Symbol.iterator]() { return this.values(); }
    }
    const allies = new FoundryCollection([{ id: "k1", actor: { uuid: "Actor.mage1" } }]);
    expect(vocab(setup({ near: [enemyFire], allies }))).toEqual([]);
  });
});

describe("Manipulate Flames execution", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());
  const win = () => 0.5; // roll 11 + 32 = 43 vs DC 30: critical success
  const lose = (over = {}) => ({ near: [fire({ casterDc: 50, ...over })], rng: () => 0 }); // 1 + 32 = 33 vs DC 50: critical failure

  it("a success on an enemy's fire extinguishes it, records no controller and whispers nothing", async () => {
    const s = setup({ near: [enemyFire], rng: win });
    const res = await run(s, enemyFire, "end");
    expect(res.performed).toBe(true);
    expect(s.deps.extinguishFire).toHaveBeenCalledWith(expect.objectContaining({ id: "spell:s1" }));
    expect(s.deps.setFireController).not.toHaveBeenCalled();
    expect(s.deps.whisperGm).not.toHaveBeenCalled();
    expect(s.item.toMessage).toHaveBeenCalled();
  });
  it("a success on an unowned fire records the dragon as controller and whispers the GM once", async () => {
    const source = fire();
    const s = setup({ near: [source], rng: win });
    const res = await run(s, source, "control");
    expect(res.performed).toBe(true);
    expect(s.deps.extinguishFire).not.toHaveBeenCalled();
    expect(s.deps.setFireController).toHaveBeenCalledTimes(1);
    expect(s.deps.setFireController).toHaveBeenCalledWith(s.combat.scene, "spell:s1", { controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1", since: 4 });
    expect(s.deps.whisperGm).toHaveBeenCalledTimes(1);
    expect(s.deps.whisperGm.mock.calls[0][0]).toBe("Red Dragon now controls spellFire (it counts as Sustaining the spell)");
  });
  it("the outcome follows the live fire, not the stale candidate: an owned fire is ended even if the candidate said control", async () => {
    const s = setup({ near: [enemyFire], rng: win });
    await run(s, enemyFire, "control");
    expect(s.deps.extinguishFire).toHaveBeenCalled();
    expect(s.deps.setFireController).not.toHaveBeenCalled();
  });
  it("a failure changes nothing, records nothing, spends the action and reports the roll", async () => {
    for (const outcome of ["end", "control"]) {
      const l = lose(outcome === "end" ? { casterActorUuid: "Actor.mage1" } : {});
      const s = setup({ ...l });
      const res = await run(s, l.near[0], outcome);
      expect(res.performed).toBe(true);
      expect(s.deps.extinguishFire).not.toHaveBeenCalled();
      expect(s.deps.setFireController).not.toHaveBeenCalled();
      expect(s.deps.whisperGm).not.toHaveBeenCalled();
      expect(s.item.toMessage).toHaveBeenCalled();
      expect(res.gmNote).toMatch(/counteract 33 vs DC 50/);
    }
  });
  it("rolls rank 10 and +32 from the text: a success at +32 beats a rank-5 fire, a text with +2 does not", async () => {
    const source = fire({ casterActorUuid: "Actor.mage1" });
    const real = setup({ near: [source], rng: win });
    expect((await run(real, source, "end")).gmNote ?? "").toMatch(/counteract 43 vs DC 30/);
    const weak = "<p>It attempts a counteract check (counteract rank 10, counteract modifier +2).</p>";
    const s = setup({ near: [source], rng: win, html: weak });
    const res = await run(s, source, "end");
    expect(res.gmNote).toMatch(/counteract 13 vs DC 30/);
    expect(s.deps.extinguishFire).not.toHaveBeenCalled();
  });
  it("the rank is parsed too: the same total counteracts a rank-6 fire at rank 10 and not at rank 2", async () => {
    const source = fire({ spellRank: 6, casterActorUuid: "Actor.mage1" });
    const high = setup({ near: [source], rng: win });
    await run(high, source, "end");
    expect(high.deps.extinguishFire).toHaveBeenCalled();
    const low = setup({ near: [source], rng: win, html: HTML.replace("rank 10", "rank 2") });
    await run(low, source, "end");
    expect(low.deps.extinguishFire).not.toHaveBeenCalled();
  });
  it("a text with no counteract numbers aborts unspent rather than inventing them", async () => {
    const source = fire({ casterActorUuid: "Actor.mage1" });
    const s = setup({ near: [source], rng: win, html: "<p>The dragon attempts to take control of a magical fire.</p>" });
    expect(await run(s, source, "end")).toEqual({ performed: false });
    expect(s.deps.extinguishFire).not.toHaveBeenCalled();
  });
  it("a fire that is gone, out of range, unlit, unresolvable, an ally's or already controlled aborts unspent", async () => {
    const controlled = fire({ id: "spell:c", casterActorUuid: "Actor.mage1" });
    const cases = [
      { near: [] },
      { near: [{ ...enemyFire, __ft: 120 }] },
      { near: [{ ...enemyFire, lit: false }] },
      { near: [{ ...enemyFire, casterDc: undefined }] },
      { near: [{ ...enemyFire, casterActorUuid: "Actor.ally1" }] },
      { near: [controlled], controllers: { "spell:c": { controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1", since: 1 } } },
    ];
    for (const c of cases) {
      const s = setup({ ...c, rng: win });
      expect(await run(s, c.near[0] ?? enemyFire, "end")).toEqual({ performed: false });
      expect(s.item.toMessage).not.toHaveBeenCalled();
      expect(s.deps.extinguishFire).not.toHaveBeenCalled();
    }
  });
  it("an extinguish that does not take leaves a GM note", async () => {
    const s = setup({ near: [enemyFire], rng: win });
    s.deps.extinguishFire.mockResolvedValue({ extinguished: false, note: "the fire's Region is gone" });
    const res = await run(s, enemyFire, "end");
    expect(res.gmNote).toMatch(/Region is gone/);
  });
  it("a controller write that fails is reported, and the GM is not told the dragon controls it", async () => {
    const source = fire();
    const s = setup({ near: [source], rng: win });
    s.deps.setFireController.mockRejectedValueOnce(new Error("locked"));
    const res = await run(s, source, "control");
    expect(res.performed).toBe(true);
    expect(s.deps.whisperGm).not.toHaveBeenCalled();
    expect(res.gmNote).toMatch(/locked/);
  });
});

describe("taking control goes through the spell-in-play record (#2346)", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());
  const win = () => 0.5;
  const side = { sideActorUuids: ["Actor.dragon1", "Actor.ally1"], tokenId: "dragonTok" };

  it("fireTakenFromEnemy: true when the previous owner (recorded controller, else recorded caster) is not on the taker's side", () => {
    expect(fireTakenFromEnemy(fire({ casterActorUuid: "Actor.mage1" }), null, side)).toBe(true);
    expect(fireTakenFromEnemy(fire({ casterActorUuid: "Actor.ally1" }), { controllerActorUuid: "Actor.mage1" }, side)).toBe(true);
    expect(fireTakenFromEnemy(fire({ casterActorUuid: "Actor.mage1" }), { controllerActorUuid: "Actor.ally1" }, side)).toBe(false);
  });
  it("fireTakenFromEnemy: false for an unowned fire and for one on the taker's own side", () => {
    expect(fireTakenFromEnemy(fire(), null, side)).toBe(false);
    expect(fireTakenFromEnemy(fire({ casterActorUuid: "Actor.dragon1" }), null, side)).toBe(false);
    expect(fireTakenFromEnemy(fire(), {}, side)).toBe(false);
  });
  it("control calls deps.transferControl once with the combat, the source, the dragon and takenFromEnemy, and not the legacy dep", async () => {
    const source = fire();
    const s = setup({ near: [source], rng: win });
    s.deps.transferControl = vi.fn(async () => {});
    const res = await run(s, source, "control");
    expect(res.performed).toBe(true);
    expect(s.deps.transferControl).toHaveBeenCalledTimes(1);
    expect(s.deps.transferControl).toHaveBeenCalledWith(s.combat, expect.objectContaining({ id: "spell:s1" }), s.combatant, { takenFromEnemy: false });
    expect(s.deps.setFireController).not.toHaveBeenCalled();
    expect(s.deps.whisperGm).toHaveBeenCalledTimes(1);
  });
  it("an ended fire (an enemy's) never calls transferControl", async () => {
    const s = setup({ near: [enemyFire], rng: win });
    s.deps.transferControl = vi.fn(async () => {});
    await run(s, enemyFire, "end");
    expect(s.deps.transferControl).not.toHaveBeenCalled();
  });
  it("a failed transferControl is reported like a failed write: the GM is not told the dragon controls it", async () => {
    const source = fire();
    const s = setup({ near: [source], rng: win });
    s.deps.transferControl = vi.fn(async () => { throw new Error("locked"); });
    const res = await run(s, source, "control");
    expect(res.performed).toBe(true);
    expect(s.deps.whisperGm).not.toHaveBeenCalled();
    expect(res.gmNote).toMatch(/locked/);
  });
  it("the real dependency writes the record: controller, the round it counts as sustained, until the end of the dragon's next turn", async () => {
    const source = fire({ id: "token:bz", kind: "brazier" });
    const s = setup({ near: [source], rng: win });
    const { makeScene } = await import("./helpers/spells-in-play-scene.mjs");
    const scene = makeScene();
    const other = { id: "c2", name: "Goblin", actor: { uuid: "Actor.gob1" }, token: { id: "gobTok" } };
    s.combat = { id: "cb", round: 4, turn: 0, scene, turns: [s.combatant, other], combatants: [s.combatant, other] };
    s.deps.transferControl = takeSpellControl;
    s.deps.fireControllerOf = (combat, src) => fireControllerOf(combat.scene, src.id);
    await run(s, source, "control");
    expect(recordOf(scene, "token:bz")).toMatchObject({
      controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1", sustainedRound: 4, until: { round: 5, turn: 1 }, takenFromEnemy: false, since: 4,
    });
    expect(fireControllerOf(scene, "token:bz")).toEqual({ controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1", since: 4 });
  });
});

describe("Manipulate Flames with the live registry shapes", () => {
  // The registry as the module builds it from a live scene: a placed fire spell Region whose origin.actor is an
  // actor uuid string (PF2e writes item.actor.uuid, so an unlinked token's caster is "Scene.<id>.Token.<id>.Actor.<id>"),
  // a tagged token read through getFlag only, and a Foundry-style scene whose setFlag merges and whose getFlag is read.
  class FoundryCollection extends Map {
    constructor(docs) { super(docs.map((d) => [d.id, d])); }
    [Symbol.iterator]() { return this.values(); }
  }
  const region = () => {
    const r = spellAreaRegion({ id: "reg1", name: "Wall of Fire", slug: "wall-of-fire", traits: ["fire", "manipulate"], actor: "Actor.caster1", castRank: 4, x0: 8, y0: 5, x1: 8, y1: 5 });
    r.bounds = { x: 800, y: 500, width: 100, height: 100 };
    return r;
  };
  const brazier = { id: "bz", x: 900, y: 500, width: 1, height: 1, flags: {}, getFlag: (m, k) => (m === MID && k === "fireSource" ? { kind: "brazier", magical: true, spellRank: 3, casterDc: 28 } : undefined), light: { dim: 0, bright: 0 } };
  function liveScene() {
    const flags = {};
    const scene = {
      id: "sc1", grid: { size: 100, distance: 5 }, tokens: new FoundryCollection([brazier]), tiles: new FoundryCollection([]), regions: new FoundryCollection([region()]),
      getFlag: (m, k) => flags[m]?.[k],
      setFlag: vi.fn(async (m, k, v) => { flags[m] = { ...(flags[m] ?? {}), [k]: { ...(flags[m]?.[k] ?? {}), ...v } }; }),
      update: vi.fn(async () => {}),
      deleteEmbeddedDocuments: vi.fn(async () => {}),
    };
    return scene;
  }
  const within = (scene) => (_c, feet) => fireSourcesInEmanation(fireSourcesOnScene(scene), { x: 500, y: 500, width: 1, height: 1 }, feet, { gridSize: 100, gridDistanceFt: 5 });

  beforeEach(() => {
    installCaster({ dc: 30 });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("a Region fire is an end (its caster is read from origin.actor), a getFlag-tagged brazier a control", () => {
    const scene = liveScene();
    const s = setup({});
    s.combat.scene = scene;
    s.deps.fireSourcesNear = vi.fn(within(scene));
    s.deps.fireControllerOf = (combat, source) => fireControllerOf(combat.scene, source.id);
    const out = vocab(s);
    expect(out.map((c) => [c.fireId, c.outcome])).toEqual(expect.arrayContaining([["region:reg1", "end"], ["token:bz", "control"]]));
    expect(out).toHaveLength(2);
  });
  it("a Region fire whose caster is on the dragon's side (an unlinked token actor uuid) is not offered", () => {
    const scene = liveScene();
    scene.regions.get("reg1").flags.pf2e.origin.actor = "Scene.sc1.Token.ally9.Actor.ally9";
    const s = setup({ allies: [{ actor: { uuid: "Scene.sc1.Token.ally9.Actor.ally9" } }] });
    s.combat.scene = scene;
    s.deps.fireSourcesNear = vi.fn(within(scene));
    s.deps.fireControllerOf = (combat, source) => fireControllerOf(combat.scene, source.id);
    expect(vocab(s).map((c) => c.fireId)).toEqual(["token:bz"]);
  });
  it("taking control writes the scene flag; the next vocabulary no longer offers that fire; extinguishing it later clears the record", async () => {
    const scene = liveScene();
    const s = setup({ rng: () => 0.5 });
    s.combat.scene = scene;
    s.deps.fireSourcesNear = vi.fn(within(scene));
    s.deps.fireControllerOf = (combat, source) => fireControllerOf(combat.scene, source.id);
    s.deps.transferControl = takeSpellControl;
    const bz = vocab(s).find((c) => c.fireId === "token:bz");
    expect((await executeNpcProseCandidate(s.combat, s.combatant, bz, s.deps)).performed).toBe(true);
    expect(fireControllerOf(scene, "token:bz")).toEqual({ controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1", since: 4 });
    expect(vocab(s).map((c) => c.fireId)).toEqual(["region:reg1"]);
    scene.update.mockClear();
    const [source] = fireSourcesOnScene(scene).filter((f) => f.id === "region:reg1");
    await setFireController(scene, source.id, { controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1", since: 5 });
    expect((await extinguish(scene, source)).extinguished).toBe(true);
    expect(scene.update).toHaveBeenCalledWith({ [`flags.${MID}.spellsInPlay.-=region:reg1`]: null });
  });
});
