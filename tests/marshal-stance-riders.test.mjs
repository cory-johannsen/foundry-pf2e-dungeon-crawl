// #3326: Marshal stance riders. Fixtures use the LIVE shape: attack-card options are an Array, an unlinked NPC speaker carries no
// `speaker.token` (#3154), effects sit in `itemTypes.effect` with a slug; one compendium-shaped effect has a name only.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { holdsDevrins, devrinsTrigger, onDevrinsAttack, registerMarshalStanceHooks, DEVRINS } from "../scripts/marshal-stance-riders.mjs";

const effect = (slug, name) => ({ type: "effect", slug, name });
const actorWith = (effects = [], extra = {}) => ({ id: "a1", type: "npc", itemTypes: { effect: effects }, items: effects, ...extra });

describe("holdsDevrins", () => {
  it("true for the live effect by slug", () => expect(holdsDevrins(actorWith([effect(DEVRINS.effectSlug, "Effect: Devrin's Cunning Stance")]))).toBe(true));
  it("true for a compendium-shaped effect with a name only", () => expect(holdsDevrins(actorWith([{ type: "effect", name: DEVRINS.effectName }]))).toBe(true));
  it("true for the marshal's own Stance item", () => expect(holdsDevrins({ itemTypes: { effect: [] }, items: [{ type: "action", name: DEVRINS.stanceName }] })).toBe(true));
  it("false for another effect or none", () => {
    expect(holdsDevrins(actorWith([effect("effect-strategist-stance", "Effect: Strategist Stance")]))).toBe(false);
    expect(holdsDevrins(actorWith())).toBe(false);
    expect(holdsDevrins(null)).toBe(false);
  });
});

const attackCard = (over = {}, ctx = {}) => ({
  id: "m1",
  speaker: { scene: "s1", actor: "a1" },
  flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome: "success", options: ["target:condition:off-guard", "action:strike"], target: { actor: "Actor.v1", token: "Scene.s1.Token.vt" }, ...ctx } } },
  ...over,
});

describe("devrinsTrigger", () => {
  it("returns the victim token id for a Strike success and critical success with the option", () => {
    expect(devrinsTrigger(attackCard())).toEqual({ victimTokenId: "vt" });
    expect(devrinsTrigger(attackCard({}, { outcome: "criticalSuccess" }))).toEqual({ victimTokenId: "vt" });
  });
  it("reads a Set of options too", () => expect(devrinsTrigger(attackCard({}, { options: new Set(["target:condition:off-guard"]) }))).toEqual({ victimTokenId: "vt" }));
  it("null for a miss, a failure, a spell attack, a hit without the option, a non-attack card", () => {
    expect(devrinsTrigger(attackCard({}, { outcome: "failure" }))).toBeNull();
    expect(devrinsTrigger(attackCard({}, { outcome: "criticalFailure" }))).toBeNull();
    expect(devrinsTrigger(attackCard({}, { action: "cast-a-spell", options: ["target:condition:off-guard", "action:cast-a-spell"] }))).toBeNull();
    expect(devrinsTrigger(attackCard({}, { options: ["action:strike"] }))).toBeNull();
    expect(devrinsTrigger(attackCard({}, { type: "skill-check" }))).toBeNull();
    expect(devrinsTrigger({})).toBeNull();
  });
  it("null when the card has no target token", () => expect(devrinsTrigger(attackCard({}, { target: null }))).toBeNull());
});

describe("onDevrinsAttack", () => {
  let combat, victim, attacker, deps;
  beforeEach(() => {
    vi.resetModules();
    attacker = { id: "c-att", actor: actorWith([effect(DEVRINS.effectSlug, DEVRINS.effectName)]), isDefeated: false };
    victim = { id: "c-vic", tokenId: "vt", name: "Goblin", isDefeated: false, actor: { type: "npc" } };
    combat = { id: "cb", round: 3, scene: { id: "s1", tokens: new Map([["vt", { id: "vt" }]]) }, combatants: [attacker, victim], getFlag: (_m, k) => (k === "dungeonSlot" ? 1 : undefined) };
    deps = { isGm: () => true, markReactionUsed: vi.fn(), post: vi.fn(), whisperGm: vi.fn(), combats: () => [combat] };
    globalThis.game = { combats: { contents: [combat] } };
    attacker.actor.id = "a1";
  });
  const msg = (id) => attackCard({ id, speaker: { scene: "s1", actor: "a1" } });

  it("locks the reaction once with (combat, victim.id, round), and only once per message id", async () => {
    expect(await onDevrinsAttack(msg("mm1"), deps)).toBe(true);
    expect(deps.markReactionUsed).toHaveBeenCalledTimes(1);
    expect(deps.markReactionUsed).toHaveBeenCalledWith(combat, "c-vic", 3);
    expect(deps.post).toHaveBeenCalledTimes(1);
    await onDevrinsAttack(msg("mm1"), deps);
    expect(deps.markReactionUsed).toHaveBeenCalledTimes(1);
  });
  it("an attacker without the effect locks nothing", async () => {
    attacker.actor = actorWith();
    attacker.actor.id = "a1";
    expect(await onDevrinsAttack(msg("mm2"), deps)).toBe(false);
    expect(deps.markReactionUsed).not.toHaveBeenCalled();
  });
  it("a defeated victim is not locked", async () => {
    victim.isDefeated = true;
    expect(await onDevrinsAttack(msg("mm3"), deps)).toBe(false);
    expect(deps.markReactionUsed).not.toHaveBeenCalled();
  });
  it("a player-character victim: no flag write, exactly one GM whisper", async () => {
    victim.actor = { type: "character" };
    expect(await onDevrinsAttack(msg("mm4"), deps)).toBe(false);
    expect(deps.markReactionUsed).not.toHaveBeenCalled();
    expect(deps.whisperGm).toHaveBeenCalledTimes(1);
    expect(deps.post).not.toHaveBeenCalled();
  });
  it("a non-GM client does nothing", async () => {
    deps.isGm = () => false;
    expect(await onDevrinsAttack(msg("mm5"), deps)).toBe(false);
    expect(deps.markReactionUsed).not.toHaveBeenCalled();
  });
  it("a spell attack from the marshal's ally does not lock", async () => {
    const m = attackCard({ id: "mm6" }, { action: "cast-a-spell", options: ["target:condition:off-guard", "action:cast-a-spell"] });
    expect(await onDevrinsAttack(m, deps)).toBe(false);
    expect(deps.markReactionUsed).not.toHaveBeenCalled();
  });
  it("never throws on a dependency failure", async () => {
    deps.markReactionUsed = vi.fn().mockRejectedValue(new Error("boom"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await onDevrinsAttack(msg("mm7"), deps)).toBe(false);
    spy.mockRestore();
  });
});

describe("registration", () => {
  it("registers a createChatMessage hook that reaches the handler", () => {
    const on = vi.fn();
    globalThis.Hooks = { on };
    registerMarshalStanceHooks();
    expect(on).toHaveBeenCalledWith("createChatMessage", expect.any(Function));
  });
  it("module.mjs registers it through safeRegister", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain('safeRegister("registerMarshalStanceHooks", () => registerMarshalStanceHooks());');
  });
});
