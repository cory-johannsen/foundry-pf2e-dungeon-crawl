// #2321: the GM control end to end. A run is seeded through the real createRun (world setting shape), the flag is read back by the
// real getPendingAgentTurn (the agent takeover) and the real livePlayerReactionOwners (the reaction prompt), so a fake that skipped a
// step would fail here. Live shapes: actor.ownership { userId: level }, game.actors.party.members, the run's Arrays.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRun, getRunState } from "../scripts/dungeon-runner.mjs";
import { registerGenerator } from "../scripts/generator-registry.mjs";
import { DefaultGenerator } from "../scripts/default-generator.mjs";
import { getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { livePlayerReactionOwners } from "../scripts/combat-leaves.mjs";
import {
  setPartyMemberAiControlled, onAiControlTurnEnd, handleAiControlHud, aiControlMenuItems, isPartyAiControlled,
} from "../scripts/gm-ai-control.mjs";

registerGenerator(DefaultGenerator);
const MODULE = "pf2e-dungeon-crawl";
const SCENE = "scene-1";

let world;
function installWorld({ isGm = true, hostUserId = null } = {}) {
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
    users,
    settings: { get: (_m, k) => store[k], set: async (_m, k, v) => { store[k] = v; } },
    actors: { party: { members: [actors.a, actors.b] } },
    i18n: { localize: (k) => k, format: (k, d) => `${k}|${d?.name ?? ""}` },
    combats: [],
  };
  globalThis.ui = { notifications: { warn: (m) => notes.push(m), info: (m) => notes.push(m) } };
  globalThis.ChatMessage = { create: vi.fn(async (d) => { sent.push(d); return d; }) };
  const flags = {};
  const mkCombatant = (id, actor, { agent = false } = {}) => {
    flags[id] = { agentControlled: agent };
    return {
      id, name: actor.name, actor, isDefeated: false,
      token: { x: 0, y: 0, disposition: 1 },
      getFlag: (_m, k) => flags[id][k],
      setFlag: vi.fn(async (_m, k, v) => { flags[id][k] = v; }),
    };
  };
  const cA = mkCombatant("cb-a", actors.a);
  const cB = mkCombatant("cb-b", actors.b);
  const foe = mkCombatant("cb-foe", { id: "foe", name: "Foe", type: "npc", system: { actions: [], attributes: { hp: { value: 9, max: 9 } } } }, { agent: true });
  foe.token = { x: 100, y: 0, disposition: -1 };
  const combatFlags = { dungeonSlot: "slot-1" };
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: cA, combatants: [cA, cB, foe],
    getFlag: (_m, k) => combatFlags[k],
    scene: { id: SCENE, grid: { size: 100, distance: 5 }, walls: { contents: [] }, regions: [] },
  };
  for (const c of [cA, cB, foe]) c.parent = combat;
  game.combats = [combat];
  game.combats.contents = game.combats;
  world = { store, sent, notes, actors, flags, combat, cA, cB, users, hostUserId };
  return world;
}
async function seedRun({ online = ["u-a", "u-b"], hostUserId } = {}) {
  await createRun({ sceneId: SCENE, roomCount: 6 }, {
    settingsRef: { get: (...a) => game.settings.get(...a), set: (...a) => game.settings.set(...a) },
    partyOwnershipRef: { partyActors: () => Object.values(world.actors), isUserActive: (u) => online.includes(u), isUserGm: () => false },
  });
  if (hostUserId) world.store.dungeonRuns[SCENE] = { ...world.store.dungeonRuns[SCENE], hostUserId };
}

beforeEach(() => { installWorld(); });
afterEach(() => { delete globalThis.game; delete globalThis.ui; delete globalThis.ChatMessage; delete globalThis.CONST; });

describe("refusals write nothing (#2321)", () => {
  it("a non-GM user", async () => {
    installWorld({ isGm: false });
    await seedRun();
    expect(await setPartyMemberAiControlled(world.actors.a, true, { sceneId: SCENE })).toEqual({ ok: false, reason: "not-gm" });
    expect(getRunState(SCENE).aiControlledActorIds).toEqual([]);
    expect(world.flags["cb-a"].agentControlled).toBe(false);
  });
  it("a non-party actor", async () => {
    await seedRun();
    const stranger = { id: "npc-x", name: "X", ownership: {} };
    expect(await setPartyMemberAiControlled(stranger, true, { sceneId: SCENE })).toEqual({ ok: false, reason: "not-party" });
    expect(getRunState(SCENE).aiControlledActorIds).toEqual([]);
  });
  it("a GM-less run and a scene with no run and no combat", async () => {
    await seedRun({ hostUserId: "u-a" });
    expect(await setPartyMemberAiControlled(world.actors.a, true, { sceneId: SCENE })).toEqual({ ok: false, reason: "gm-less" });
    expect(getRunState(SCENE).aiControlledActorIds).toEqual([]);
    expect(await setPartyMemberAiControlled(world.actors.a, true, { sceneId: "nope" })).toEqual({ ok: false, reason: "no-combat" });
    expect(world.notes.length).toBe(2);
    expect(world.sent).toEqual([]);
  });
});

describe("marking a party member AI-controlled (#2321)", () => {
  it("on the character's own turn: the run lists it, the flag is set, the real agent takeover now builds its turn and the agent is started", async () => {
    await seedRun();
    expect(await getPendingAgentTurn(world.combat)).toBeNull(); // a player's turn is not an agent turn
    const autoPlay = vi.fn();
    expect(await setPartyMemberAiControlled(world.actors.a, true, { sceneId: SCENE, autoPlay })).toEqual({ ok: true });
    expect(getRunState(SCENE).aiControlledActorIds).toEqual(["actor-a"]);
    expect(getRunState(SCENE).marchingOrder).toEqual(["actor-a"]);
    expect(world.flags["cb-a"].agentControlled).toBe(true);
    expect(world.flags["cb-b"].agentControlled).toBe(false);
    const turn = await getPendingAgentTurn(world.combat);
    expect(turn).not.toBeNull();
    expect(turn.candidates.some((c) => c.id === "endTurn")).toBe(true);
    expect(autoPlay).toHaveBeenCalledTimes(1);
    expect(autoPlay).toHaveBeenCalledWith(world.combat);
  });

  it("not on its turn: the flag is set but no agent is started", async () => {
    await seedRun();
    const autoPlay = vi.fn();
    await setPartyMemberAiControlled(world.actors.b, true, { sceneId: SCENE, autoPlay });
    expect(world.flags["cb-b"].agentControlled).toBe(true);
    expect(autoPlay).not.toHaveBeenCalled();
  });

  it("twice does not duplicate, and every combat on the scene is flagged", async () => {
    await seedRun();
    const second = { ...world.combat, id: "combat-2", combatants: [world.cA], getFlag: (_m, k) => ({ encounterId: "e1" })[k] };
    game.combats.push(second);
    await setPartyMemberAiControlled(world.actors.a, true, { sceneId: SCENE });
    await setPartyMemberAiControlled(world.actors.a, true, { sceneId: SCENE });
    expect(getRunState(SCENE).aiControlledActorIds).toEqual(["actor-a"]);
    expect(world.cA.setFlag).toHaveBeenCalledTimes(1); // already flagged the second time
  });

  it("reaction prompts skip a marked character and resume once it is returned (the real livePlayerReactionOwners)", async () => {
    await seedRun();
    expect(livePlayerReactionOwners(world.cA).map((u) => u.id)).toEqual(["u-a"]);
    await setPartyMemberAiControlled(world.actors.a, true, { sceneId: SCENE });
    expect(livePlayerReactionOwners(world.cA)).toEqual([]);
    expect(livePlayerReactionOwners(world.cB).map((u) => u.id)).toEqual(["u-b"]);
    await setPartyMemberAiControlled(world.actors.a, false, { sceneId: SCENE });
    expect(livePlayerReactionOwners(world.cA).map((u) => u.id)).toEqual(["u-a"]);
  });

  it("whispers the owning player and the GM each way, without a dialog, and never touches the actor's ownership", async () => {
    await seedRun();
    const before = structuredClone(world.actors.a.ownership);
    await setPartyMemberAiControlled(world.actors.a, true, { sceneId: SCENE });
    expect(world.sent.map((m) => m.whisper)).toEqual([["u-a"], ["gm1"]]);
    expect(world.sent[0].content).toContain("PF2EDC.AiControl.NowAi|ACTOR-A");
    await setPartyMemberAiControlled(world.actors.a, false, { sceneId: SCENE });
    expect(world.sent.slice(2).map((m) => m.whisper)).toEqual([["u-a"], ["gm1"]]);
    expect(world.sent[2].content).toContain("PF2EDC.AiControl.BackToPlayer|ACTOR-A");
    expect(world.actors.a.ownership).toEqual(before);
    await setPartyMemberAiControlled(world.actors.a, false, { sceneId: SCENE }); // no change: no repeat whisper
    expect(world.sent).toHaveLength(4);
  });
});

describe("returning a character to its player (#2321)", () => {
  it("clears the flag at once when it is not that combatant's turn", async () => {
    await seedRun();
    await setPartyMemberAiControlled(world.actors.b, true, { sceneId: SCENE });
    await setPartyMemberAiControlled(world.actors.b, false, { sceneId: SCENE });
    expect(world.flags["cb-b"].agentControlled).toBe(false);
    expect(getRunState(SCENE).aiControlledActorIds).toEqual([]);
  });

  it("never interrupts an agent turn in progress: the flag stays until its turn ends, then clears", async () => {
    await seedRun();
    await setPartyMemberAiControlled(world.actors.a, true, { sceneId: SCENE });
    await setPartyMemberAiControlled(world.actors.a, false, { sceneId: SCENE });
    expect(getRunState(SCENE).aiControlledActorIds).toEqual([]);
    expect(world.flags["cb-a"].agentControlled).toBe(true); // still its turn
    expect(await getPendingAgentTurn(world.combat)).not.toBeNull(); // the agent finishes the turn
    await onAiControlTurnEnd(world.cB); // another combatant's turn ending changes nothing
    expect(world.flags["cb-a"].agentControlled).toBe(true);
    await onAiControlTurnEnd(world.cA);
    expect(world.flags["cb-a"].agentControlled).toBe(false);
    expect(await getPendingAgentTurn(world.combat)).toBeNull();
  });

  it("marking it again before the turn ends cancels the pending clear", async () => {
    await seedRun();
    await setPartyMemberAiControlled(world.actors.a, true, { sceneId: SCENE });
    await setPartyMemberAiControlled(world.actors.a, false, { sceneId: SCENE });
    await setPartyMemberAiControlled(world.actors.a, true, { sceneId: SCENE });
    await onAiControlTurnEnd(world.cA);
    expect(world.flags["cb-a"].agentControlled).toBe(true);
  });
});

describe("the two GM surfaces (#2321)", () => {
  const li = (id) => ({ dataset: { combatantId: id } });
  beforeEach(() => { game.combat = world.combat; world.combat.combatants.get = (id) => world.combat.combatants.find((c) => c.id === id); });

  it("tracker: a party combatant gets Mark or Return by its state, a non-party combatant gets neither, a player user sees nothing", async () => {
    await seedRun();
    const [mark, back] = aiControlMenuItems({ autoPlay: vi.fn() });
    expect(mark.name).toBe("PF2EDC.AiControl.Mark");
    expect(back.name).toBe("PF2EDC.AiControl.Return");
    expect([mark.condition(li("cb-a")), back.condition(li("cb-a"))]).toEqual([true, false]);
    expect([mark.condition(li("cb-foe")), back.condition(li("cb-foe"))]).toEqual([false, false]);
    await mark.callback(li("cb-a"));
    expect(isPartyAiControlled(world.actors.a, SCENE)).toBe(true);
    expect([mark.condition(li("cb-a")), back.condition(li("cb-a"))]).toEqual([false, true]);
    await back.callback(li("cb-a"));
    expect(isPartyAiControlled(world.actors.a, SCENE)).toBe(false);
    game.user.isGM = false;
    expect([mark.condition(li("cb-b")), back.condition(li("cb-b"))]).toEqual([false, false]);
  });

  function hud() {
    const buttons = [];
    const root = {
      querySelector: (sel) => (sel.includes("pf2edc-ai-control") ? buttons[buttons.length - 1] ?? null : { append: (b) => buttons.push(Object.assign(b, { remove: () => buttons.splice(buttons.indexOf(b), 1) })) }),
    };
    return { root, buttons };
  }
  const realDocument = globalThis.document;
  beforeEach(() => {
    globalThis.document = { createElement: () => ({ dataset: {}, setAttribute() {}, addEventListener(_e, fn) { this.click = fn; }, remove() {} }) };
  });
  afterEach(() => { globalThis.document = realDocument; });

  it("token HUD: the GM gets one button for a party token labelled by state; a player or a non-party token gets none", async () => {
    await seedRun();
    const token = (actor) => ({ object: { document: { id: "t1", actor, parent: { id: SCENE } } } });
    const h = hud();
    handleAiControlHud(token(world.actors.a), h.root, { autoPlay: vi.fn() });
    expect(h.buttons).toHaveLength(1);
    expect(h.buttons[0].dataset.action).toBe("pf2edc-ai-control");
    h.buttons[0].click({ preventDefault() {} });
    await vi.waitFor(() => expect(isPartyAiControlled(world.actors.a, SCENE)).toBe(true));
    handleAiControlHud(token(world.actors.a), h.root, { autoPlay: vi.fn() });
    expect(h.buttons).toHaveLength(1); // re-render replaces it
    const h2 = hud();
    handleAiControlHud(token({ id: "npc-x" }), h2.root, {});
    expect(h2.buttons).toHaveLength(0);
    game.user.isGM = false;
    handleAiControlHud(token(world.actors.b), h2.root, {});
    expect(h2.buttons).toHaveLength(0);
  });
});

describe("module wiring and text (#2321)", () => {
  const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
  it("module.mjs adds the tracker entries, the HUD hook and the end-of-turn release", () => {
    const src = read("scripts/module.mjs");
    expect(src).toMatch(/items\.push\(\.\.\.aiControlMenuItems\(\{ autoPlay: autoPlayCombatantTurnIfDue \}\)\)/);
    expect(src).toMatch(/Hooks\.on\("renderTokenHUD", \(app, element\) => handleAiControlHud\(app, element, \{ autoPlay: autoPlayCombatantTurnIfDue \}\)\)/);
    const hook = src.slice(src.indexOf('Hooks.on("pf2e.endTurn", (combatant, encounter) => {'));
    const body = hook.slice(0, hook.indexOf("\n});"));
    expect(body.indexOf("activeGM")).toBeGreaterThan(-1);
    expect(body.indexOf("onAiControlTurnEnd(combatant)")).toBeGreaterThan(body.indexOf("activeGM"));
  });
  it("every lang key the control uses exists", () => {
    const lang = JSON.parse(read("lang/en.json"));
    const used = [...read("scripts/gm-ai-control.mjs").matchAll(/"(PF2EDC\.AiControl\.[A-Za-z.]+)"/g)].map((m) => m[1]);
    const keys = new Set([...used, ...["not-gm", "not-party", "gm-less", "no-combat"].map((r) => `PF2EDC.AiControl.Refused.${r}`)]);
    for (const k of keys) expect(lang[k], k).toBeTruthy();
  });
});
