/**
 * #2490 Task 2 wiring: Clear as Air through its real executor writes the self record; the record then reaches the real Sustain
 * candidate builder (withSustainCandidates) and Effortless Impulse's free Sustain at turn start (emitTurnStart -> executeSustain with
 * the real sustainDepsFor -> extendClearAsAir). Real pf2e 8.7.2 items, live-shaped kineticist, with the aura up and down (#2915).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { setTriggerTable, validateTriggerTable } from "../scripts/npc-trigger-abilities.mjs";
import { executeClearAsAirFeat } from "../scripts/clear-as-air-feat.mjs";
import { validateImpulseSustainTable, setImpulseSustainTable } from "../scripts/impulse-sustain.mjs";
import { withSustainCandidates } from "../scripts/combat-leaves-3.mjs";
import { emitTurnStart } from "../scripts/turn-start-feat-trigger.mjs";
import { setOwnEventDeps, resolveReactions } from "../scripts/dungeon-combat.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { MODULE_ID, packKineticFeat, liveFeat, liveEffect, makeKineticist, makeModuleCombat, makeFoe } from "./helpers/kineticist-turn-start-fixture.mjs";

const data = checkPf2eDataDir();
const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries: TABLE } = validateImpulseSustainTable(read("data/kineticist-sustained-impulses.json"));
const { entries: TRIGGERS } = validateTriggerTable(read("data/npc-trigger-abilities.json"));

describe.skipIf(!data.ok)("an impulse use recorded and Sustained (#2490)", () => {
  beforeEach(() => {
    installGlobals();
    globalThis.game.time.worldTime = 1000;
    setImpulseSustainTable(TABLE);
    setTriggerTable(TRIGGERS);
  });
  afterEach(() => {
    setImpulseSustainTable(null);
    setTriggerTable(null);
    setOwnEventDeps(null);
  });

  function arena({ aura = true } = {}) {
    const clear = liveFeat(packKineticFeat(data.packsDir, "clear-as-air"));
    const effortless = liveFeat(packKineticFeat(data.packsDir, "effortless-impulse"));
    const kin = makeKineticist({ feats: [clear, effortless], aura, actorFlags: {} });
    const foe = makeFoe();
    const combat = makeModuleCombat(kin.combatant, [foe]);
    Object.assign(kin.actor, { level: 12, combat });
    kin.actor.rollOptions = { all: aura ? { "self:effect:kinetic-aura": true } : {} };
    kin.actor.flags = { pf2e: { kineticist: { elements: ["air"] } } };
    // the document layer: a created effect joins the live collections, with an update() the extender calls
    kin.actor.createEmbeddedDocuments = vi.fn(async (_t, [src]) => {
      const fx = { ...liveEffect({ id: "fx-new", name: src.name, slug: src.system?.slug ?? "effect-clear-as-air" }), update: vi.fn(async () => {}), delete: vi.fn(async () => {}) };
      kin.actor.items.set(fx.id, fx);
      kin.actor.itemTypes.effect.push(fx);
      return [fx];
    });
    return { kin, foe, combat, clear };
  }
  const use = (a) => executeClearAsAirFeat(a.combat, a.kin.combatant, { itemId: a.clear.id });
  const sustaining = (a) => a.kin.actor.getFlag(MODULE_ID, "sustaining") ?? {};
  const candidates = (a) => withSustainCandidates([{ type: "endTurn", id: "end" }], a.combat, a.kin.combatant, 3, [a.foe.combatant ?? a.foe], []);

  it("using Clear as Air writes the self record with the created effect's id and the end of the next turn", async () => {
    const a = arena();
    expect((await use(a)).performed).toBe(true);
    expect(sustaining(a)["clear-as-air"]).toMatchObject({
      self: true, abilityName: "Clear as Air", effectId: "fx-new", targets: [], roundsSustained: 0, maxRounds: null, combatId: "combat-1", sourceCombatantId: "cb-kin", until: { round: 2, turn: 1 },
    });
  });

  it("the record becomes a cost-1 Sustain candidate while the effect stands, and not after it is gone", async () => {
    const a = arena();
    await use(a);
    const found = candidates(a).find((c) => c.type === "sustain");
    expect(found).toMatchObject({ id: "sustain:clear-as-air", cost: 1, name: "Sustain: Clear as Air" });
    a.kin.actor.items.delete("fx-new");
    expect(candidates(a).some((c) => c.type === "sustain")).toBe(false);
  });

  it("an impulse with no table row (a changed text drops it) writes no record", async () => {
    const b = arena();
    setImpulseSustainTable([]);
    expect((await use(b)).performed).toBe(true);
    expect(sustaining(b)).toEqual({});
  });

  it("with the aura down (after an overflow impulse) the Sustain candidate is still built (#2915)", async () => {
    const a = arena();
    await use(a);
    a.kin.actor.rollOptions = { all: {} };
    a.kin.actor.items.delete("aura1");
    a.kin.actor.itemTypes.effect = a.kin.actor.itemTypes.effect.filter((e) => e.id !== "aura1");
    expect(candidates(a).some((c) => c.id === "sustain:clear-as-air")).toBe(true);
  });

  describe("Effortless Impulse at turn start", () => {
    async function runEffortless(a, pick = "clear-as-air") {
      const asked = [];
      setOwnEventDeps({
        loadTriggerTable: async () => {},
        resolveReactions: (c, event, execute) =>
          resolveReactions(c, event, execute, {
            requestDecisionFor: () => async ({ candidates: list }) => {
              asked.push(list.map((x) => x.id));
              return { candidateId: pick === "decline" ? "decline" : `reaction:effortless-impulse:cb-kin:${pick}` };
            },
          }),
      });
      await emitTurnStart(a.combat);
      return asked;
    }

    it("offers the free Sustain for the record, then extends the effect and counts the round without spending an action", async () => {
      const a = arena();
      await use(a);
      a.combat.round = 2;
      a.combat.turn = 0;
      const asked = await runEffortless(a);
      expect(asked).toEqual([["reaction:effortless-impulse:cb-kin:clear-as-air", "decline"]]);
      const fx = a.kin.actor.items.get("fx-new");
      expect(fx.update).toHaveBeenCalledOnce();
      expect(fx.update.mock.calls[0][0]["system.duration"]).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-end" });
      const record = sustaining(a)["clear-as-air"];
      expect(record.roundsSustained).toBe(1);
      expect(record.until).toEqual({ round: 3, turn: 1 });
      expect(a.combat.getFlag(MODULE_ID, "agentTurnState")).toBeUndefined();
    });

    it("a declined offer, a record from another combat, or a gone effect gives nothing", async () => {
      const a = arena();
      await use(a);
      await runEffortless(a, "decline");
      expect(sustaining(a)["clear-as-air"].roundsSustained).toBe(0);
      const stale = arena();
      await use(stale);
      stale.kin.actor.getFlag(MODULE_ID, "sustaining")["clear-as-air"].combatId = "old-combat";
      expect(await runEffortless(stale)).toEqual([]);
      const gone = arena();
      await use(gone);
      gone.kin.actor.items.delete("fx-new");
      expect(await runEffortless(gone)).toEqual([]);
    });

    it("with the aura down the free Sustain still runs (#2915: Sustain stays possible)", async () => {
      const a = arena();
      await use(a);
      a.kin.actor.rollOptions = { all: {} };
      a.kin.actor.items.delete("aura1");
      a.kin.actor.itemTypes.effect = a.kin.actor.itemTypes.effect.filter((e) => e.id !== "aura1");
      const asked = await runEffortless(a);
      expect(asked).toHaveLength(1);
      expect(sustaining(a)["clear-as-air"].roundsSustained).toBe(1);
    });
  });
});
