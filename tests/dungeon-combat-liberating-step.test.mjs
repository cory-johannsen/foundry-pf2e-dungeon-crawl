import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  resolveAllyProtection,
  executeLiberatingStep,
  attemptEscapeFromGrab,
  collectAllyGrabOptions,
  handleAllyGrabbed,
} from "../scripts/dungeon-combat.mjs";
import { recordGrab, grabRecordOf } from "../scripts/dungeon-strike-riders.mjs";

const GRID = 100;

function installFoundryStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s } };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => {
      ChatMessage.calls.push(data);
      return { id: `m${ChatMessage.calls.length}`, ...data };
    },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (key) => key },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    actors: { party: { members: [] } },
    packs: { get: () => null },
  };
}

const actionItem = (name) => ({ type: "action", name, system: { actionType: { value: "reaction" }, rules: [] } });

/** A skill statistic whose roll posts a chat message with the given outcome. */
function skill(mod, outcomeRef) {
  const rolls = [];
  return {
    mod,
    check: { mod },
    rolls,
    roll: async (args) => {
      rolls.push(args);
      game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomeRef.outcome } } } });
      return { total: 20 };
    },
  };
}

function creature({ id, x = 0, y = 0, disposition, type = "character", items = [], agentControlled = true, level = 5, conditions = [], speed = 25, athleticsDc = null }) {
  const flags = { agentControlled };
  const held = new Map(conditions.map((c) => [c, { slug: c, value: 1 }]));
  const outcomeRef = { outcome: "success" };
  const athletics = skill(7, outcomeRef);
  const acrobatics = skill(3, outcomeRef);
  const effects = [];
  return {
    id,
    name: id,
    isDefeated: false,
    token: { id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition },
    getFlag: (_m, key) => flags[key],
    held,
    outcomeRef,
    athletics,
    acrobatics,
    effects,
    actor: {
      id: `${id}-actor`,
      uuid: `Actor.${id}`,
      type,
      level,
      items,
      conditions: { [Symbol.iterator]: function* () { yield* held.values(); } },
      hasCondition: (slug) => held.has(slug),
      getCondition: (slug) => held.get(slug) ?? null,
      decreaseCondition: vi.fn(async (slug) => { held.delete(slug); }),
      increaseCondition: vi.fn(async (slug) => { held.set(slug, { slug, value: 1 }); }),
      skills: { athletics, acrobatics },
      getStatistic: (slug) => (slug === "athletics" && athleticsDc != null ? { dc: { value: athleticsDc } } : null),
      itemTypes: { effect: effects },
      deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
        for (const id2 of ids) {
          const i = effects.findIndex((e) => e.id === id2);
          if (i >= 0) effects.splice(i, 1);
        }
      }),
      saves: { fortitude: { roll: async () => ({ total: 20 }) } },
      system: { details: { level: { value: level } }, attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: speed } } } },
    },
  };
}

function makeCombat(combatants) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "combat1",
    round: 1,
    turn: 0,
    started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: null,
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
    flags,
  };
  game.combats.contents.push(combat);
  return combat;
}

async function scene({ allyConditions = ["grabbed"], escapeOutcome = "success", champLevel = 5, allySpeed = 25 } = {}) {
  const orc = creature({ id: "orc", x: 100, y: 0, disposition: -1, type: "npc", athleticsDc: 18 });
  const champ = creature({ id: "champ", x: 0, y: 0, disposition: 1, level: champLevel, items: [actionItem("Liberating Step")] });
  const ally = creature({ id: "ally", x: 100, y: 100, disposition: 1, conditions: allyConditions, speed: allySpeed });
  ally.outcomeRef.outcome = escapeOutcome;
  const combat = makeCombat([orc, champ, ally]);
  if (allyConditions.includes("grabbed") || allyConditions.includes("restrained")) await recordGrab(combat, orc, ally);
  return { orc, champ, ally, combat };
}

const chosenFor = (combat, champ, ally, orc, trigger) => {
  const opts = trigger === "grab" ? collectAllyGrabOptions(combat, orc, ally) : null;
  return opts?.[0] ?? { reactor: champ, def: { id: "liberating-step", label: "Liberating Step", kind: "allyFree" }, ctx: { allyFreeable: true, trigger, item: null } };
};

describe("Liberating Step (#1030)", () => {
  beforeEach(installFoundryStubs);

  describe("damage trigger", () => {
    it("(a) a successful Escape frees the ally, grants 2 + level resistance and requests a 1-square retreat Step", async () => {
      const { orc, champ, ally, combat } = await scene();
      const stride = vi.fn(async () => "moved");
      const out = await executeLiberatingStep(combat, chosenFor(combat, champ, ally, orc, "damage"), orc, ally, { source: "policy" }, "damage", { strideFn: stride });
      expect(out).toEqual({ resistance: 7, negate: false, after: null });
      expect(grabRecordOf(combat, "orc")).toBeNull();
      expect(ally.held.has("grabbed")).toBe(false);
      expect(stride).toHaveBeenCalledWith(combat, ally, "retreat", orc, { maxSquares: 1, suppressReactions: true });
      expect(combat.flags.reactionUsed).toEqual({ champ: 1 });
      // the Escape was rolled as the better of Athletics / Acrobatics against the grabber's Athletics DC
      expect(ally.athletics.rolls).toHaveLength(1);
      expect(ally.acrobatics.rolls).toHaveLength(0);
      expect(ally.athletics.rolls[0].dc).toEqual({ value: 18 });
    });

    it("(b) a failed Escape leaves the ally grabbed, no Step, the reaction is still spent and the failure is reported", async () => {
      const { orc, champ, ally, combat } = await scene({ escapeOutcome: "failure" });
      const stride = vi.fn(async () => "moved");
      const out = await executeLiberatingStep(combat, chosenFor(combat, champ, ally, orc, "damage"), orc, ally, { source: "policy" }, "damage", { strideFn: stride });
      expect(out.resistance).toBe(7);
      expect(ally.held.has("grabbed")).toBe(true);
      expect(grabRecordOf(combat, "orc")).toMatchObject({ targetId: "ally" });
      expect(stride).not.toHaveBeenCalled();
      expect(combat.flags.reactionUsed).toEqual({ champ: 1 });
      expect(ChatMessage.calls.map((c) => c.content).join("\n")).toMatch(/fails to break free|still grabbed/i);
    });

    it("(f) no legal Step square: the ally stays, nothing throws", async () => {
      const { orc, champ, ally, combat } = await scene();
      const stride = vi.fn(async () => "no-path");
      await expect(
        executeLiberatingStep(combat, chosenFor(combat, champ, ally, orc, "damage"), orc, ally, { source: "policy" }, "damage", { strideFn: stride }),
      ).resolves.toMatchObject({ resistance: 7 });
      expect(grabRecordOf(combat, "orc")).toBeNull();
    });

    it("a stride that throws is swallowed", async () => {
      const { orc, champ, ally, combat } = await scene();
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const stride = vi.fn(async () => { throw new Error("blocked"); });
      await expect(
        executeLiberatingStep(combat, chosenFor(combat, champ, ally, orc, "damage"), orc, ally, { source: "policy" }, "damage", { strideFn: stride }),
      ).resolves.toMatchObject({ resistance: 7 });
      err.mockRestore();
    });

    it("an ally with no Speed cannot Step", async () => {
      const { orc, champ, ally, combat } = await scene({ allySpeed: 0 });
      const stride = vi.fn(async () => "moved");
      await executeLiberatingStep(combat, chosenFor(combat, champ, ally, orc, "damage"), orc, ally, { source: "policy" }, "damage", { strideFn: stride });
      expect(stride).not.toHaveBeenCalled();
    });

    it("(d) an ally with nothing to be freed from is not offered the reaction, which stays unspent", async () => {
      const { orc, ally, combat } = await scene({ allyConditions: [] });
      const p = await resolveAllyProtection(combat, orc, ally, { incomingDamage: 9 });
      expect(p).toEqual({ resistance: 0, negate: false, after: null });
      expect(combat.flags.reactionUsed).toBeUndefined();
    });

    it("resolveAllyProtection runs Liberating Step for a grabbed ally and returns the resistance", async () => {
      const { orc, ally, combat } = await scene();
      // the Step itself runs through the real stride; only assert the reaction result
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const p = await resolveAllyProtection(combat, orc, ally, { incomingDamage: 9 });
      err.mockRestore();
      expect(p).toMatchObject({ resistance: 7, negate: false });
      expect(combat.flags.reactionUsed).toEqual({ champ: 1 });
    });
  });

  describe("grab trigger", () => {
    it("(c) no resistance, and the Escape is attempted against the fresh grab", async () => {
      const { orc, champ, ally, combat } = await scene();
      const stride = vi.fn(async () => "moved");
      const out = await executeLiberatingStep(combat, chosenFor(combat, champ, ally, orc, "grab"), orc, ally, { source: "policy" }, "grab", { strideFn: stride });
      expect(out).toEqual({ resistance: 0, negate: false, after: null });
      expect(ally.athletics.rolls).toHaveLength(1);
      expect(ally.held.has("grabbed")).toBe(false);
    });

    it("handleAllyGrabbed resolves the reaction for a fresh grab and spends it once", async () => {
      const { orc, ally, combat } = await scene();
      const stride = vi.fn(async () => "moved");
      await handleAllyGrabbed(combat, orc, ally, { strideFn: stride });
      expect(combat.flags.reactionUsed).toEqual({ champ: 1 });
      expect(ally.athletics.rolls).toHaveLength(1);
      expect(stride).toHaveBeenCalledTimes(1);
    });

    it("(h) a grab recorded while another champion reaction is resolving does not recurse", async () => {
      const { orc, ally, combat } = await scene();
      const stride = vi.fn(async () => {
        // the Step's own movement re-records a grab: must not trigger a second Liberating Step
        await handleAllyGrabbed(combat, orc, ally, { strideFn: vi.fn() });
        return "moved";
      });
      await handleAllyGrabbed(combat, orc, ally, { strideFn: stride });
      expect(ally.athletics.rolls).toHaveLength(1);
      expect(combat.flags.reactionUsed).toEqual({ champ: 1 });
    });

    it("a non-champion party offers nothing", async () => {
      const { orc, ally, champ, combat } = await scene();
      champ.actor.items = [];
      const stride = vi.fn();
      await handleAllyGrabbed(combat, orc, ally, { strideFn: stride });
      expect(combat.flags.reactionUsed).toBeUndefined();
    });
  });

  describe("attemptEscapeFromGrab", () => {
    it("(e) prefers a stored save: re-rolls it, and removes the marker on success", async () => {
      const { orc, ally, combat } = await scene({ allyConditions: ["grabbed"] });
      ally.effects.push({ id: "mk1", flags: { "pf2e-dungeon-crawl": { saveOutcome: { kind: "restrictActions", save: "fortitude", dc: 21, abilityName: "Web" } } } });
      const rollSave = vi.fn(async () => "success");
      const res = await attemptEscapeFromGrab(combat, ally, { ...grabRecordOf(combat, "orc"), grabberId: "orc" }, { rollSave });
      expect(rollSave).toHaveBeenCalledWith(combat, ally, ally, "fortitude", 21);
      expect(res.freed).toBe(true);
      expect(ally.effects).toHaveLength(0);
      expect(ally.athletics.rolls).toHaveLength(0); // one effect per reaction
    });

    it("a failed stored save changes nothing", async () => {
      const { ally, combat } = await scene();
      ally.effects.push({ id: "mk1", flags: { "pf2e-dungeon-crawl": { saveOutcome: { kind: "restrictActions", save: "fortitude", dc: 21 } } } });
      const res = await attemptEscapeFromGrab(combat, ally, null, { rollSave: async () => "failure" });
      expect(res.freed).toBe(false);
      expect(ally.effects).toHaveLength(1);
    });

    it("with neither a stored save nor a grab it attempts nothing and says so", async () => {
      const { ally, combat } = await scene({ allyConditions: ["paralyzed"] });
      const res = await attemptEscapeFromGrab(combat, ally, null, {});
      expect(res).toMatchObject({ freed: false });
      expect(res.text).toMatch(/nothing/i);
      expect(ally.athletics.rolls).toHaveLength(0);
    });

    it("uses the grab's recorded escapeDc over the grabber's Athletics DC", async () => {
      const { orc, ally, combat } = await scene();
      await attemptEscapeFromGrab(combat, ally, { ...grabRecordOf(combat, "orc"), grabberId: "orc", escapeDc: 25 }, {});
      expect(ally.athletics.rolls[0].dc).toEqual({ value: 25 });
      void orc;
    });

    it("rolls Acrobatics when it is the better skill", async () => {
      const { ally, combat } = await scene();
      ally.actor.skills.acrobatics.mod = 11;
      await attemptEscapeFromGrab(combat, ally, { ...grabRecordOf(combat, "orc"), grabberId: "orc" }, {});
      expect(ally.acrobatics.rolls).toHaveLength(1);
      expect(ally.athletics.rolls).toHaveLength(0);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });
});
