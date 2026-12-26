import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyDefeatIfReducedToZero } from "../scripts/dungeon-combat.mjs";
import { MASK_NAMES } from "../scripts/change-characters-logic.mjs";

// #2458: the whole chain through the real damage seam (applyDefeatIfReducedToZero -> runDeathReactions -> collect -> execute): a live-shaped
// Taljjae (an EmbeddedCollection-like items list, a flags object with Arrays) hit to 0 keeps 1 HP, teleports and breaks a mask.
const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/exit-stage-slice.json", import.meta.url), "utf8"));
const [BEAST, GENERAL] = MASK_NAMES;

let chat;
let combatSeq = 0;
function installStubs() {
  chat = [];
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: async (d) => { chat.push(d); return { id: "m", ...d }; }, getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (k) => k },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], find(fn) { return this.contents.find(fn); }, filter(fn) { return this.contents.filter(fn); }, has(id) { return this.contents.some((c) => c.id === id); }, get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } },
  };
}
/** Foundry's EmbeddedCollection: iterating yields documents, `.contents` is the array. */
class Coll { constructor(items) { this.contents = items; } [Symbol.iterator]() { return this.contents[Symbol.iterator](); } }

function taljjae({ exitStage = structuredClone(SLICE.item), record = { worn: BEAST, wornThisCycle: [GENERAL], broken: [], uses: {}, slots: {} }, hp = 0, agent = true } = {}) {
  const flags = { agentControlled: agent };
  const actorFlags = { [MODULE]: { changeCharacters: structuredClone(record) } };
  const tokenState = { x: 8 * G, y: 1 * G };
  const items = [{ id: "es", ...exitStage }, ...[BEAST, GENERAL].map((name, i) => ({ id: `mask${i}`, type: "equipment", name, system: {} }))];
  const c = {
    id: "taljjae", name: "Taljjae", isDefeated: false, toggles: 0,
    token: { id: "t-token", width: 1, height: 1, disposition: -1, ...tokenState, update: async (d, opts) => { c.token.updateOpts = opts; Object.assign(c.token, d); }, getFlag: () => undefined },
    getFlag: (_m, key) => flags[key],
    toggleDefeated: async () => { c.toggles += 1; c.isDefeated = !c.isDefeated; },
    actor: {
      id: "taljjae-actor", uuid: "Actor.taljjae", type: "npc", name: "Taljjae", items: new Coll(items), updates: [], increased: [], flagWrites: [],
      system: { attributes: { hp: { value: hp, max: 200 } }, movement: { speeds: { land: { value: 30 } } }, traits: { size: { value: "med" } } },
      update: async (u) => { c.actor.updates.push(u); if (u["system.attributes.hp.value"] != null) c.actor.system.attributes.hp.value = u["system.attributes.hp.value"]; },
      getCondition: () => null,
      increaseCondition: async (slug) => c.actor.increased.push(slug),
      getFlag: (m, key) => actorFlags[m]?.[key],
      setFlag: async (m, key, value) => { c.actor.flagWrites.push([m, key, value]); actorFlags[m] = { ...(actorFlags[m] ?? {}), [key]: structuredClone(value) }; },
    },
  };
  return c;
}
function pc() {
  return { id: "pc", name: "Hero", isDefeated: false, token: { id: "pc-token", x: 6 * G, y: 1 * G, width: 1, height: 1, disposition: 1 }, getFlag: () => undefined, actor: { id: "pc-actor", type: "character", items: [], conditions: [], system: { attributes: { hp: { value: 30 } } } } };
}
function combatOf(z) {
  const list = [pc(), z];
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: `combat${++combatSeq}`, round: 1, turn: 0, started: true,
    combatants: Object.assign(list, { get: (id) => list.find((c) => c.id === id) }), combatant: null,
    scene: { id: "scene1", grid: { size: G, distance: 5 }, width: 20 * G, height: 3 * G, tokens: [], walls: { contents: [] } },
    getFlag: (_m, key) => flags[key], setFlag: async (_m, key, value) => { flags[key] = value; }, flags,
  };
  game.combats.contents.push(combat);
  z.parent = combat;
  return combat;
}
const brokenOf = (z) => z.actor.getFlag(MODULE, "changeCharacters").broken;

describe("Exit Stage through the damage seam", () => {
  beforeEach(installStubs);

  it("a drop to 0 keeps 1 HP with no Wounded, teleports to the farthest square, breaks the preferred mask and spends the reaction", async () => {
    const z = taljjae();
    const combat = combatOf(z);
    await applyDefeatIfReducedToZero(z);
    expect(z.actor.updates).toEqual([{ "system.attributes.hp.value": 1 }]);
    expect(z.actor.increased).toEqual([]);
    expect(z.toggles).toBe(0);
    expect(z.isDefeated).toBe(false);
    expect({ x: z.token.x, y: z.token.y }).toEqual({ x: 14 * G, y: 1 * G });
    expect(z.token.updateOpts).toEqual({ pf2edcScripted: true }); // a plain update is wall-collision constrained (#141)
    expect(brokenOf(z)).toEqual([GENERAL]); // removed this cycle, not the worn Beast
    expect(combat.flags.reactionUsed).toEqual({ taljjae: 1 });
    expect(chat.some((m) => String(m.content).includes("ExitStage.card") && String(m.content).includes(GENERAL))).toBe(true);
  });

  it("a second drop to 0 in the same round leaves Taljjae defeated (no reaction left)", async () => {
    const z = taljjae();
    combatOf(z);
    await applyDefeatIfReducedToZero(z);
    z.actor.system.attributes.hp.value = 0;
    z.actor.updates.length = 0;
    await applyDefeatIfReducedToZero(z);
    expect(z.actor.updates).toEqual([]);
    expect(z.toggles).toBe(1);
    expect(brokenOf(z)).toEqual([GENERAL]);
  });

  it("an item whose text changed is not offered: defeated as normal", async () => {
    const changed = structuredClone(SLICE.item);
    changed.system.description.value += "<p>Also heals.</p>";
    const z = taljjae({ exitStage: changed });
    combatOf(z);
    await applyDefeatIfReducedToZero(z);
    expect(z.actor.updates).toEqual([]);
    expect(z.toggles).toBe(1);
    expect(brokenOf(z)).toEqual([]);
  });

  it("a creature the module does not control is not moved", async () => {
    const z = taljjae({ agent: false });
    combatOf(z);
    await applyDefeatIfReducedToZero(z);
    expect(z.actor.updates).toEqual([]);
    expect(z.toggles).toBe(1);
  });

  it("every mask already broken: still 1 HP and the move, nothing more recorded", async () => {
    const z = taljjae({ record: { worn: BEAST, wornThisCycle: [GENERAL], broken: [BEAST, GENERAL], uses: {}, slots: {} } });
    combatOf(z);
    await applyDefeatIfReducedToZero(z);
    expect(z.actor.updates).toEqual([{ "system.attributes.hp.value": 1 }]);
    expect(z.actor.flagWrites).toEqual([]);
    expect(z.token.x).toBe(14 * G);
  });
});
