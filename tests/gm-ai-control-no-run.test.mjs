// #2778: the GM AI-control mark on a scene with combat but NO module run. The mark is the combatant flag
// `pf2e-dungeon-crawl.partyAiControlled` (plus the operational `agentControlled`). Everything goes through the real guard, setter and
// readers with `getRunState` reading a world whose `dungeonRuns` setting is `{}` (live: `getRunState(sceneId)` is null).
// Shapes: "live" = Collection-like combatants/combats, flags nested at `combatant.flags[MODULE]`, getFlag/setFlag over plain booleans;
// "plain" = the Arrays and bare flag maps the older tests use.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRun, getRunState } from "../scripts/dungeon-runner.mjs";
import { registerGenerator } from "../scripts/generator-registry.mjs";
import { DefaultGenerator } from "../scripts/default-generator.mjs";
import { getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { livePlayerReactionOwners, toggleAgentControlled } from "../scripts/combat-leaves.mjs";
import {
  setPartyMemberAiControlled, onAiControlTurnEnd, handleAiControlHud, aiControlMenuItems, isPartyAiControlled,
} from "../scripts/gm-ai-control.mjs";

registerGenerator(DefaultGenerator);
const MODULE = "pf2e-dungeon-crawl";
const SCENE = "scene-1";
const LANG = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));

class Collection extends Map {
  get contents() { return Array.from(this.values()); }
  filter(fn) { return this.contents.filter(fn); }
  find(fn) { return this.contents.find(fn); }
  some(fn) { return this.contents.some(fn); }
  map(fn) { return this.contents.map(fn); }
  [Symbol.iterator]() { return this.values(); } // Foundry's Collection iterates values, not entries
}

let world;
function installWorld({ shape = "live", isGm = true, withCombat = true, moduleCombat = true, combatScene = SCENE } = {}) {
  const store = { dungeonRuns: {} };
  const sent = [];
  const notes = [];
  const users = [
    { id: "gm1", isGM: true, active: true },
    { id: "u-a", isGM: false, active: true },
    { id: "u-b", isGM: false, active: true },
  ];
  const mkActor = (id, owner) => ({
    id, name: id.toUpperCase(), type: "character", hasPlayerOwner: true,
    ownership: { default: 1, [owner]: 3 },
    testUserPermission: (u) => u.id === owner,
    system: { actions: [{ type: "strike", ready: true, slug: "fist", label: "Fist", traits: [], variants: [{}], item: { slug: "fist", isRanged: false, system: {} } }], attributes: { hp: { value: 20, max: 20 } } },
  });
  const actors = { a: mkActor("actor-a", "u-a"), b: mkActor("actor-b", "u-b") };
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.game = {
    user: { id: "gm1", isGM: isGm },
    users: shape === "live" ? new Collection(users.map((u) => [u.id, u])) : users,
    settings: { get: (_m, k) => store[k], set: async (_m, k, v) => { store[k] = v; } },
    actors: { party: { members: [actors.a, actors.b] } },
    i18n: { localize: (k) => LANG[k] ?? k, format: (k, d) => `${k}|${d?.name ?? ""}` },
  };
  globalThis.ui = { notifications: { warn: (m) => notes.push(m), info: (m) => notes.push(m) } };
  globalThis.ChatMessage = { create: vi.fn(async (d) => { sent.push(d); return d; }) };
  const mkCombatant = (id, actor, { agent = false } = {}) => {
    const c = {
      id, name: actor.name, actor, isDefeated: false,
      token: { x: 0, y: 0, disposition: 1, actorLink: true },
      flags: { [MODULE]: { agentControlled: agent } },
    };
    c.getFlag = (_m, k) => c.flags[MODULE][k];
    c.setFlag = vi.fn(async (_m, k, v) => { c.flags[MODULE][k] = v; });
    return c;
  };
  const cA = mkCombatant("cb-a", actors.a);
  const cB = mkCombatant("cb-b", actors.b);
  const foe = mkCombatant("cb-foe", { id: "foe", name: "Foe", type: "npc", system: { actions: [], attributes: { hp: { value: 9, max: 9 } } } }, { agent: true });
  foe.token = { x: 100, y: 0, disposition: -1 };
  const list = [cA, cB, foe];
  const combatFlags = moduleCombat ? { dungeonSlot: "slot-1" } : {};
  const combatants = shape === "live" ? new Collection(list.map((c) => [c.id, c])) : Object.assign([...list], { get: (id) => list.find((c) => c.id === id) });
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: cA, combatants,
    getFlag: (_m, k) => combatFlags[k],
    scene: { id: combatScene, grid: { size: 100, distance: 5 }, walls: { contents: [] }, regions: [] },
  };
  for (const c of list) { c.parent = combat; c.combat = combat; }
  const all = withCombat ? [combat] : [];
  game.combats = shape === "live" ? new Collection(all.map((c) => [c.id, c])) : Object.assign(all, { contents: all });
  game.combat = withCombat ? combat : null;
  world = { store, sent, notes, actors, combat, cA, cB, foe, users };
  return world;
}
const flagsOf = (c) => ({ agent: c.flags[MODULE].agentControlled, party: c.flags[MODULE].partyAiControlled });
async function seedRun() {
  await createRun({ sceneId: SCENE, roomCount: 6 }, {
    settingsRef: { get: (...a) => game.settings.get(...a), set: (...a) => game.settings.set(...a) },
    partyOwnershipRef: { partyActors: () => Object.values(world.actors), isUserActive: (u) => ["u-a", "u-b"].includes(u), isUserGm: () => false },
  });
}
afterEach(() => { delete globalThis.game; delete globalThis.ui; delete globalThis.ChatMessage; delete globalThis.CONST; });

describe.each(["live", "plain"])("no run, combat present (%s shapes) (#2778)", (shape) => {
  beforeEach(() => { installWorld({ shape }); });
  const set = (actor, on, extra = {}) => setPartyMemberAiControlled(actor, on, { sceneId: SCENE, ...extra });

  it("the world has no run (live shape: getRunState is null)", () => {
    expect(getRunState(SCENE)).toBeNull();
  });

  it("mark on its own turn: ok, both flags, the agent takeover builds the turn, autoPlay once, whispers, no run created", async () => {
    expect(await getPendingAgentTurn(world.combat)).toBeNull();
    const autoPlay = vi.fn();
    expect(await set(world.actors.a, true, { autoPlay })).toEqual({ ok: true });
    expect(flagsOf(world.cA)).toEqual({ agent: true, party: true });
    expect(flagsOf(world.cB)).toEqual({ agent: false, party: undefined });
    expect(await getPendingAgentTurn(world.combat)).not.toBeNull();
    expect(autoPlay).toHaveBeenCalledTimes(1);
    expect(autoPlay).toHaveBeenCalledWith(world.combat);
    expect(world.sent.map((m) => m.whisper)).toEqual([["u-a"], ["gm1"]]);
    expect(world.sent[0].content).toContain("PF2EDC.AiControl.NowAi|ACTOR-A");
    expect(world.notes).toEqual([]);
    expect(getRunState(SCENE)).toBeNull();
  });

  it("mark off its turn sets both flags without starting the agent; marking twice is idempotent", async () => {
    const autoPlay = vi.fn();
    await set(world.actors.b, true, { autoPlay });
    await set(world.actors.b, true, { autoPlay });
    expect(flagsOf(world.cB)).toEqual({ agent: true, party: true });
    expect(autoPlay).not.toHaveBeenCalled();
    expect(world.cB.setFlag).toHaveBeenCalledTimes(2); // one per flag, nothing on the repeat
    expect(world.sent).toHaveLength(2); // one whisper pair, none on the repeat
  });

  it("the reaction owners list skips the marked character and resumes once returned (real livePlayerReactionOwners)", async () => {
    expect(livePlayerReactionOwners(world.cA).map((u) => u.id)).toEqual(["u-a"]);
    await set(world.actors.a, true);
    expect(livePlayerReactionOwners(world.cA)).toEqual([]);
    expect(livePlayerReactionOwners(world.cB).map((u) => u.id)).toEqual(["u-b"]);
    await set(world.actors.a, false);
    await onAiControlTurnEnd(world.cA);
    expect(livePlayerReactionOwners(world.cA).map((u) => u.id)).toEqual(["u-a"]);
  });

  it("toggleAgentControlled stays refused for an unmarked party member and works for a marked one", async () => {
    await toggleAgentControlled(world.cB);
    expect(flagsOf(world.cB)).toEqual({ agent: false, party: undefined });
    await set(world.actors.b, true);
    await toggleAgentControlled(world.cB);
    expect(world.cB.flags[MODULE].agentControlled).toBe(false);
  });

  it("unmark off its turn clears both flags at once", async () => {
    await set(world.actors.b, true);
    await set(world.actors.b, false);
    expect(flagsOf(world.cB)).toEqual({ agent: false, party: false });
    expect(world.sent).toHaveLength(4);
    await set(world.actors.b, false); // idempotent
    expect(world.sent).toHaveLength(4);
  });

  it("unmark clears the mark even when the GM already toggled agentControlled off by hand", async () => {
    await set(world.actors.b, true);
    await toggleAgentControlled(world.cB);
    expect(flagsOf(world.cB)).toEqual({ agent: false, party: true });
    await set(world.actors.b, false);
    expect(flagsOf(world.cB)).toEqual({ agent: false, party: false });
  });

  it("unmark during its own turn defers both clears to onAiControlTurnEnd; the agent finishes the turn", async () => {
    await set(world.actors.a, true);
    await set(world.actors.a, false);
    expect(flagsOf(world.cA)).toEqual({ agent: true, party: true });
    expect(await getPendingAgentTurn(world.combat)).not.toBeNull();
    await onAiControlTurnEnd(world.cB); // someone else's turn ending changes nothing
    expect(flagsOf(world.cA)).toEqual({ agent: true, party: true });
    await onAiControlTurnEnd(world.cA);
    expect(flagsOf(world.cA)).toEqual({ agent: false, party: false });
    expect(await getPendingAgentTurn(world.combat)).toBeNull();
  });

  it("marking again before the turn ends cancels the pending clear", async () => {
    await set(world.actors.a, true);
    await set(world.actors.a, false);
    await set(world.actors.a, true);
    await onAiControlTurnEnd(world.cA);
    expect(flagsOf(world.cA)).toEqual({ agent: true, party: true });
  });

  it("isPartyAiControlled reads the combatants' flag with no run", async () => {
    expect(isPartyAiControlled(world.actors.a, SCENE)).toBe(false);
    await set(world.actors.a, true);
    expect(isPartyAiControlled(world.actors.a, SCENE)).toBe(true);
    expect(isPartyAiControlled(world.actors.b, SCENE)).toBe(false);
    expect(isPartyAiControlled(world.actors.a, "other-scene")).toBe(false);
  });

  it("tracker menu: Mark then Return by the combatant flag; a player user sees neither", async () => {
    const li = (id) => ({ dataset: { combatantId: id } });
    const [mark, back] = aiControlMenuItems({ autoPlay: vi.fn() });
    expect([mark.condition(li("cb-a")), back.condition(li("cb-a"))]).toEqual([true, false]);
    await mark.callback(li("cb-a"));
    expect([mark.condition(li("cb-a")), back.condition(li("cb-a"))]).toEqual([false, true]);
    expect(world.notes).toEqual([]);
    game.user.isGM = false;
    expect([mark.condition(li("cb-b")), back.condition(li("cb-b"))]).toEqual([false, false]);
  });
});

describe("refusals with no run (#2778)", () => {
  const set = (actor, on = true) => setPartyMemberAiControlled(actor, on, { sceneId: SCENE });
  it("no run and no combat: refused no-combat with its own text, nothing written", async () => {
    installWorld({ withCombat: false });
    expect(await set(world.actors.a)).toEqual({ ok: false, reason: "no-combat" });
    expect(world.notes).toEqual(["There is no combat on this scene to mark this character in."]);
    expect(world.sent).toEqual([]);
    expect(flagsOf(world.cA)).toEqual({ agent: false, party: undefined });
  });
  it("a combat on another scene, or not a module combat, does not count", async () => {
    installWorld({ combatScene: "elsewhere" });
    expect((await set(world.actors.a)).reason).toBe("no-combat");
    installWorld({ moduleCombat: false });
    expect((await set(world.actors.a)).reason).toBe("no-combat");
    expect(flagsOf(world.cA)).toEqual({ agent: false, party: undefined });
  });
  it("the guard order is not-gm, not-party, gm-less, no-combat, each with its own message", async () => {
    const stranger = { id: "npc-x", name: "X", ownership: {} };
    // everything fails at once -> not-gm
    installWorld({ isGm: false, withCombat: false });
    expect(await set(stranger)).toEqual({ ok: false, reason: "not-gm" });
    // GM, non-party, no combat -> not-party
    installWorld({ withCombat: false });
    expect(await set(stranger)).toEqual({ ok: false, reason: "not-party" });
    // GM-less run + party + (no combat): gm-less wins over no-combat
    installWorld({ withCombat: false });
    await seedRun();
    world.store.dungeonRuns[SCENE] = { ...world.store.dungeonRuns[SCENE], hostUserId: "u-a" };
    expect(await set(world.actors.a)).toEqual({ ok: false, reason: "gm-less" });
    // GM, party, no run, no combat -> no-combat
    installWorld({ withCombat: false });
    expect(await set(world.actors.a)).toEqual({ ok: false, reason: "no-combat" });
    expect(world.notes).toEqual(["There is no combat on this scene to mark this character in."]);
    expect(LANG["PF2EDC.AiControl.Refused.not-gm"]).toBeTruthy();
  });
  it("the localised refusal texts reach ui.notifications.warn", async () => {
    installWorld({ isGm: false });
    await set(world.actors.a);
    installWorld();
    await set({ id: "npc-x", name: "X", ownership: {} });
    expect(world.notes).toEqual([LANG["PF2EDC.AiControl.Refused.not-party"]]);
  });
});

describe("token HUD with no run (#2778)", () => {
  const realDocument = globalThis.document;
  beforeEach(() => { globalThis.document = { createElement: () => ({ dataset: {}, setAttribute() {}, addEventListener(_e, fn) { this.click = fn; }, remove() {} }) }; });
  afterEach(() => { globalThis.document = realDocument; });
  function hud() {
    const buttons = [];
    const root = { querySelector: (sel) => (sel.includes("pf2edc-ai-control") ? buttons[buttons.length - 1] ?? null : { append: (b) => buttons.push(Object.assign(b, { remove: () => buttons.splice(buttons.indexOf(b), 1) })) }) };
    return { root, buttons };
  }
  const token = (actor) => ({ object: { document: { id: "t1", actor, parent: { id: SCENE } } } });

  it("a party token with a module combat on the scene gets the button (no run), labelled by the combatant flag; clicking marks it", async () => {
    installWorld();
    const h = hud();
    handleAiControlHud(token(world.actors.a), h.root, { autoPlay: vi.fn() });
    expect(h.buttons).toHaveLength(1);
    h.buttons[0].click({ preventDefault() {} });
    await vi.waitFor(() => expect(isPartyAiControlled(world.actors.a, SCENE)).toBe(true));
    expect(flagsOf(world.cA)).toEqual({ agent: true, party: true });
    handleAiControlHud(token(world.actors.a), h.root, { autoPlay: vi.fn() });
    expect(h.buttons).toHaveLength(1);
  });
  it("no run and no combatant for the actor: no button; a player user: no button; a non-party token: no button", () => {
    installWorld({ withCombat: false });
    const h = hud();
    handleAiControlHud(token(world.actors.a), h.root, {});
    expect(h.buttons).toHaveLength(0);
    installWorld({ isGm: false });
    handleAiControlHud(token(world.actors.a), h.root, {});
    installWorld();
    handleAiControlHud(token({ id: "npc-x" }), h.root, {});
    expect(h.buttons).toHaveLength(0);
  });
});

describe("a run present keeps today's behaviour (#2778 pin)", () => {
  it("the run list is written, the combatants' agentControlled flips, and the new flag is NOT written", async () => {
    installWorld();
    await seedRun();
    const autoPlay = vi.fn();
    expect(await setPartyMemberAiControlled(world.actors.a, true, { sceneId: SCENE, autoPlay })).toEqual({ ok: true });
    expect(getRunState(SCENE).aiControlledActorIds).toEqual(["actor-a"]);
    expect(flagsOf(world.cA)).toEqual({ agent: true, party: undefined });
    expect(world.cA.setFlag.mock.calls.map((c) => c[1])).toEqual(["agentControlled"]);
    expect(autoPlay).toHaveBeenCalledTimes(1);
    await setPartyMemberAiControlled(world.actors.a, false, { sceneId: SCENE });
    await onAiControlTurnEnd(world.cA);
    expect(getRunState(SCENE).aiControlledActorIds).toEqual([]);
    expect(flagsOf(world.cA)).toEqual({ agent: false, party: undefined });
    expect(world.cA.setFlag.mock.calls.map((c) => c[1])).toEqual(["agentControlled", "agentControlled"]);
  });
  it("a run with no combat yet still marks (run list only)", async () => {
    installWorld({ withCombat: false });
    await seedRun();
    expect(await setPartyMemberAiControlled(world.actors.a, true, { sceneId: SCENE })).toEqual({ ok: true });
    expect(getRunState(SCENE).aiControlledActorIds).toEqual(["actor-a"]);
  });
});

describe("lang (#2778)", () => {
  it("no-combat has its string and the retired no-run key is gone", () => {
    expect(LANG["PF2EDC.AiControl.Refused.no-combat"]).toBe("There is no combat on this scene to mark this character in.");
    expect(LANG["PF2EDC.AiControl.Refused.no-run"]).toBeUndefined();
  });
});
