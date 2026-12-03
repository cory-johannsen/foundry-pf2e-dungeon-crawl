import { describe, it, expect, beforeEach, vi } from "vitest";
import { resolveAllyProtection } from "../scripts/dungeon-combat.mjs";

const GRID = 100;
const EFFECT_UUID = "Compendium.pf2e.feat-effects.Item.2a6fuugiPpICe3Li";

// The compendium's own Effect: Champion's Extra Damage (read from the pf2e pack).
const compendiumEffect = () => ({
  name: "Effect: Champion's Extra Damage",
  type: "effect",
  system: {
    slug: "effect-champions-extra-damage",
    duration: { expiry: "turn-end", sustained: false, unit: "rounds", value: 1 },
    rules: [
      { key: "TokenMark", slug: "champions-extra-damage" },
      {
        key: "FlatModifier",
        damageType: "spirit",
        selector: "strike-damage",
        slug: "champions-extra-damage",
        predicate: ["target:mark:champions-extra-damage"],
        value: "ternary(gte(@actor.level,16),3,ternary(gte(@actor.level,9),2,1))",
      },
    ],
  },
});

function installFoundryStubs({ effectAvailable = true } = {}) {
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
  const rolls = [];
  globalThis.CONFIG = {
    Dice: {
      rolls: [
        class DamageRoll {
          constructor(formula) { this.formula = formula; this.total = 7; rolls.push(this); }
          async evaluate() { return this; }
        },
      ],
    },
  };
  globalThis.fromUuid = async (uuid) =>
    effectAvailable && uuid === EFFECT_UUID ? { toObject: () => compendiumEffect() } : null;
  return rolls;
}

const actionItem = (name) => ({ type: "action", name, system: { actionType: { value: "reaction" }, rules: [] } });

function creature({ id, x = 0, y = 0, disposition, type = "character", items = [], agentControlled = true, level = 5, hp = 30, conditions = [], immunities = [], resistances = [], traits = [] }) {
  const flags = { agentControlled };
  const held = new Map(conditions.map((c) => [c, { slug: c, value: 1 }]));
  const ops = [];
  const created = [];
  const damageCalls = [];
  return {
    id,
    name: id,
    isDefeated: false,
    token: { id: `${id}-token`, uuid: `Scene.s.Token.${id}`, x, y, width: 1, height: 1, disposition },
    getFlag: (_m, key) => flags[key],
    ops,
    created,
    damageCalls,
    held,
    actor: {
      id: `${id}-actor`,
      uuid: `Actor.${id}`,
      type,
      level,
      items,
      traits: new Set(traits),
      attributes: { immunities, resistances },
      get conditions() { return [...held.values()]; },
      hasCondition: (slug) => held.has(slug),
      getCondition: (slug) => held.get(slug) ?? null,
      increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => {
        const cur = held.get(slug);
        held.set(slug, { slug, value: (cur?.value ?? 0) + value });
        ops.push([slug, held.get(slug).value]);
      }),
      applyDamage: vi.fn(async (args) => { damageCalls.push(args); ops.push(["damage", args.damage?.formula]); }),
      createEmbeddedDocuments: vi.fn(async (_t, docs) => { created.push(...docs); return docs; }),
      system: { details: { level: { value: level } }, attributes: { hp: { value: hp } } },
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

function duel({ level = 5, enemyOver = {}, champOver = {} } = {}) {
  const orc = creature({ id: "orc", x: 100, y: 0, disposition: -1, type: "npc", ...enemyOver });
  const champ = creature({ id: "champ", x: 0, y: 0, disposition: 1, level, items: [actionItem("Iron Command")], ...champOver });
  return { orc, champ, combat: makeCombat([orc, champ]) };
}

const effectsOnChamp = (champ) => champ.created.filter((d) => d.type === "effect");

describe("Iron Command (#1030)", () => {
  let rolls;
  beforeEach(() => {
    rolls = installFoundryStubs();
  });

  it("resolves after the damage: the protection carries no resistance, no negate and an after step", async () => {
    const { orc, champ, combat } = duel();
    const p = await resolveAllyProtection(combat, orc, champ, { incomingDamage: 4 });
    expect(p).toMatchObject({ resistance: 0, negate: false });
    expect(typeof p.after).toBe("function");
    expect(combat.flags.reactionUsed).toEqual({ champ: 1 });
    expect(orc.ops).toEqual([]); // nothing happens to the enemy before the damage
  });

  it("(a) Kneel drops the enemy prone with no damage (high-level policy)", async () => {
    const { orc, champ, combat } = duel({ level: 19 });
    const p = await resolveAllyProtection(combat, orc, champ, { incomingDamage: 4 });
    await p.after();
    expect(orc.ops).toEqual([["prone", 1]]);
    expect(orc.damageCalls).toHaveLength(0);
  });

  it("Kneel is a no-op for an enemy already prone", async () => {
    const { orc, champ, combat } = duel({ level: 19, enemyOver: { conditions: ["prone"] } });
    const p = await resolveAllyProtection(combat, orc, champ, { incomingDamage: 4 });
    await p.after();
    expect(orc.actor.increaseCondition).not.toHaveBeenCalled();
  });

  it.each([
    [1, 1],
    [5, 2],
    [9, 3],
    [12, 4],
    [16, 5],
    [19, 6],
  ])("(b) a mindless enemy Refuses and takes %s-level mental damage: %sd6[mental]", async (level, dice) => {
    const { orc, champ, combat } = duel({ level, enemyOver: { traits: ["mindless"] } });
    const p = await resolveAllyProtection(combat, orc, champ, { incomingDamage: 4 });
    await p.after();
    expect(rolls.map((r) => r.formula)).toEqual([`${dice}d6[mental]`]);
    expect(orc.damageCalls).toHaveLength(1);
    expect(orc.damageCalls[0].damage).toBe(rolls[0]);
    expect(orc.damageCalls[0].item).toBeUndefined(); // never re-enters the #963 wrapper
  });

  it("(c) an enemy immune to mental picks Refuse and the roll still goes through applyDamage", async () => {
    const { orc, champ, combat } = duel({ level: 19, enemyOver: { immunities: [{ type: "mental" }] } });
    const p = await resolveAllyProtection(combat, orc, champ, { incomingDamage: 4 });
    await expect(p.after()).resolves.toBeUndefined();
    expect(orc.damageCalls).toHaveLength(1);
    expect(rolls[0].formula).toBe("6d6[mental]");
    expect(effectsOnChamp(champ)).toHaveLength(1);
  });

  it("a mental-resistant enemy at level 5 refuses (3.5 expected <= 5)", async () => {
    const { orc, champ, combat } = duel({ level: 5, enemyOver: { resistances: [{ type: "mental", value: 5 }] } });
    const p = await resolveAllyProtection(combat, orc, champ, { incomingDamage: 4 });
    await p.after();
    expect(orc.damageCalls).toHaveLength(1);
  });

  describe("(d) the Extra Damage effect", () => {
    it("is created from the compendium effect, bound to the enemy token, 1 round turn-end", async () => {
      const { orc, champ, combat } = duel({ level: 8 });
      const p = await resolveAllyProtection(combat, orc, champ, { incomingDamage: 4 });
      await p.after();
      const [effect] = effectsOnChamp(champ);
      expect(effect.system.duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-end" });
      const mark = effect.system.rules.find((r) => r.key === "TokenMark");
      expect(mark).toMatchObject({ slug: "champions-extra-damage", uuid: "Scene.s.Token.orc" });
      const flat = effect.system.rules.find((r) => r.key === "FlatModifier");
      expect(flat).toMatchObject({ damageType: "spirit", selector: "strike-damage", predicate: ["target:mark:champions-extra-damage"] });
      expect(effect.flags["pf2e-dungeon-crawl"].ironCommandEffect).toBe(true);
      expect(effect.system.context?.origin?.actor).toBe("Actor.champ");
    });

    it.each([
      [8, 1],
      [9, 2],
      [15, 2],
      [16, 3],
    ])("the hand-built fallback at level %s carries value %s", async (level, value) => {
      installFoundryStubs({ effectAvailable: false });
      const { orc, champ, combat } = duel({ level });
      const p = await resolveAllyProtection(combat, orc, champ, { incomingDamage: 4 });
      await p.after();
      const [effect] = effectsOnChamp(champ);
      expect(effect.system.duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-end" });
      expect(effect.system.rules.find((r) => r.key === "TokenMark")).toMatchObject({ slug: "iron-command", uuid: "Scene.s.Token.orc" });
      expect(effect.system.rules.find((r) => r.key === "FlatModifier")).toMatchObject({
        selector: "strike-damage",
        damageType: "spirit",
        value,
        predicate: ["target:mark:iron-command"],
      });
      expect(effect.flags["pf2e-dungeon-crawl"].ironCommandEffect).toBe(true);
    });
  });

  it("(e) a champion dropped by the triggering damage does not react further", async () => {
    const { orc, champ, combat } = duel({ level: 19 });
    const p = await resolveAllyProtection(combat, orc, champ, { incomingDamage: 40 });
    champ.held.set("dying", { slug: "dying", value: 1 });
    await p.after();
    expect(orc.ops).toEqual([]);
    expect(effectsOnChamp(champ)).toHaveLength(0);
    expect(combat.flags.reactionUsed).toEqual({ champ: 1 }); // spent once, not twice
  });

  it("(f) a failing effect creation still performs the choice and mentions the manual step", async () => {
    const { orc, champ, combat } = duel({ level: 19 });
    champ.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("no"); });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const p = await resolveAllyProtection(combat, orc, champ, { incomingDamage: 4 });
    await p.after();
    spy.mockRestore();
    expect(orc.ops).toEqual([["prone", 1]]);
    expect(ChatMessage.calls.map((c) => c.content).join("\n")).toContain("apply the extra damage manually");
  });

  it("the chat note carries the choice and its source", async () => {
    const { orc, champ, combat } = duel({ level: 19 });
    const p = await resolveAllyProtection(combat, orc, champ, { incomingDamage: 4 });
    await p.after();
    const text = ChatMessage.calls.map((c) => c.content).join("\n");
    expect(text).toContain("kneels");
    expect(text).toMatch(/Iron Command/);
  });

  it("is not offered for an enemy outside the aura", async () => {
    const { orc, champ, combat } = duel({ enemyOver: { x: 900 } });
    expect(await resolveAllyProtection(combat, orc, champ, { incomingDamage: 4 })).toEqual({ resistance: 0, negate: false, after: null });
  });

  describe("(g) alongside an ally protector", () => {
    function trio(allyItems) {
      const orc = creature({ id: "orc", x: 100, y: 0, disposition: -1, type: "npc" });
      const champ = creature({ id: "champ", x: 0, y: 0, disposition: 1, level: 19, items: [actionItem("Iron Command")] });
      const other = creature({ id: "other", x: 0, y: 100, disposition: 1, level: 5, items: allyItems.map(actionItem) });
      return { orc, champ, other, combat: makeCombat([orc, champ, other]) };
    }

    it("runs the protector's after first, then Iron Command's", async () => {
      const { orc, champ, combat } = trio(["Glimpse of Redemption"]);
      const p = await resolveAllyProtection(combat, orc, champ, { incomingDamage: 40 }); // big hit -> Refuse
      expect(p.resistance).toBe(7);
      expect(combat.flags.reactionUsed).toEqual({ other: 1, champ: 1 });
      await p.after();
      expect(orc.ops).toEqual([["enfeebled", 2], ["prone", 1]]);
    });

    it("a Repent negates the damage, so Iron Command is neither used nor spent", async () => {
      const { orc, champ, combat } = trio(["Glimpse of Redemption"]);
      const p = await resolveAllyProtection(combat, orc, champ, { incomingDamage: 2 });
      expect(p.negate).toBe(true);
      expect(combat.flags.reactionUsed).toEqual({ other: 1 });
    });
  });
});
