// #1991: shared fixtures for the AI Wall of Fire tests: the real pf2e 8.7.2 spell (tests/fixtures/wall-of-fire-real.json) in the compendium
// shape and in a live shape (a Set beside the traits Array, a spell Collection, a Foundry 14 Region document: `shapes` an Array of
// shape data with a flat `points` array, `behaviors` a Collection, `getFlag`, and an `update` that MERGES like a live Document update).
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { liveUpdate } from "./live-region-update.mjs";
import { pointInPolygon } from "../../scripts/prose-zones.mjs";
import { validateWallTable } from "../../scripts/wall-of-fire.mjs";
import { makeCombatant, makeCombat, G } from "./feat-execution-fixture.mjs";

export { G };
export const MODULE = "pf2e-dungeon-crawl";
const PACK = JSON.parse(readFileSync(new URL("../fixtures/wall-of-fire-real.json", import.meta.url), "utf8"));
export const WALL_TABLE = validateWallTable(JSON.parse(readFileSync(new URL("../../data/npc-wall-of-fire-table.json", import.meta.url), "utf8"))).entries;

/** A Foundry Collection stand-in: array-like with `.contents`, `.get`, `.find`, `.filter`, `.some`. */
export class Collection extends Array {
  get contents() { return [...this]; }
  get(id) { return this.find((x) => x.id === id); }
}

/** The real Wall of Fire. `live` adds what a live spell carries beside the compendium fields (a Set of traits, `rank`, `getOriginData`). */
export function realWallSpell({ live = false, rank = 4, id = "wf1", over = {} } = {}) {
  const system = structuredClone(PACK.system);
  const spell = {
    id, name: PACK.name, slug: "wall-of-fire", type: "spell", rank, system,
    getOriginData: () => ({ actor: "Actor.caster", uuid: `Actor.caster.Item.${id}`, type: "spell", rollOptions: ["origin:item:slug:wall-of-fire"], castRank: rank, variant: null }),
    ...over,
  };
  if (live) { spell.traits = new Set(system.traits.value); system.location = { value: "e1", heightenedLevel: rank > 4 ? rank : undefined }; }
  return spell;
}

/** A live-shaped Region document built from creation data. */
export function regionDoc(id, data, scene) {
  const doc = { id, name: data.name, shapes: structuredClone(data.shapes), behaviors: new Collection(), elevation: { bottom: null, top: null }, flags: structuredClone(data.flags), parent: scene };
  const poly = () => { const pts = doc.shapes[0].points; return Array.from({ length: pts.length / 2 }, (_, i) => ({ x: pts[2 * i], y: pts[2 * i + 1] })); };
  doc.getFlag = (scope, key) => doc.flags?.[scope]?.[key];
  doc.update = vi.fn(async (changes) => { liveUpdate(doc, changes); });
  doc.testPoint = ({ x, y }) => pointInPolygon({ x, y }, poly());
  const xs = () => poly().map((p) => p.x);
  const ys = () => poly().map((p) => p.y);
  Object.defineProperty(doc, "bounds", { get: () => ({ x: Math.min(...xs()), y: Math.min(...ys()), width: Math.max(...xs()) - Math.min(...xs()), height: Math.max(...ys()) - Math.min(...ys()) }) });
  return doc;
}

/** Gives `scene` a live-shaped Region collection with create/delete that store and remove Region documents. */
export function installRegions(scene, { rejectCreate = false } = {}) {
  const regions = new Collection();
  scene.regions = regions;
  scene.createEmbeddedDocuments = vi.fn(async (type, docs) => {
    if (type === "MeasuredTemplate") return docs.map((d, i) => ({ id: `mt${i}` }));
    if (rejectCreate) throw new Error("permission denied");
    return docs.map((d) => { const r = regionDoc(`reg${regions.length + 1}`, d, scene); regions.push(r); return r; });
  });
  scene.deleteEmbeddedDocuments = vi.fn(async (type, ids) => { if (type === "Region") for (const id of ids) { const i = regions.findIndex((r) => r.id === id); if (i >= 0) regions.splice(i, 1); } });
  return regions;
}

/** A combatant with a damage-recording actor at square (gx, gy). */
export function creature(id, gx, gy, disposition, { elevation = 0, defeated = false } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition });
  c.token.elevation = elevation;
  c.token.id = id;
  c.tokenId = id;
  c.isDefeated = defeated;
  c.actor.applyDamage = vi.fn(async () => {});
  c.actor.saves = {};
  return c;
}

/** An innate entry holding `spell`, cast through `cast`. */
export function innateEntry(spell, cast = vi.fn(async () => {})) {
  return { id: "e1", tradition: "arcane", system: { prepared: { value: "innate" } }, statistic: { dc: { value: 24 } }, cast, spells: new Collection(spell) };
}

/**
 * A fight: `caster` at (5,5) (an NPC with the spell), `enemies` and `allies` as [id, gx, gy] lists. The scene is 30 x 15 squares and holds a live-shaped Region collection.
 * Returns the pieces; `combat.combatants` is the caster first.
 */
export function wallWorld({ enemies = [["e1", 9, 4], ["e2", 9, 6]], allies = [], spell = realWallSpell(), casterAt = [5, 5], actionsRemaining = 3, live = false, picks = [] } = {}) {
  const caster = creature("caster", casterAt[0], casterAt[1], -1);
  const entry = innateEntry(spell);
  caster.actor.spellcasting = live ? Object.assign(new Collection(entry), {}) : { contents: [entry] };
  caster.actor.level = 9;
  const foes = enemies.map(([id, gx, gy, opts]) => creature(id, gx, gy, 1, opts));
  const friends = allies.map(([id, gx, gy, opts]) => creature(id, gx, gy, -1, opts));
  const combat = makeCombat(caster, [...foes, ...friends], { picks, actionsRemaining, width: 30 });
  combat.scene.height = 15 * G;
  combat.turns = [caster, ...foes, ...friends];
  combat.getCombatant = (id) => combat.combatants.find((c) => c.id === id);
  combat.combatants.get = combat.getCombatant;
  for (const c of combat.combatants) { c.parent = combat; c.combat = combat; }
  const regions = installRegions(combat.scene);
  return { combat, caster, entry, foes, friends, regions, scene: combat.scene, spell };
}

/** The core the executors take, every collaborator a mock a test can override. */
export function wallCore(w, over = {}) {
  return {
    castSpellEntry: vi.fn(async (c, entry, spell, opts) => entry.cast(spell, opts)),
    isActiveGm: () => true,
    isModuleCombat: () => true,
    hasLineOfSight: () => true,
    gmCard: vi.fn(async () => {}),
    worldTime: () => 1000,
    opponentsOf: (combat, me) => combat.combatants.filter((c) => c.id !== me.id && !c.isDefeated && c.token.disposition !== me.token.disposition),
    alliesOf: (combat, me) => combat.combatants.filter((c) => c.id !== me.id && !c.isDefeated && c.token.disposition === me.token.disposition),
    rollDamage: vi.fn(async (formula) => ({ formula, total: 14 })),
    applyBasicSaveDamage: vi.fn(async () => {}),
    chatLine: vi.fn(async () => {}),
    ...over,
  };
}
