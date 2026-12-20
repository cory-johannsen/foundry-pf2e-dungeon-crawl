// #2919: shared fixtures for the Elemental Blast reaction tests.
// Live shapes (read-only, module v0.134.358, 23 real blast messages): the stored attack message's `flags.pf2e.context.options` is an
// ARRAY holding `ranged`|`melee`, `action:elemental-blast`, the element and the damage type as plain options; `context.action` is
// "elemental-blast"; `context.identifier` is `<element>.<damageType>.<melee|ranged>.<cost>`; `dc` is `{ scope, slug: "ac", value }`;
// `outcome` is a degree slug; `rolls[0].total` the attack total. UNVERIFIED LIVE: a physical-damage (earth bludgeoning) blast message,
// and the Set shape (the pre-roll check context may hold a Set; the stored message does not).
import { vi } from "vitest";

export const GRID = 100;

export function installStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { calls: [], create: async (d) => { ChatMessage.calls.push(d); return d; }, getWhisperRecipients: () => [] };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } } },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get: () => null },
    combats: { contents: [], get: () => null },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    actors: { party: { members: [] } },
    packs: { get: () => null },
    pf2e: { Modifier: class {} },
  };
}

export const reactionItem = (name) => ({ type: "action", name, system: { actionType: { value: "reaction" }, rules: [] } });

export function mk({ id, x = 1000, y = 1000, disposition, type = "npc", items = [], agent = true, extraActor = {} }) {
  const flags = { agentControlled: agent };
  const actor = {
    id: `${id}-actor`, uuid: `Actor.${id}`, type, level: 10, items, itemTypes: { weapon: [] },
    hasCondition: () => false, attributes: {}, conditions: [],
    system: { details: { level: { value: 10 } }, actions: [], attributes: { hp: { value: 60 } }, movement: { speeds: { land: { value: 25 } } } },
    ...extraActor,
  };
  const token = { id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition, update: vi.fn(), object: { id: `${id}-obj` } };
  return { id, name: id, tokenId: `${id}-token`, isDefeated: false, token, actor, getFlag: (_m, k) => flags[k] };
}

export function combatOf(list) {
  const flags = { dungeonSlot: 1 };
  return {
    id: "c1", round: 1, turn: 0, started: true,
    combatants: Object.assign([...list], { get: (id) => list.find((c) => c.id === id) }),
    scene: { id: "s1", grid: { size: GRID, distance: 5 }, tokens: [], walls: { contents: [] }, regions: [] },
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; }, flags,
  };
}

/** The live-shaped blast attack message. `options` as an Array (the stored shape) or a Set (`asSet`). */
export function blastMessage({ element = "earth", damageType = "bludgeoning", melee = false, cost = 1, outcome = "success", total = 16, dc = 15, asSet = false, id = "blast1" } = {}) {
  const f = melee ? "melee" : "ranged";
  const options = ["action:cost:1", "action:elemental-blast", element, damageType, "attack", "check:type:attack-roll", "impulse", f, "item:elemental-blast", `item:${f}`, "target", "trait:attack"];
  return {
    id,
    flags: { pf2e: { context: { type: "attack-roll", action: "elemental-blast", identifier: `${element}.${damageType}.${f}.${cost}`, outcome, dc: { scope: "attack", slug: "ac", value: dc }, options: asSet ? new Set(options) : options, traits: ["attack", element, damageType, "impulse", "kineticist", "primal"] } } },
    rolls: [{ total, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] }],
  };
}
