import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { TRIGGERS, validateTriggerTable } from "../scripts/npc-trigger-abilities.mjs";
import { REACTION_TRIGGERS } from "../scripts/npc-reactions.mjs";
import { emitTurnStart, TURN_START_FLAG, turnStartDepsRegistered } from "../scripts/turn-start-feat-trigger.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

// #2166 Task 1: the `turnStart` own-event trigger and its once-per-turn firing.
const MODULE_ID = "pf2e-dungeon-crawl";
const read = (rel) => readScriptText(new URL(`../${rel}`, import.meta.url), "utf8");

/** A combat with the flag store Foundry's Document#getFlag/setFlag give (a plain scope map). */
function makeCombat({ round = 1, turn = 0, agent = true, id = "c1", flags = {}, combatantFlags } = {}) {
  const combatant = {
    id,
    actor: { id: `a-${id}` },
    token: { id: `t-${id}` },
    isDefeated: false,
    getFlag: (scope, key) => (scope === MODULE_ID && key === "agentControlled" ? (combatantFlags?.agentControlled ?? agent) : undefined),
  };
  const combat = {
    round,
    turn,
    combatant,
    flags: { [MODULE_ID]: { ...flags } },
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    setFlag: vi.fn(async function (scope, key, value) { this.flags[scope] = { ...(this.flags[scope] ?? {}), [key]: value }; return this; }),
  };
  return combat;
}

function makeDeps(over = {}) {
  const emitOwnEvent = vi.fn(async () => []);
  return {
    emitOwnEvent,
    ownEventDeps: () => ({ tag: "own-event-deps" }),
    isActiveGm: () => true,
    isModuleCombat: () => true,
    ...over,
  };
}

describe("turnStart is a valid trigger", () => {
  it("is in the reviewed-table TRIGGERS and the reaction trigger list", () => {
    expect([...TRIGGERS]).toContain("turnStart");
    expect([...REACTION_TRIGGERS]).toContain("turnStart");
  });
  it("the table validator and the JSON schema accept a turnStart entry", () => {
    const entry = {
      key: "probe-feat|kineticist", name: "Probe", descriptionHash: "0123456789abcd", trigger: "turnStart",
      reviewer: "Checked against the pf2e 8.7.2 text; a probe entry for the validator.",
      fixture: { name: "Probe", cost: 0, descriptionHash: "0123456789abcd" },
    };
    const { entries, problems } = validateTriggerTable({ version: 1, entries: [entry] });
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
    const schema = JSON.parse(read("data/schema/npc-trigger-abilities.schema.json"));
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate({ version: 1, entries: [entry] }), JSON.stringify(validate.errors)).toBe(true);
  });
});

describe("emitTurnStart (#2166)", () => {
  it("emits turnStart once for the agent combatant whose turn began, with the own-event deps", async () => {
    const combat = makeCombat();
    const deps = makeDeps();
    await emitTurnStart(combat, deps);
    expect(deps.emitOwnEvent).toHaveBeenCalledTimes(1);
    expect(deps.emitOwnEvent).toHaveBeenCalledWith(combat, combat.combatant, "turnStart", {}, expect.objectContaining({ tag: "own-event-deps", execute: expect.any(Function) }));
    expect(combat.getFlag(MODULE_ID, TURN_START_FLAG)).toBe("1:0:c1");
  });
  it("does not emit a second time for the same round, turn and combatant", async () => {
    const combat = makeCombat();
    const deps = makeDeps();
    await emitTurnStart(combat, deps);
    await emitTurnStart(combat, deps);
    expect(deps.emitOwnEvent).toHaveBeenCalledTimes(1);
  });
  it("emits again for the next turn, the next round and another combatant", async () => {
    const combat = makeCombat();
    const deps = makeDeps();
    await emitTurnStart(combat, deps);
    combat.turn = 1;
    await emitTurnStart(combat, deps);
    combat.round = 2;
    await emitTurnStart(combat, deps);
    combat.combatant = { ...combat.combatant, id: "c2" };
    await emitTurnStart(combat, deps);
    expect(deps.emitOwnEvent).toHaveBeenCalledTimes(4);
    expect(combat.getFlag(MODULE_ID, TURN_START_FLAG)).toBe("2:1:c2");
  });
  it("never fires for a combatant that is not agent-controlled (a player character), and writes no flag", async () => {
    const combat = makeCombat({ agent: false });
    const deps = makeDeps();
    await emitTurnStart(combat, deps);
    expect(deps.emitOwnEvent).not.toHaveBeenCalled();
    expect(combat.setFlag).not.toHaveBeenCalled();
  });
  it("does nothing outside a module combat, off the active GM client, or with no current combatant", async () => {
    for (const over of [{ isModuleCombat: () => false }, { isActiveGm: () => false }]) {
      const deps = makeDeps(over);
      await emitTurnStart(makeCombat(), deps);
      expect(deps.emitOwnEvent).not.toHaveBeenCalled();
    }
    const deps = makeDeps();
    const combat = makeCombat();
    combat.combatant = null;
    await emitTurnStart(combat, deps);
    expect(deps.emitOwnEvent).not.toHaveBeenCalled();
  });
  it("a throwing emitOwnEvent is caught and the flag is still set (no second attempt)", async () => {
    const combat = makeCombat();
    const deps = makeDeps({ emitOwnEvent: vi.fn(async () => { throw new Error("boom"); }) });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(emitTurnStart(combat, deps)).resolves.toBeUndefined();
    expect(combat.getFlag(MODULE_ID, TURN_START_FLAG)).toBe("1:0:c1");
    await emitTurnStart(combat, deps);
    expect(deps.emitOwnEvent).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
  it("a failing flag write skips the emit rather than risking a repeat, and never throws", async () => {
    const combat = makeCombat();
    combat.setFlag = vi.fn(async () => { throw new Error("no write"); });
    const deps = makeDeps();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(emitTurnStart(combat, deps)).resolves.toBeUndefined();
    expect(deps.emitOwnEvent).not.toHaveBeenCalled();
    error.mockRestore();
  });
  it("with no deps registered and none passed it does nothing and never throws", async () => {
    await expect(emitTurnStart(makeCombat(), null)).resolves.toBeUndefined();
  });
});

describe("the seams that reach emitTurnStart (#2166, mutation-checked)", () => {
  const moduleSrc = read("scripts/module.mjs");
  const handler = moduleSrc.slice(moduleSrc.indexOf('Hooks.on("updateCombat", async (combat, changes) => {'));
  it("module.mjs imports emitTurnStart and calls it, awaited, right before autoPlayCombatantTurnIfDue in the updateCombat handler", () => {
    expect(moduleSrc).toMatch(/import \{[^}]*\bemitTurnStart\b[^}]*\} from "\.\/turn-start-feat-trigger\.mjs"/);
    const call = handler.indexOf("await emitTurnStart(combat)");
    const imprisoned = handler.indexOf("runImprisonedTurnStart(combat)");
    const autoplay = handler.indexOf("autoPlayCombatantTurnIfDue(combat);");
    expect(call).toBeGreaterThan(-1);
    expect(call).toBeGreaterThan(handler.indexOf("runProximityTurnReactions(combat, changes)"));
    expect(call).toBeGreaterThan(imprisoned);
    expect(call).toBeLessThan(autoplay);
  });
  it("dungeon-combat.mjs registers the turn-start deps, and the registration exists once the module loads", async () => {
    expect(read("scripts/dungeon-combat.mjs")).toMatch(/^registerTurnStartFeatDeps\(/m);
    await import("../scripts/dungeon-combat.mjs");
    expect(turnStartDepsRegistered()).toBe(true);
  });
});
