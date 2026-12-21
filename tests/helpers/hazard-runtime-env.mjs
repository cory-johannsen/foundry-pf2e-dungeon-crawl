// #2311: the live-shaped Foundry stand-ins the hazard-reaction runtime tests share (scene, tokens, creatures, chat).
import { vi } from "vitest";
import { FakeCollection } from "./hazard-pack.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
// PF2e degreeOfSuccess: 0 critical failure .. 3 critical success.
export const DEGREE = { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 };

export function installGlobals({ partyMembers = [], gm = true } = {}) {
  const created = [];
  const damageRolls = [];
  const messages = [];
  globalThis.game = {
    user: { update: vi.fn(async () => {}), flags: {}, isGM: gm },
    users: { activeGM: { isSelf: gm } },
    messages: { contents: messages },
    scenes: new FakeCollection(),
    actors: { get: () => null, get party() { return { members: partyMembers }; } },
    combats: { contents: [] },
    combat: null,
    time: { worldTime: 0 },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
  };
  globalThis.ChatMessage = {
    create: vi.fn(async (m) => { created.push(m); }),
    getWhisperRecipients: vi.fn(() => ["gm-user"]),
    getSpeaker: vi.fn(() => ({ alias: "speaker" })),
  };
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
  class DamageRoll {
    constructor(formula) {
      this.formula = formula;
      this.total = 20;
      this.toMessage = vi.fn(async () => {});
      damageRolls.push(this);
    }
    async evaluate() { return this; }
    alter = vi.fn((multiplier, addend) => ({ altered: true, multiplier, addend, base: this }));
  }
  globalThis.CONFIG = { Dice: { rolls: [class Other {}, DamageRoll] }, RegionBehavior: { dataModels: { [`${MODULE_ID}.terrain`]: {} } } };
  return { created, damageRolls, messages };
}

export const whispers = (created) =>
  created.map((m) => {
    const sep = m.content.indexOf("|");
    return { key: m.content.slice(0, sep), data: JSON.parse(m.content.slice(sep + 1)), whisper: m.whisper };
  });

/** A creature (live shape: Statistic-like saves with `mod` and `roll`, Set statuses, condition items array). */
export function creature(id, name, { outcome = "failure", mods = { reflex: 5, fortitude: 5 }, conditions = [], modeOfBeing = "living", type = "character", statuses = [] } = {}) {
  const saves = {};
  for (const [slug, mod] of Object.entries(mods)) {
    saves[slug] = { mod, roll: vi.fn(async () => (outcome ? { degreeOfSuccess: DEGREE[outcome] } : undefined)) };
  }
  return {
    id,
    name,
    type,
    modeOfBeing,
    statuses: new Set(statuses),
    saves,
    traits: new Set(),
    system: { exploration: [] },
    items: [],
    itemTypes: { condition: conditions },
    isOfType: (t) => t === "creature" || t === type,
    applyDamage: vi.fn(async () => {}),
    increaseCondition: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async () => []),
    perception: { rank: 0 },
  };
}

/** A TokenDocument stand-in: pixel x/y, width/height in squares, flag accessors, an embedded `object`. */
export function tokenDoc(actor, gx, gy, { id = `tok-${actor.id}`, flags = {}, name = actor.name, hidden = false } = {}) {
  const store = { ...flags };
  const doc = {
    id,
    name,
    actor,
    x: gx * 100,
    y: gy * 100,
    width: 1,
    height: 1,
    hidden,
    elevation: 0,
    object: { id: `obj-${id}`, document: null },
    getFlag: (m, k) => (m === MODULE_ID ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { store[k] = v; }),
    update: vi.fn(async (u) => Object.assign(doc, u)),
    parent: null,
    flags: store,
  };
  doc.object.document = doc;
  return doc;
}

export function makeScene(tokens, { id = "scene1" } = {}) {
  const coll = new FakeCollection();
  const scene = {
    id,
    grid: { size: 100, distance: 5 },
    tokens: coll,
    walls: { contents: [] },
    regions: new FakeCollection(),
    createEmbeddedDocuments: vi.fn(async (_type, data) => data.map((d, i) => ({ id: `region${i}`, ...d }))),
  };
  for (const t of tokens) {
    t.parent = scene;
    coll.set(t.id, t);
  }
  globalThis.game.scenes.set(id, scene);
  return scene;
}

/** A hazard token: flagged trapHazard, its actor a live-shaped real pack hazard. */
export function hazardToken(hazardActor, gx, gy, { id = `htok-${hazardActor.id}`, flags = {} } = {}) {
  const t = tokenDoc(hazardActor, gx, gy, { id, flags: { trapHazard: true, ...flags }, hidden: false });
  hazardActor.token = t;
  return t;
}

/** A pf2e chat message card (live shape: plain flags object, options an Array, speaker ids, outcome camelCase). */
export function card({ type = "skill-check", outcome = "failure", options = [], sceneId = "scene1", tokenId, targetTokenUuid, statistic = "survival", actorId } = {}) {
  return {
    id: `msg-${Math.random().toString(36).slice(2)}`,
    flags: { pf2e: { context: { type, outcome, options, statistic, ...(targetTokenUuid ? { target: { token: targetTokenUuid, actor: "Actor.x" } } : {}) } } },
    speaker: { scene: sceneId, ...(actorId ? { actor: actorId } : {}), token: tokenId },
    rolls: [{ total: 10 }],
  };
}
