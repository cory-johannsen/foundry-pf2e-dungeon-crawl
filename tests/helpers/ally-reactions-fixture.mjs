// #2288: shared stubs for the Gunslinger ally-reaction tests (Instant Return, Fake Out, Redirecting Shot). The three feats are the
// REAL pf2e 8.7.2 pack items (tests/fixtures/gunslinger-ally-reactions-real.json); the firearms and ammunition are the live-shaped
// stubs of tests/helpers/firearm-fixture.mjs (real compendium weapon data); an attack message has the live shape
// `flags.pf2e.context { type: "attack-roll", action: "strike", options, outcome, dc }` with `rolls[0]` the d20 roll.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { ammoItem, liveWeapon } from "./firearm-fixture.mjs";

export { ammoItem, liveWeapon };
export const GRID = 100;
export const MODULE = "pf2e-dungeon-crawl";
export const FEATS = JSON.parse(readFileSync(new URL("../fixtures/gunslinger-ally-reactions-real.json", import.meta.url), "utf8")).feats;
export const featItem = (key) => ({ id: `feat-${key}`, name: FEATS[key].name, type: "feat", system: structuredClone(FEATS[key].system) });

/** Plain d20 faces for the Roll stub: `world.d20s.push(n)` queues the next "1d20" results. */
export function installWorld({ settings = {} } = {}) {
  const world = { d20s: [], chat: [], rolls: [], settings: { movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {}, ...settings } };
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s, mergeObject: (a, b) => Object.assign(a, b) } };
  globalThis.ChatMessage = {
    create: vi.fn(async (data) => { world.chat.push(data); return { id: `chat${world.chat.length}`, ...data }; }),
    getWhisperRecipients: () => [{ id: "gm1" }],
    getSpeaker: () => ({}),
  };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() {
      const face = world.d20s.shift() ?? 10;
      this.total = face;
      this.dice = [{ faces: 20, results: [{ result: face, active: true }] }];
      world.rolls.push(this.formula);
      return this;
    }
    async toMessage(data) { world.chat.push({ roll: this.formula, ...data }); }
  };
  globalThis.CONFIG = { Dice: { rolls: [] }, PF2E: {} };
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get(id) { return this.contents.find((m) => m.id === id) ?? null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; }, has: () => false },
    settings: { get: (_m, key) => world.settings[key] },
    actors: { party: { members: [] } },
    modules: { get: () => ({ version: "0" }) },
    time: { worldTime: 1000 },
    packs: { get: () => null },
    pf2e: { Modifier: class { constructor(data) { Object.assign(this, data); } } },
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  return world;
}

const d20Of = (face) => ({ dice: [{ faces: 20, results: [{ result: face, active: true }] }] });

/** An attack-roll chat message in the live shape. `ranged` adds the `ranged` roll option; `rank` the proficiency option. */
export function attackMessage({ id = null, total, natural, outcome, dc, ranged = true, strike = true, rank = 1 } = {}) {
  const options = [ranged ? "ranged" : "melee", ranged ? "item:ranged" : "item:melee", ...(strike ? ["action:strike", "self:action:slug:strike"] : ["action:cast-a-spell"]), `item:proficiency:rank:${rank}`];
  return {
    id: id ?? `atk${game.messages.contents.length}`,
    flags: { pf2e: { context: { type: "attack-roll", ...(strike ? { action: "strike" } : {}), outcome, dc: { value: dc }, options } } },
    rolls: [{ total, ...d20Of(natural) }],
  };
}

/**
 * A Strike action for `item` whose roll posts an attack message. `calls` records every roll() argument. A ranged firearm spends its
 * round unless `consumeAmmo: false` is passed (the system's own rule, pf2e 8.7.2 `variants[].roll`).
 */
export function scriptedStrike(item, { slug = item?.slug ?? "strike", total = 20, natural = 10, outcome = "success", dc = 15, ranged = true, strike = true, rank = 1, damageTotal = 7, modifierBonus = 8 } = {}) {
  const calls = [];
  const script = { total, natural, outcome, dc, rank };
  const action = {
    type: "strike",
    ready: true,
    slug,
    label: slug,
    item,
    totalModifier: modifierBonus,
    traits: [],
    calls,
    script,
    variants: [0, 1, 2].map(() => ({
      roll: vi.fn(async (args = {}) => {
        calls.push(args);
        const extra = (args.modifiers ?? []).reduce((n, m) => n + (Number(m.modifier) || 0), 0);
        const message = attackMessage({ total: script.total + extra, natural: script.natural, outcome: script.outcome, dc: script.dc, ranged, strike, rank: script.rank });
        game.messages.contents.push(message);
        if (item?.system?.ammo && args.consumeAmmo !== false) await item.consumeAmmo?.();
        return message.rolls[0];
      }),
    })),
    damage: vi.fn(async () => ({ total: damageTotal })),
    critical: vi.fn(async () => ({ total: damageTotal * 2 })),
  };
  return action;
}

/** A combatant. `strikes` fill `system.actions`; `weapons`/`ammo` the actor's item lists; flags back getFlag/setFlag on the actor. */
export function mk({ id, x = 0, y = 0, disposition = 1, type = "npc", agent = true, items = [], weapons = [], ammo = [], strikes = [], conditions = [], level = 10, name = null } = {}) {
  const flags = { agentControlled: agent };
  const held = new Set(conditions);
  const actorFlags = {};
  const applyDamageCalls = [];
  const actor = {
    id: `${id}-actor`, uuid: `Actor.${id}`, type, level, name: name ?? id,
    items: [...items, ...weapons, ...ammo],
    itemTypes: { weapon: weapons, ammo, feat: items.filter((i) => i.type === "feat"), action: [], effect: [] },
    hasCondition: (s) => held.has(s),
    attributes: {},
    skills: {},
    increaseCondition: vi.fn(async () => {}),
    applyDamage: vi.fn(async (args) => { applyDamageCalls.push(args); const hp = actor.system.attributes.hp; hp.value = Math.max(0, hp.value - (Number(args?.damage?.total) || 1)); }),
    createEmbeddedDocuments: vi.fn(async () => []),
    deleteEmbeddedDocuments: vi.fn(async () => []),
    getFlag: (_m, k) => actorFlags[k],
    setFlag: vi.fn(async (_m, k, v) => { actorFlags[k] = v; return v; }),
    flags: actorFlags,
    system: {
      details: { level: { value: level } }, actions: strikes, attributes: { hp: { value: 60, max: 60 } },
      traits: { size: { value: "med" } }, movement: { speeds: { land: { value: 25 } } },
    },
  };
  Object.defineProperty(actor, "conditions", { get: () => [...held].map((slug) => ({ slug })) });
  const token = { id: `${id}-token`, uuid: `Token.${id}`, x: x * GRID, y: y * GRID, width: 1, height: 1, disposition, update: vi.fn(), move: vi.fn() };
  return { id, name: id, tokenId: `${id}-token`, isDefeated: false, token, actor, getFlag: (_m, k) => flags[k], flags, applyDamageCalls };
}

/** A Combat over `list` (its turn order is the list order). Registers it with `game.combats`. */
export function combatOf(list, { round = 1, turn = 0, extraFlags = {} } = {}) {
  const flags = { dungeonSlot: 1, ...extraFlags };
  const combat = {
    id: "c1", round, turn, started: true,
    combatants: Object.assign([...list], { get: (id) => list.find((c) => c.id === id) }),
    turns: [...list],
    combatant: list[turn] ?? null,
    scene: { id: "s1", grid: { size: GRID, distance: 5 }, tokens: [], walls: { contents: [] }, regions: [] },
    getFlag: (_m, k) => flags[k],
    setFlag: async (_m, k, v) => { flags[k] = v; },
    flags,
  };
  game.combats.contents.push(combat);
  return combat;
}

/** A Gunslinger (a character) holding `weapons` with `ammo` in the pack and the named real feats; its Strike for each weapon is scripted. */
export function gunslinger({ id = "gun", x = 2, y = 0, disposition = 1, agent = true, feats = [], weapons = [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 })], stack = [ammoItem("rounds-flintlock-pistol", 5)], strikeScript = {}, conditions = [] } = {}) {
  const strikes = weapons.map((w) => scriptedStrike(w, strikeScript));
  const c = mk({ id, x, y, disposition, type: "character", agent, items: feats.map(featItem), weapons, ammo: stack, strikes, conditions });
  for (const s of stack) s.update = vi.fn(async (changes) => { if ("system.quantity" in changes) s.quantity = changes["system.quantity"]; });
  return c;
}
