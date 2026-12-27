// tests/soul-feeding-confirm-gate.test.mjs
// #2144: Soul Feeding (Shroudwing, real pf2e 8.7.2 text) goes through the #1188 soul-confirm gate like Drain Soul and Trap Soul: with
// soulAbilitiesOnPcs = confirm a dying PC target gets a GM card and nothing rolls until Allow; never drops it for a PC; automatic and a
// non-PC target are unchanged. Real getPendingAgentTurn / applyAgentDecision / answerSoulConfirm; the real item from the corpse-exceptions slice.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  applyAgentDecision, getPendingAgentTurn, requestSoulConfirm, answerSoulConfirm, resolveSoulConfirmTimeout,
} from "../scripts/dungeon-combat.mjs";
import { buildSoulStakesText, SOUL_CONFIRM_FAMILIES, soulConfirmRecord } from "../scripts/soul-confirm.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const slice = JSON.parse(readFileSync(new URL("./fixtures/npc-corpse-exceptions-slice.json", import.meta.url), "utf8"));
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
const CAND = "npcSelf:sf1:pc";
const PICKS = [{ type: "npcSelf", slug: "soul-feeding", targetId: "pc", rationale: "feed" }];
let settings;

function world({ mode = "confirm", party = ["pc", "pc2"] } = {}) {
  settings = { movementStepDelayMs: 0, soulAbilitiesOnPcs: mode, dungeonRuns: {} };
  globalThis.game.settings = { get: (_m, key) => settings[key] };
  globalThis.game.actors = { party: { members: party.map((id) => ({ id, type: "character", uuid: `Actor.${id}` })) } };
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.user.isGM = true;
  globalThis.game.i18n = { format: (key, data) => `${key}|${JSON.stringify(data ?? {})}`, localize: (k) => k };
  globalThis.ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
}

function victim(id, gx, { dying = 2, outcome = "failure", type = "character" } = {}) {
  const c = makeCombatant({ id, gx, gy: 1, disposition: 1, type });
  const cond = { dying: { value: dying } };
  c.actor.getCondition = (slug) => cond[slug] ?? null;
  c.actor.increaseCondition = vi.fn(async (slug) => { cond[slug] = { value: (cond[slug]?.value ?? 0) + 1 }; });
  c.actor.saves = { will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(outcome) })) } };
  c.actor.setFlag = vi.fn(async () => {});
  c.actor.getFlag = () => undefined;
  c.token.setFlag = vi.fn(async () => {});
  c.token.getFlag = () => undefined;
  return c;
}

function setup({ others, picks = PICKS } = {}) {
  const row = slice.entries.find((e) => e.name === "Soul Feeding");
  const item = { ...structuredClone(row.item), id: "sf1", slug: null, uuid: "Actor.wing.Item.sf1", update: vi.fn(), toMessage: vi.fn(async () => {}) };
  const wing = makeCombatant({ id: "wing", gx: 2, gy: 1, disposition: -1, action: [item] });
  wing.actor.items = [item];
  wing.actor.getFlag = () => undefined;
  wing.actor.system.attributes = { hp: { value: 10, max: 40 } };
  wing.actor.applyDamage = vi.fn(async () => {});
  const targets = others ?? [victim("pc", 1)];
  const combat = makeCombat(wing, targets, { picks, actionsRemaining: 3, width: 12 });
  combat.turns = [wing, ...targets];
  combat.nextTurn = vi.fn(async () => {});
  globalThis.game.combats = { get: (id) => (id === combat.id ? combat : undefined), has: (id) => id === combat.id, contents: [combat] };
  return { combat, wing, item, target: targets[0] };
}

const cards = () => globalThis.ChatMessage.create.mock.calls.map(([m]) => m).filter((m) => m?.flags?.[MODULE_ID]?.soulConfirm);
const pendingMap = (combat) => combat.getFlag(MODULE_ID, "pendingReactions") ?? {};
const cardMessage = () => ({ content: cards().at(-1)?.content ?? "", update: vi.fn(async function (d) { this.content = d.content ?? this.content; }) });

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { create: vi.fn(async (data) => ({ id: "m1", ...data })), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.foundry.utils.escapeHTML = (s) => String(s);
  globalThis.foundry.utils.randomID = () => "conf1";
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_000_000);
  world();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("the family list and the stakes text", () => {
  it("SOUL_CONFIRM_FAMILIES holds the three gated families and is frozen", () => {
    expect([...SOUL_CONFIRM_FAMILIES]).toEqual(["dyingDrain", "dyingTrap", "dyingFeed"]);
    expect(Object.isFrozen(SOUL_CONFIRM_FAMILIES)).toBe(true);
  });
  it("Soul Feeding's stakes read the descriptor's own DC, dying increase and heal formula", () => {
    const text = buildSoulStakesText({ family: "dyingFeed", target: "Valeros", dc: 18, dying: 2, dyingIncrease: 1, healFormula: "2d8" });
    expect(text).toBe("raises Valeros's dying by 1 on a failed Will DC 18 save (currently dying 2) and heals 2d8; a dying value of 4 means death");
  });
  it("Drain Soul's and Trap Soul's stakes are unchanged", () => {
    expect(buildSoulStakesText({ family: "dyingDrain", target: "V", dc: 25, dying: 3, doomed: 0, doomedByDegree: { failure: 1, criticalFailure: 3 }, restrictRank: 8 })).toMatch(/raises V's Doomed by 1-3 on a failed Will DC 25/);
    expect(buildSoulStakesText({ family: "dyingTrap", target: "V", dc: 30, drained: 2 })).toMatch(/Fortitude DC 30/);
  });
  it("the pending record carries the family when given one", () => {
    const rec = soulConfirmRecord({ abilitySlug: "soul-feeding", actorId: "a", targetId: "t", candidateId: "c", round: 1, turn: 0, timeoutS: 120, now: 0, family: "dyingFeed" });
    expect(rec.family).toBe("dyingFeed");
    expect("family" in soulConfirmRecord({ abilitySlug: "x", actorId: "a", targetId: "t", candidateId: "c", round: 1, turn: 0, timeoutS: 1, now: 0 })).toBe(false);
  });
});

describe("the hold (#2144)", () => {
  it("confirm + a dying PC: offered with needsConfirm, a GM card posts and nothing rolls or is spent", async () => {
    const { combat, target, item } = setup();
    const pending = await getPendingAgentTurn(combat);
    expect(pending.candidates.find((c) => c.id === CAND)).toMatchObject({ needsConfirm: true, family: "dyingFeed" });
    expect(pending.candidates.find((c) => c.id === CAND).summary).toMatch(/requires GM confirmation/);
    expect(await applyAgentDecision(combat, "wing", CAND, "feed", { source: "model" })).toBeNull();
    expect(cards()).toHaveLength(1);
    expect(cards()[0].content).toContain("Will DC 18");
    expect(cards()[0].content).toContain("dying 2");
    expect(cards()[0].content).toContain("dying by 1"); // the descriptor's own increase and heal formula, not placeholders
    expect(cards()[0].content).toContain("heals 2d8");
    expect(pendingMap(combat).conf1).toMatchObject({ kind: "soulAbility", abilitySlug: "soul-feeding", targetId: "pc", status: "pending", family: "dyingFeed" });
    expect(turnState(combat)).toMatchObject({ pendingConfirm: "conf1", actionsRemaining: 3 });
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
  });
  it("automatic: offered with no needsConfirm, no card, and it runs as before", async () => {
    world({ mode: "automatic" });
    const { combat, target } = setup();
    const pending = await getPendingAgentTurn(combat);
    expect(pending.candidates.find((c) => c.id === CAND).needsConfirm).toBeUndefined();
    await applyAgentDecision(combat, "wing", CAND, "feed");
    expect(cards()).toEqual([]);
    expect(target.actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });
  it("never: dropped for a PC target", async () => {
    world({ mode: "never" });
    const { combat, target } = setup();
    const pending = await getPendingAgentTurn(combat);
    expect(pending.candidates.some((c) => c.id === CAND)).toBe(false);
    expect(await applyAgentDecision(combat, "wing", CAND, null)).toBeNull();
    expect(cards()).toEqual([]);
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
  });
  it("a dying NPC target is never gated, in confirm mode", async () => {
    const monster = victim("orc", 1, { type: "npc" });
    const { combat } = setup({ others: [monster], picks: [{ type: "npcSelf", slug: "soul-feeding", targetId: "orc" }] });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.candidates.find((c) => c.id === "npcSelf:sf1:orc").needsConfirm).toBeUndefined();
    await applyAgentDecision(combat, "wing", "npcSelf:sf1:orc", null);
    expect(cards()).toEqual([]);
    expect(monster.actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });
  it("requestSoulConfirm under never excludes the Soul Feeding pair (it does not run it)", async () => {
    const { combat, wing, target } = setup();
    world({ mode: "never" });
    expect(await requestSoulConfirm(combat, wing, { id: CAND, slug: "soul-feeding", targetId: "pc", family: "dyingFeed", itemId: "sf1" })).toEqual({ excluded: true });
    expect(turnState(combat)).toMatchObject({ excludedCandidates: [{ abilitySlug: "soul-feeding", targetId: "pc" }] });
    expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
  });
});

describe("resolution (#2144)", () => {
  async function held(opts) {
    const s = setup(opts);
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "wing", CAND, "feed", { source: "model" });
    return s;
  }
  it("Allow runs Soul Feeding itself (the Will save, dying up by 1), once, with no second card", async () => {
    const { combat, target, item } = await held();
    expect(await answerSoulConfirm("combat-1", "conf1", "allow", { cardMessage: cardMessage(), resume: vi.fn() })).toBe("allowed");
    expect(target.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(target.actor.increaseCondition).toHaveBeenCalledWith("dying");
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(cards()).toHaveLength(1);
    expect(pendingMap(combat).conf1.status).toBe("allowed");
  });
  it("Decline and timeout apply nothing and exclude the pair", async () => {
    for (const settle of [(combat) => answerSoulConfirm("combat-1", "conf1", "decline", { cardMessage: cardMessage(), resume: vi.fn() }), (combat) => resolveSoulConfirmTimeout(combat, "conf1", { resume: vi.fn() })]) {
      const { combat, target } = await held();
      await settle(combat);
      expect(target.actor.saves.will.roll).not.toHaveBeenCalled();
      expect(turnState(combat)).toMatchObject({ pendingConfirm: null, actionsRemaining: 3, excludedCandidates: [{ abilitySlug: "soul-feeding", targetId: "pc" }] });
    }
  });
  it("the pending record names Soul Feeding's family, which the declined log and the resume read (not a hardcoded Drain Soul)", async () => {
    const { combat } = await held();
    await answerSoulConfirm("combat-1", "conf1", "decline", { cardMessage: cardMessage(), resume: vi.fn() });
    expect(pendingMap(combat).conf1.family).toBe("dyingFeed");
  });
  it("Allow for the rest of this combat is keyed by the ability slug and stops repeat cards", async () => {
    const pc2 = victim("pc2", 3);
    const { combat, wing } = await held({ others: [victim("pc", 1), pc2], picks: [...PICKS, { type: "npcSelf", slug: "soul-feeding", targetId: "pc2" }] });
    expect(await answerSoulConfirm("combat-1", "conf1", "always", { cardMessage: cardMessage(), resume: vi.fn(), apply: vi.fn(async () => null) })).toBe("alwaysAllowed");
    expect(combat.getFlag(MODULE_ID, "soulAlwaysAllowed")).toEqual({ "soul-feeding": true });
    expect(await requestSoulConfirm(combat, wing, { id: "npcSelf:sf1:pc2", slug: "soul-feeding", targetId: "pc2", family: "dyingFeed", itemId: "sf1" })).toEqual({ proceed: true });
    expect(cards()).toHaveLength(1);
  });
});
