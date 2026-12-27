import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { liveActor, liveCombatant, liveCombat } from "./helpers/live-grab-combat.mjs";
import { escapeGrabCandidates, executeEscapeGrab } from "../scripts/escape-grab.mjs";
import { runEscapeCritFailReaction, escapeRollTriggersReaction } from "../scripts/escape-crit-fail-reaction.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #3505: the module's own Escape roll (executeEscapeGrab) critically failing triggers the grabber's Savage / Tear Flesh reaction, the way a
// player's Escape card does (#1893). Live evidence (ops-verifier, v0.134.467): the AI hero's Escape logged "Fails to Escape (acrobatics vs DC 29,
// criticalFailure)" and no reaction fired, because the module's roll posts no `action:escape` card for handleEscapeCritFail to read.

describe("escapeRollTriggersReaction", () => {
  it("is true only for a critical failure of a skill roll", () => {
    expect(escapeRollTriggersReaction("athletics", "criticalFailure")).toBe(true);
    expect(escapeRollTriggersReaction("acrobatics", "criticalFailure")).toBe(true);
    for (const d of ["failure", "success", "criticalSuccess", null, undefined]) expect(escapeRollTriggersReaction("athletics", d), String(d)).toBe(false);
  });
  it("is false for the unarmed attack roll (not a skill check) and for no slug", () => {
    expect(escapeRollTriggersReaction("unarmed", "criticalFailure")).toBe(false);
    expect(escapeRollTriggersReaction(null, "criticalFailure")).toBe(false);
  });
});

describe("runEscapeCritFailReaction", () => {
  const roller = { id: "r" }; const combat = { id: "c" };
  it("collects with the critical failure outcome and resolves each option through the executor", async () => {
    const options = [{ reactor: { id: "g" } }];
    const collect = vi.fn(() => options);
    const execute = vi.fn(async () => ({}));
    const resolve = vi.fn(async (_c, event, run) => { await run(options[0], { note: "d" }); });
    const r = await runEscapeCritFailReaction(combat, roller, { collect, resolve, execute });
    expect(collect).toHaveBeenCalledWith(combat, roller, { outcome: "criticalFailure" });
    expect(resolve.mock.calls[0][1]).toEqual({ trigger: "escapeCritFail", mover: roller, options });
    expect(execute).toHaveBeenCalledWith(combat, options[0], roller, { note: "d" });
    expect(r).toEqual({ offered: 1 });
  });
  it("resolves nothing when no reaction is offered", async () => {
    const resolve = vi.fn();
    expect(await runEscapeCritFailReaction(combat, roller, { collect: () => [], resolve, execute: vi.fn() })).toEqual({ offered: 0 });
    expect(resolve).not.toHaveBeenCalled();
  });
  it("never throws (a failing collector or resolver)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await runEscapeCritFailReaction(combat, roller, { collect: () => { throw new Error("x"); } })).toEqual({ offered: 0 });
    expect(await runEscapeCritFailReaction(combat, roller, { collect: () => [{}], resolve: async () => { throw new Error("y"); } })).toEqual({ offered: 0 });
    expect(await runEscapeCritFailReaction(combat, roller, {})).toEqual({ offered: 0 });
  });
});

describe("executeEscapeGrab calls onCritFail (#3505)", () => {
  let say;
  beforeEach(() => {
    say = vi.fn(async () => {});
    globalThis.game = { ...(globalThis.game ?? {}), pf2e: { Modifier: class { constructor(o) { Object.assign(this, o); } } }, user: { isGM: true } };
  });
  const dress = (c, { athletics, acrobatics }) => {
    c.actor.type = "npc"; c.actor.hasPlayerOwner = false;
    c.actor.skills = { athletics: { mod: athletics, dc: { value: 10 + athletics } }, acrobatics: { mod: acrobatics, dc: { value: 10 + acrobatics } } };
    c.actor.getStatistic = (slug) => (slug === "athletics" ? { mod: athletics, dc: { value: 10 + athletics } } : null);
    return c;
  };
  const setup = () => {
    const g = dress(liveCombatant("g", { traits: ["monster"] }), { athletics: 12, acrobatics: 4 });
    const v = dress(liveCombatant("v", { conditions: ["grabbed"] }), { athletics: 9, acrobatics: 3 });
    const combat = liveCombat([g, v], { g: { targets: [{ targetId: "v", targetActorUuid: "Actor.v", limb: "claw", round: 1, condition: "grabbed" }] } });
    const [cand] = escapeGrabCandidates(v, { combat });
    return { v, combat, cand };
  };
  const roll = (degree) => vi.fn(async () => degree);

  it("a critical failure of a skill roll calls it once with the escaping creature, after the card", async () => {
    const { v, combat, cand } = setup();
    const order = [];
    const sayOrdered = vi.fn(async () => { order.push("say"); });
    const onCritFail = vi.fn(async () => { order.push("reaction"); });
    await executeEscapeGrab(combat, v, cand, { rollSkill: roll("criticalFailure"), say: sayOrdered, onCritFail });
    expect(onCritFail).toHaveBeenCalledTimes(1);
    expect(onCritFail.mock.calls[0][0]).toBe(v);
    expect(order).toEqual(["say", "reaction"]);
  });
  it.each(["failure", "success", "criticalSuccess"])("a %s does not call it", async (degree) => {
    const { v, combat, cand } = setup();
    const onCritFail = vi.fn();
    await executeEscapeGrab(combat, v, cand, { rollSkill: roll(degree), say, onCritFail });
    expect(onCritFail).not.toHaveBeenCalled();
  });
  it("a failing reaction never fails the Escape", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { v, combat, cand } = setup();
    const r = await executeEscapeGrab(combat, v, cand, { rollSkill: roll("criticalFailure"), say, onCritFail: async () => { throw new Error("boom"); } });
    expect(r).toMatchObject({ performed: true, freed: false, attacks: 1 });
  });
  it("without the dep (an older caller) the Escape works as before", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { v, combat, cand } = setup();
    const r = await executeEscapeGrab(combat, v, cand, { rollSkill: roll("criticalFailure"), say });
    expect(r).toMatchObject({ performed: true, freed: false });
    expect(err).not.toHaveBeenCalled();
  });
});

describe("the dungeon-combat call-through (#3505)", () => {
  it("the escapeGrab branch passes the real collector, resolver and counter-Strike executor", () => {
    const src = readCombatSource();
    const line = src.split("\n").find((l) => l.includes("executeEscapeGrab(combat, combatant, candidate"));
    expect(line).toContain("onCritFail: (c) => runEscapeCritFailReaction(combat, c, { collect: collectEscapeCritFailOptions, resolve: resolveReactions, execute: executeCounterStrikeReaction })");
  });
});
