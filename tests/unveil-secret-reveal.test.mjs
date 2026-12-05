import { describe, it, expect, vi } from "vitest";
import { installCheckRollWrapper, rerollDeciderFor, unveilSecretDecision } from "../scripts/check-roll-intercept.mjs";
import { aiRevealPolicy } from "../scripts/unveil-secret.mjs";

// #1612: the Unveil Secret reveal through the Check.roll wrapper.
const MODULE = "pf2e-dungeon-crawl";
const FLAG_KEY = `flags.${MODULE}.unveilSecretReveal`;

const marker = (over = {}) => ({
  id: "m1",
  isExpired: false,
  flags: { [MODULE]: { unveilSecret: { sourceTokenId: "dt", sourceActorUuid: "Actor.dragon", sourceCombatantId: "cd", lockedCondition: "frightened" } } },
  ...over,
});

function world({ effects = [marker()], dragonDefeated = false, withDragon = true, withRoller = true } = {}) {
  const pcActor = { id: "pc-actor", itemTypes: { effect: effects } };
  const roller = { id: "cpc", tokenId: "pt", isDefeated: false, actor: pcActor };
  const dragon = { id: "cd", tokenId: "dt", isDefeated: dragonDefeated, actor: { id: "dragon-actor" } };
  const combat = { id: "cmb", round: 3, combatants: [...(withRoller ? [roller] : []), ...(withDragon ? [dragon] : [])] };
  return { combat, roller, dragon, pcActor };
}

const collab = (over = {}) => ({
  isAi: vi.fn(() => true),
  policy: aiRevealPolicy,
  prompt: vi.fn(async () => true),
  spend: vi.fn(async () => {}),
  reactionAvailable: vi.fn(() => true),
  end: vi.fn(async () => {}),
  ...over,
});

const ctxOf = (over = {}) => ({ type: "attack-roll", token: { id: "pt" }, dc: { value: 20 }, createMessage: true, options: new Set(), ...over });
const check = { slug: "strike" };
const decide = (w, c, over = {}) =>
  rerollDeciderFor(w.combat, { collectOptions: () => [], unveilSecret: c, randomId: () => "rid", ...(over.deps ?? {}) })(check, ctxOf(over.ctx));

describe("unveil reveal decision (#1612)", () => {
  it("an AI dragon reveals on an attack roll: rolls twice, the LOWER result wins, ties keep the first", async () => {
    const w = world();
    const c = collab();
    const d = await decide(w, c);
    expect(d.reroll).toBe(true);
    const hi = { total: 18 };
    const lo = { total: 7 };
    expect(d.pick(hi, lo)).toBe(lo);
    expect(d.pick(lo, hi)).toBe(lo);
    const tie = { total: 7 };
    expect(d.pick(lo, tie)).toBe(lo);
    expect(d.describe(hi, lo, lo)).toContain("Unveil Secret");
    expect(d.describe(hi, lo, lo)).toContain("18 / 7");
  });

  it("onReroll spends the dragon's reaction once; onPosted ends the marker; the commit record rides the card", async () => {
    const w = world();
    const c = collab();
    const d = await decide(w, c);
    expect(c.spend).not.toHaveBeenCalled();
    await d.onReroll({ total: 18 });
    expect(c.spend).toHaveBeenCalledTimes(1);
    expect(c.spend).toHaveBeenCalledWith(w.combat, w.dragon);
    await d.onPosted({ total: 18 }, { total: 7 }, { total: 7 });
    expect(c.end).toHaveBeenCalledWith(w.pcActor.itemTypes.effect[0]);
    expect(d.flags[FLAG_KEY]).toEqual({ commitId: "rid", combatId: "cmb", dragonId: "cd", rollerId: "cpc", markerId: "m1", round: 3 });
  });

  it("applies to a saving throw too, and to any check a human dragon chooses to reveal on", async () => {
    expect((await decide(world(), collab(), { ctx: { type: "saving-throw", domains: ["will"] } })).reroll).toBe(true);
    const human = collab({ isAi: () => false });
    expect((await decide(world(), human, { ctx: { type: "perception-check" } })).reroll).toBe(true);
    expect(human.prompt).toHaveBeenCalledTimes(1);
  });

  it("an AI dragon holds on Perception, skill and flat checks", async () => {
    for (const type of ["perception-check", "skill-check", "flat-check"]) {
      const c = collab();
      expect(await decide(world(), c, { ctx: { type } })).toBeNull();
      expect(c.prompt).not.toHaveBeenCalled();
    }
  });

  it("nothing without a live marker, a dragon, a reaction, or a roller combatant", async () => {
    expect(await decide(world({ effects: [] }), collab())).toBeNull();
    expect(await decide(world({ effects: [marker({ isExpired: true })] }), collab())).toBeNull();
    expect(await decide(world({ withDragon: false }), collab())).toBeNull();
    expect(await decide(world({ dragonDefeated: true }), collab())).toBeNull();
    expect(await decide(world({ withRoller: false }), collab())).toBeNull();
    expect(await decide(world(), collab({ reactionAvailable: () => false }))).toBeNull();
  });

  it("a human dragon that holds, or whose prompt fails or times out, rolls once and spends nothing", async () => {
    for (const prompt of [async () => false, async () => { throw new Error("timeout"); }]) {
      const c = collab({ isAi: () => false, prompt });
      vi.spyOn(console, "warn").mockImplementation(() => {});
      expect(await decide(world(), c)).toBeNull();
      expect(c.spend).not.toHaveBeenCalled();
      expect(c.end).not.toHaveBeenCalled();
    }
  });

  it("another reroll decision on the same roll wins (Cat's Luck for a save): no reveal is offered", async () => {
    const w = world();
    const c = collab();
    const opt = { reactor: { id: "cat" }, def: { id: "shift-fate", label: "Shift Fate", priority: 0 }, ctx: {} };
    const d = await decide(w, c, { ctx: { type: "saving-throw", domains: ["will"] }, deps: { collectOptions: () => [opt] } });
    expect(d.flags).toHaveProperty([`flags.${MODULE}.saveRerollReaction`]);
    expect(d.flags).not.toHaveProperty([FLAG_KEY]);
    expect(c.reactionAvailable).not.toHaveBeenCalled();
  });

  it("without the collaborator, behavior is unchanged (an attack roll is never held)", () => {
    expect(rerollDeciderFor(world().combat, { collectOptions: () => [] })(check, ctxOf())).toBeNull();
  });

  it("unveilSecretDecision is null for a creature that is not marked", () => {
    const w = world({ effects: [] });
    expect(unveilSecretDecision(w.combat, w.roller, check, ctxOf(), collab(), () => "x")).toBeNull();
  });
});

describe("unveil reveal through the Check.roll wrapper (#1612)", () => {
  it("rolls twice, posts ONE card with the lower roll, spends once and ends the marker", async () => {
    const w = world();
    const c = collab();
    const rolls = [{ total: 18, toMessage: vi.fn() }, { total: 7, toMessage: vi.fn() }];
    const original = vi.fn(async () => rolls.shift());
    const checkClass = { roll: original };
    installCheckRollWrapper({
      checkClass,
      rerollDecider: (ck, ctx) => rerollDeciderFor(w.combat, { collectOptions: () => [], unveilSecret: c, randomId: () => "rid" })(ck, ctx),
      holdTimeoutMs: 1000,
    });
    const result = await checkClass.roll(check, ctxOf());
    expect(original).toHaveBeenCalledTimes(2);
    expect(original.mock.calls[1][1].isReroll).toBe(true);
    expect(result.total).toBe(7);
    expect(c.spend).toHaveBeenCalledTimes(1);
    expect(c.end).toHaveBeenCalledTimes(1);
  });

  it("a held roll (policy false) is one normal roll with nothing spent", async () => {
    const w = world();
    const c = collab();
    const original = vi.fn(async () => ({ total: 12 }));
    const checkClass = { roll: original };
    installCheckRollWrapper({
      checkClass,
      rerollDecider: (ck, ctx) => rerollDeciderFor(w.combat, { collectOptions: () => [], unveilSecret: c })(ck, ctx),
      holdTimeoutMs: 1000,
    });
    await checkClass.roll(check, ctxOf({ type: "perception-check" }));
    expect(original).toHaveBeenCalledTimes(1);
    expect(c.spend).not.toHaveBeenCalled();
    expect(c.end).not.toHaveBeenCalled();
  });

  it("a prompt that outlives the hold timeout counts as Hold: one roll, nothing spent", async () => {
    const w = world();
    const c = collab({ isAi: () => false, prompt: () => new Promise(() => {}) });
    const original = vi.fn(async () => ({ total: 12 }));
    const checkClass = { roll: original };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    installCheckRollWrapper({
      checkClass,
      rerollDecider: (ck, ctx) => rerollDeciderFor(w.combat, { collectOptions: () => [], unveilSecret: c })(ck, ctx),
      holdTimeoutMs: 20,
    });
    await checkClass.roll(check, ctxOf());
    expect(original).toHaveBeenCalledTimes(1);
    expect(c.spend).not.toHaveBeenCalled();
  });
});

import { askUnveilReveal, registerUnveilSecretSocket } from "../scripts/unveil-secret.mjs";
import { applyOutcomeEffects } from "../scripts/save-outcome-effects.mjs";

describe("reveal prompt and GM relay (#1612)", () => {
  const info = { dragonName: "Whisper Dragon", targetName: "Seoni", checkLabel: "Perception check", timeoutMs: 50 };

  it("on the GM client the dialog answers directly; Hold, close and timeout are false", async () => {
    expect(await askUnveilReveal(info, { isGm: () => true, dialog: async () => "reveal" })).toBe(true);
    expect(await askUnveilReveal(info, { isGm: () => true, dialog: async () => "hold" })).toBe(false);
    expect(await askUnveilReveal(info, { isGm: () => true, dialog: async () => null })).toBe(false);
    expect(await askUnveilReveal(info, { isGm: () => true, dialog: () => new Promise(() => {}) })).toBe(false);
  });

  it("on a player client the question goes to the active GM over the socket and the answer comes back", async () => {
    const handlers = [];
    const emitted = [];
    const socket = { on: (_ch, fn) => handlers.push(fn), emit: (_ch, msg) => { emitted.push(msg); handlers.forEach((h) => h(msg, "x")); } };
    // The GM client: receives the ask, shows its dialog, emits the answer.
    registerUnveilSecretSocket({ socket, isActiveGm: () => true, dialog: async () => "reveal" });
    // The player client: no GM role, uses the same bus.
    const answer = await askUnveilReveal({ ...info, timeoutMs: 500 }, { isGm: () => false, socket, randomId: () => "q1" });
    expect(emitted[0]).toMatchObject({ type: "unveil-secret-ask", id: "q1", dragonName: "Whisper Dragon" });
    expect(emitted.at(-1)).toMatchObject({ type: "unveil-secret-answer", id: "q1", reveal: true });
    expect(answer).toBe(true);
  });

  it("a player client with no answering GM times out as Hold", async () => {
    const socket = { on: () => {}, emit: () => {} };
    expect(await askUnveilReveal(info, { isGm: () => false, socket, randomId: () => "q2" })).toBe(false);
  });

  it("only the ACTIVE GM answers an ask", async () => {
    const handlers = [];
    const emitted = [];
    const socket = { on: (_ch, fn) => handlers.push(fn), emit: (_ch, msg) => emitted.push(msg) };
    const dialog = vi.fn(async () => "reveal");
    registerUnveilSecretSocket({ socket, isActiveGm: () => false, dialog });
    handlers[0]({ type: "unveil-secret-ask", id: "q3", dragonName: "d", targetName: "t", checkLabel: "c", timeoutMs: 50 }, "p");
    await Promise.resolve();
    expect(dialog).not.toHaveBeenCalled();
    expect(emitted).toEqual([]);
  });
});

describe("reveal by hand when the wrapper is not installed (#1612)", () => {
  const ctxWith = (whisper) => ({
    combatant: { id: "cd", name: "Whisper Dragon", token: { id: "dt" }, actor: { uuid: "Actor.d", level: 15 } },
    item: { name: "Unveil Secret" },
    target: { name: "Seoni", token: { id: "pt" }, actor: { uuid: "Actor.pc", itemTypes: { effect: [] }, createEmbeddedDocuments: async (_t, [s]) => [s] } },
    whisper,
  });

  it("notes the GM to roll twice and take the lower, only without the wrapper", async () => {
    const whisper = vi.fn();
    globalThis.game = { pf2e: { Check: { roll: () => {} } } };
    await applyOutcomeEffects(ctxWith(whisper), [{ kind: "unveilSecret", durationSeconds: 60 }]);
    expect(whisper).toHaveBeenCalledTimes(1);
    expect(whisper.mock.calls[0][0]).toMatch(/roll twice, take the lower/i);
    whisper.mockClear();
    globalThis.game = { pf2e: { Check: { roll: Object.assign(() => {}, { __pf2edcWrapped: true }) } } };
    await applyOutcomeEffects(ctxWith(whisper), [{ kind: "unveilSecret", durationSeconds: 60 }]);
    expect(whisper).not.toHaveBeenCalled();
  });
});
