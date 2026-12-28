// #4113 Task 2: the reaction seam for a united minion companion. A minion has NO combatant (pf2e refuses it: EncounterPF2e.createEmbeddedDocuments drops a minion-trait
// actor, #4077/#4089), so a hit on its token reached no module seam. `companionStandInFor(combat, token)` finds the lord's combatant and a stand-in for the token, and
// `moduleCombatFor` (reaction-intercept.mjs) returns `{ combat, target: standIn }` through it.
// LIVE shapes (the #4015/#4077 verifier facts): the pair flag is `{ actorId, tokenId }` on BOTH actors, read with `getFlag(MODULE, "unitedCompanion")`; an animal companion is an
// NPC with traits [animal, minion]; two unlinked tokens of one base actor share `actor.id` (the recorded `tokenId` decides); the companion token is on the scene
// (`scene.tokens`) with no entry in `combat.combatants`.
// (No sound pack names, made-up creatures.)
import { describe, it, expect, vi, beforeEach } from "vitest";
import { companionStandInFor, UNITED_FLAG } from "../scripts/united-companions.mjs";
import * as mod from "../scripts/reaction-intercept.mjs";

const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;

function actorOf(id, { flags = {}, type = "npc", hp = 20, uuid = `Actor.${id}` } = {}) {
  const f = { [MODULE]: { ...flags } };
  return {
    id, uuid, type, level: 5, name: id, hasPlayerOwner: false, items: [], conditions: [], hasCondition: () => false, attributes: { shield: null },
    flags: f, getFlag: (m, k) => f[m]?.[k], statuses: new Set(),
    system: { details: { level: { value: 5 } }, actions: [], attributes: { hp: { value: hp } }, movement: { speeds: { land: { value: 30 } } }, traits: { value: type === "npc" ? ["animal", "minion"] : [] } },
    applyDamage: vi.fn(async () => {}),
    createEmbeddedDocuments: async (_t, docs) => docs.map((d, i) => ({ id: `fx${i}`, ...d })),
    deleteEmbeddedDocuments: async () => {},
  };
}
function tokenOf(id, actor, { x = 0, y = 0, disposition = -1 } = {}) {
  return { id, name: `${id} token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition, actor, move: async function (c) { Object.assign(this, c); } };
}
const strike = () => ({ type: "strike", ready: true, slug: "sword", label: "sword", traits: [], item: { slug: "sword", isRanged: false, system: { attackEffects: { value: [] } } }, variants: [{ roll: async () => {} }], damage: async () => ({ total: 6 }) });
/** A lord combatant (AI champion) whose pair flag names the companion token, a companion token with no combatant, and a module combat holding only the lord (and a PC attacker). */
function world({ pairBothWays = true, companionTokenId = "ct1", flagTokenId = "ct1", lordDefeated = false, moduleFlag = true, extraCompanions = [], companionHp = 20, withChampion = true } = {}) {
  const lordActor = actorOf("lord-actor", { type: "character", flags: { [UNITED_FLAG]: { actorId: "wolf-base", tokenId: flagTokenId } } });
  if (withChampion) lordActor.items = [{ type: "action", name: "Retributive Strike", system: { actionType: { value: "reaction" }, rules: [] } }];
  lordActor.system.actions = [strike()];
  const lordToken = tokenOf("lt1", lordActor, { x: 0, y: 0 });
  const wolfActor = actorOf("wolf-base", { hp: companionHp, flags: pairBothWays ? { [UNITED_FLAG]: { actorId: "lord-actor", tokenId: "lt1" } } : {} });
  const wolfToken = tokenOf(companionTokenId, wolfActor, { x: 100, y: 100 });
  const pcActor = actorOf("pc-actor", { type: "character" });
  pcActor.hasPlayerOwner = true;
  const pcToken = tokenOf("pt1", pcActor, { x: 100, y: 0, disposition: 1 });
  const mk = (id, actor, token, agent) => ({ id, name: id, tokenId: token.id, isDefeated: id === "lord" ? lordDefeated : false, token, actor, getFlag: (_m, k) => (k === "agentControlled" ? agent : undefined) });
  const lord = mk("lord", lordActor, lordToken, true);
  const pc = mk("pc", pcActor, pcToken, false);
  const flags = moduleFlag ? { dungeonSlot: 1 } : {};
  const tokens = [lordToken, wolfToken, pcToken, ...extraCompanions];
  const combatants = Object.assign([lord, pc], { get: (id) => [lord, pc].find((c) => c.id === id) });
  const combat = {
    id: "combat1", round: 1, turn: 0, started: true, combatants, combatant: null,
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: Object.assign(tokens, { get: (id) => tokens.find((t) => t.id === id) }) },
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; }, flags,
  };
  return { lord, pc, lordActor, wolfActor, wolfToken, pcActor, combat };
}

describe.each([["#4113 Task 2: companionStandInFor"]])("%s", () => {
  it("a hit on a united companion token finds the lord's combatant and a stand-in for the token", () => {
    const w = world();
    const out = companionStandInFor(w.combat, w.wolfToken);
    expect(out.combatant).toBe(w.lord);
    expect(out.standIn).toMatchObject({ id: "ct1", token: w.wolfToken, actor: w.wolfActor, isDefeated: false, tokenOnly: true, name: "ct1 token" });
  });
  it("a minion that is not a united companion (no pair flag, or only one half) finds nothing", () => {
    const half = world({ pairBothWays: false });
    expect(companionStandInFor(half.combat, half.wolfToken)).toBeNull();
    const lone = world();
    const other = { ...lone.wolfToken, id: "ct9", actor: actorOf("stray") };
    expect(companionStandInFor(lone.combat, other)).toBeNull();
    expect(companionStandInFor(lone.combat, null)).toBeNull();
  });
  it("a companion whose own flag names ANOTHER token (a half-matched pair) is not the lord's companion", () => {
    const w = world();
    w.wolfActor.flags[MODULE][UNITED_FLAG] = { actorId: "lord-actor", tokenId: "someone-else" };
    expect(companionStandInFor(w.combat, w.wolfToken)).toBeNull();
  });
  it("two unlinked companion tokens of one base actor: the recorded token id decides", () => {
    const w = world();
    const twin = tokenOf("ct2", w.wolfActor, { x: 200, y: 200 }); // same base actor id, different token
    w.combat.scene.tokens.push(twin);
    expect(companionStandInFor(w.combat, twin)).toBeNull();
    expect(companionStandInFor(w.combat, w.wolfToken)?.standIn.id).toBe("ct1");
  });
  it("a lord that is defeated, or whose combat is not a module combat, finds nothing; a companion at 0 HP is not found as a companion to defend", () => {
    expect(companionStandInFor(world({ lordDefeated: true }).combat, world().wolfToken)).toBeNull();
    const w = world({ lordDefeated: true });
    expect(companionStandInFor(w.combat, w.wolfToken)).toBeNull();
    const dead = world({ companionHp: 0 });
    expect(companionStandInFor(dead.combat, dead.wolfToken)).toBeNull();
  });
  it("a token that has a real combatant is not a stand-in case (the real combatant path wins)", () => {
    const w = world();
    const real = { id: "wolfc", name: "wolf", tokenId: "ct1", isDefeated: false, token: w.wolfToken, actor: w.wolfActor, getFlag: () => undefined };
    w.combat.combatants.push(real);
    expect(companionStandInFor(w.combat, w.wolfToken)).toBeNull();
  });
  it("never throws on rubbish", () => {
    expect(companionStandInFor(null, null)).toBeNull();
    expect(companionStandInFor({}, {})).toBeNull();
    expect(companionStandInFor({ combatants: 5, scene: 7 }, { id: 1, actor: {} })).toBeNull();
  });
});

function installStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { calls: [], create: async (d) => { ChatMessage.calls.push(d); return { id: "m", ...d }; }, getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} }, users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get() { return null; } }, combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    settings: { get: (_m, key) => (key === "reactionInterception" ? true : ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key]) },
    packs: { get: () => null }, system: { version: "8.7.2" }, pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } },
  };
  mod.resetInterceptionState({ verified: true });
}
const cardArgs = (over = {}) => ({ damage: { total: 10, instances: [{ type: "slashing" }] }, token: { id: "ct1" }, skipIWR: false, rollOptions: new Set(["origin:item:type:weapon"]), shieldBlockRequest: false, outcome: "success", ...over });

describe("#4113 Task 2: interceptDamage reaches a reactor through a companion token with no combatant", () => {
  beforeEach(installStubs);
  it("a PC's Strike on the united companion token gives its lord's champion reaction (the ally protection of #1392) the hit", async () => {
    const w = world();
    game.combats.contents.push(w.combat);
    const out = await mod.interceptDamage(w.wolfActor, cardArgs({ item: { type: "weapon", actor: w.pcActor } }));
    expect(out?.__allyProtection).toMatchObject({ resistance: 7 });
    expect(w.combat.flags.reactionUsed).toEqual({ lord: 1 });
  });
  it("a hit on a minion that is not a united companion changes nothing (null, nothing spent)", async () => {
    const w = world({ pairBothWays: false });
    game.combats.contents.push(w.combat);
    expect(await mod.interceptDamage(w.wolfActor, cardArgs({ item: { type: "weapon", actor: w.pcActor } }))).toBeNull();
    expect(w.combat.flags.reactionUsed).toBeUndefined();
  });
  it("a lord that is defeated: no crash, nothing", async () => {
    const w = world({ lordDefeated: true });
    game.combats.contents.push(w.combat);
    expect(await mod.interceptDamage(w.wolfActor, cardArgs({ item: { type: "weapon", actor: w.pcActor } }))).toBeNull();
  });
});
