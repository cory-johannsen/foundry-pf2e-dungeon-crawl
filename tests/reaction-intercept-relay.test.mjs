// @vitest-environment jsdom
/**
 * #1392 Task 3: the commit relay. GATE VERDICT (evidence-first), recorded in the
 * header of scripts/reaction-intercept.mjs: no player client can originate a
 * decision the module needs to relay, so no `commitReaction` action is built and
 * this file PINS that on real code (no mock of dungeon-combat; every test here
 * passes on today's code, the plan's "tests for the relay branch" are not
 * written because that branch does not exist).
 *
 * Evidence (pf2e 8.7.2, /srv/foundry/data/Data/systems/pf2e/pf2e.mjs):
 *  - pf2e's own system socket (`activateSocketListener`, :123780-123805) routes
 *    exactly three requests: `itemTransfer` (loot, executed by the active GM,
 *    :30155), `refreshSceneControls`, `showSheet`. There is NO request that
 *    applies a condition or damage on a player's behalf, so nothing is "routed to
 *    a GM client before any hook": a document write runs, with its `preCreate*`
 *    hook, on the client that performs it.
 *  - (b) Apply damage: `applyDamageFromMessage` (:55641-55690) applies to
 *    `ChatMessage#token` (only when the card is flagged `actor-is-target`) or to
 *    `game.user.getActiveTokens()`, i.e. the tokens the clicking user has
 *    selected -- which a non-GM can only do for tokens it controls/owns. A player
 *    can therefore reach `actor.applyDamage` only for a creature it owns (never an
 *    AI-controlled NPC), and the `applyDamage` wrapper is installed on GM clients
 *    only (`onReady`).
 *  - (a) A harmful condition on an AI NPC: the only pf2e apply-effect button
 *    (`applyEffect`, :57690-57725) creates a SELF-effect on the speaker's own
 *    actor. Spell/condition links apply to the clicking user's selected tokens
 *    (same ownership limit). The module's own applications (a player's relayed
 *    action, a spell the module resolves) run on the GM client
 *    (`isModuleApplyingCondition`), which skips interception by design.
 *  - Where a player client DID create a condition on an NPC it was granted
 *    ownership of, `interceptCreateItem` does nothing there (GM client only) and
 *    #960's `createItem` handler on the active GM deletes it retroactively.
 *  - Foundry core's embedded-document permission (OWNER to create an Item on an
 *    Actor) is core behaviour whose source is NOT on this host; it is recorded as
 *    unverified here and left to the ops-verifier.
 * What the existing flag relays already cover (attack card, spell cast, save
 * reroll, Unveil Secret, and now the corrected save card): the player's own
 * client creates the message, the active GM commits it from the flag.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as mod from "../scripts/reaction-intercept.mjs";
import { handleConditionCreatedForReactions, getReactionUsed } from "../scripts/dungeon-combat.mjs";
import { readFileSync } from "node:fs";
import { WIDENED_ACTIONS, isAuthorizedRequest } from "../scripts/dungeon-permissions.mjs";

let settings;
function installStubs({ gm }) {
  settings = { reactionInterception: true, movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: { scene1: { hostUserId: "player1" } } }; // a GM-less run: the retroactive path acts automatically
  globalThis.foundry = { utils: { randomID: () => "rid1", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { calls: [], create: async (d) => { ChatMessage.calls.push(d); return d; }, getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.game = {
    user: { id: gm ? "gm1" : "player1", isGM: gm, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: gm } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => settings[key] },
    system: { version: "8.7.2" },
  };
  mod.resetInterceptionState({ verified: true });
}

function sloughSkin() {
  const item = { id: "i-slough", type: "action", name: "Slough Skin", updates: [], system: { actionType: { value: "reaction" }, description: { value: "" }, frequency: { value: 1, max: 1, per: "day" } } };
  item.update = async (u) => { item.updates.push(u); };
  return item;
}

function creature({ id, type = "npc", agentControlled = true, disposition = -1, items = [] }) {
  const flags = { agentControlled };
  return {
    id,
    name: id,
    tokenId: `${id}-token`,
    isDefeated: false,
    token: { id: `${id}-token`, x: 0, y: 0, width: 1, height: 1, disposition },
    getFlag: (_m, key) => flags[key],
    actor: { id: `${id}-actor`, uuid: `Actor.${id}`, documentName: "Actor", type, items, system: { attributes: { hp: { value: 30 } } } },
  };
}

function setup() {
  const worm = creature({ id: "worm", items: [sloughSkin()] });
  const pc = creature({ id: "pc", type: "character", agentControlled: false, disposition: 1 });
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "cmb1", round: 1, turn: 0, started: true, combatant: pc,
    combatants: Object.assign([worm, pc], { get: (id) => [worm, pc].find((c) => c.id === id) }),
    scene: { id: "scene1", grid: { size: 100, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
    flags,
  };
  for (const c of [worm, pc]) c.combat = combat;
  game.combats.contents.push(combat);
  return { worm, pc, combat };
}

/** Live shape of a pending condition item at `preCreateItem`: an embedded
 * ConditionPF2e document (`parent` = the actor, `slug` a getter over
 * `system.slug`, `documentName: "Item"`) plus the source `data`. */
const liveCondition = (actor, slug = "frightened") => ({ documentName: "Item", type: "condition", parent: actor, slug, system: { slug, value: { isValued: true, value: 1 } } });
const sourceData = (slug = "frightened") => ({ name: "Frightened", type: "condition", system: { slug } });

describe("no player-client relay is needed or present (#1392 Task 3 pins)", () => {
  beforeEach(() => installStubs({ gm: true }));

  it("control: on the active GM client a harmful condition on an AI worm is negated before it exists (Slough Skin)", () => {
    const { worm } = setup();
    expect(mod.interceptCreateItem(liveCondition(worm.actor), sourceData())).toBe(false);
  });

  it("on a non-GM client interceptCreateItem does nothing, commits nothing, spends nothing", () => {
    installStubs({ gm: false });
    const { worm, combat } = setup();
    expect(mod.interceptCreateItem(liveCondition(worm.actor), sourceData())).toBeUndefined();
    expect(getReactionUsed(combat, "worm", 1)).toBe(false);
    expect(ChatMessage.calls).toHaveLength(0);
  });

  it("the applyDamage wrapper is installed on a GM client only (the ready hook)", () => {
    const original = vi.fn(async () => "ok");
    const wrap = (gm) => {
      installStubs({ gm });
      globalThis.CONFIG = { Actor: { documentClass: { prototype: { applyDamage: original } } } };
      globalThis.Hooks = { on: vi.fn(), once: vi.fn() };
      game.settings.register = vi.fn();
      mod.registerReactionInterception();
      const ready = Hooks.once.mock.calls.find(([name]) => name === "ready")[1];
      ready();
      return CONFIG.Actor.documentClass.prototype.applyDamage;
    };
    expect(wrap(false)).toBe(original);
    expect(wrap(true)).not.toBe(original);
  });

  it("a condition created from a non-GM client is still handled: #960's createItem path on the active GM deletes it", async () => {
    // The createItem hook fires on every client after the write; only the active GM acts.
    installStubs({ gm: true });
    const { worm, combat } = setup();
    let deleted = 0;
    await handleConditionCreatedForReactions({ type: "condition", slug: "frightened", actor: worm.actor, uuid: "Item.c1", delete: async () => deleted++ });
    expect(deleted).toBe(1);
    expect(getReactionUsed(combat, "worm", 1)).toBe(true);
    installStubs({ gm: false });
    const second = setup();
    let deletedOnPlayer = 0;
    await handleConditionCreatedForReactions({ type: "condition", slug: "frightened", actor: second.worm.actor, uuid: "Item.c2", delete: async () => deletedOnPlayer++ });
    expect(deletedOnPlayer).toBe(0);
  });

  it("there is no commitReaction relay action, so no party-character owner can send one", () => {
    expect(WIDENED_ACTIONS.has("commitReaction")).toBe(false);
    // dungeon-remote.mjs needs the full Foundry UI classes at import time, so its action table is pinned by source.
    const remote = readFileSync("scripts/dungeon-remote.mjs", "utf8");
    const table = remote.slice(remote.indexOf("export const DUNGEON_ACTIONS"));
    expect(table).not.toMatch(/\bcommitReaction\s*:/);
    const run = { hostUserId: "host1" };
    expect(isAuthorizedRequest("commitReaction", "player1", run, { ownsPartyCharacter: true })).toBe(false);
  });
});
