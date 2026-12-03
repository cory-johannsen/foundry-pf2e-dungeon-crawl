import { describe, it, expect, beforeEach, vi } from "vitest";
import { resolveAllyProtection, applyDamageWithProtection } from "../scripts/dungeon-combat.mjs";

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

function creature({ id, x = 0, y = 0, disposition, type = "character", items = [], agentControlled = true, level = 5, hp = 30, traits = [], conditions = [] }) {
  const flags = { agentControlled };
  const held = new Map(conditions.map((c) => [c, { slug: c, value: 1 }]));
  const enemyApplied = [];
  return {
    id,
    name: id,
    isDefeated: false,
    token: { id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition },
    getFlag: (_m, key) => flags[key],
    enemyApplied,
    actor: {
      id: `${id}-actor`,
      type,
      level,
      items,
      traits: new Set(traits),
      get conditions() { return [...held.values()]; },
      hasCondition: (slug) => held.has(slug),
      getCondition: (slug) => held.get(slug) ?? null,
      increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => {
        const cur = held.get(slug);
        held.set(slug, { slug, value: (cur?.value ?? 0) + value });
        enemyApplied.push([slug, held.get(slug).value]);
      }),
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

function party({ enemyOver = {}, champItems = ["Glimpse of Redemption"], allyHp = 30 } = {}) {
  const orc = creature({ id: "orc", x: 100, y: 0, disposition: -1, type: "npc", agentControlled: true, ...enemyOver });
  const champ = creature({ id: "champ", x: 0, y: 0, disposition: 1, level: 5, items: champItems.map(actionItem) });
  const ally = creature({ id: "ally", x: 100, y: 100, disposition: 1, hp: allyHp });
  return { orc, champ, ally, combat: makeCombat([orc, champ, ally]) };
}

describe("applyDamageWithProtection (#1030)", () => {
  it("Repent (negate) never calls applyDamage and does not run after", async () => {
    const actor = { applyDamage: vi.fn() };
    const after = vi.fn();
    const out = await applyDamageWithProtection(actor, { damage: { total: 9 } }, { resistance: 0, negate: true, after });
    expect(out).toBeUndefined();
    expect(actor.applyDamage).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("Refuse applies the damage with the resistance in force, then runs after once", async () => {
    const order = [];
    const actor = {
      createEmbeddedDocuments: vi.fn(async (_t, src) => { order.push(["create", src[0].system.rules[0].value]); return [{ id: "e1" }]; }),
      applyDamage: vi.fn(async () => { order.push(["apply"]); return "applied"; }),
      deleteEmbeddedDocuments: vi.fn(async () => { order.push(["delete"]); }),
    };
    const after = vi.fn(async () => { order.push(["after"]); });
    const out = await applyDamageWithProtection(actor, { damage: { total: 9 } }, { resistance: 7, negate: false, after });
    expect(out).toBe("applied");
    expect(order).toEqual([["create", 7], ["apply"], ["delete"], ["after"]]);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("applyDamage throwing skips after and propagates", async () => {
    const actor = { applyDamage: vi.fn(async () => { throw new Error("nope"); }) };
    const after = vi.fn();
    await expect(applyDamageWithProtection(actor, {}, { resistance: 0, negate: false, after })).rejects.toThrow("nope");
    expect(after).not.toHaveBeenCalled();
  });

  it("an after that throws is logged and swallowed", async () => {
    const actor = { applyDamage: vi.fn(async () => "ok") };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await applyDamageWithProtection(actor, {}, { resistance: 0, negate: false, after: async () => { throw new Error("x"); } });
    expect(out).toBe("ok");
    expect(spy.mock.calls.flat().join(" ")).toContain("#1030");
    spy.mockRestore();
  });

  it("no protection is a plain applyDamage", async () => {
    const actor = { applyDamage: vi.fn(async () => "ok") };
    await applyDamageWithProtection(actor, { a: 1 }, { resistance: 0, negate: false, after: null });
    expect(actor.applyDamage).toHaveBeenCalledWith({ a: 1 });
  });
});

describe("Glimpse of Redemption through resolveAllyProtection (#1030)", () => {
  beforeEach(installFoundryStubs);

  it("(e) a small forfeited hit Repents: negate, no resistance, no after, reaction spent", async () => {
    const { orc, ally, combat } = party();
    const p = await resolveAllyProtection(combat, orc, ally, { incomingDamage: 3 });
    expect(p).toEqual({ resistance: 0, negate: true, after: null });
    expect(combat.flags.reactionUsed).toEqual({ champ: 1 });
  });

  it("(e) a large hit Refuses: resistance 2 + level, after applies Enfeebled 2 with a removal entry", async () => {
    const { orc, ally, combat } = party();
    const p = await resolveAllyProtection(combat, orc, ally, { incomingDamage: 20 });
    expect(p).toMatchObject({ resistance: 7, negate: false });
    expect(typeof p.after).toBe("function");
    expect(orc.actor.increaseCondition).not.toHaveBeenCalled(); // not before the damage
    await p.after();
    expect(orc.enemyApplied).toEqual([["enfeebled", 2]]);
    expect(combat.flags.npcAbilityExpiry).toHaveLength(1);
    expect(combat.flags.npcAbilityExpiry[0]).toMatchObject({ targetId: "orc", conditionSlug: "enfeebled", source: "Glimpse of Redemption" });
    expect(combat.flags.npcAbilityExpiry[0].expiry.untilRoundTurn).toBeTruthy();
  });

  it("forfeited damage is capped by the ally's remaining HP", async () => {
    const { orc, ally, combat } = party({ allyHp: 2 });
    const p = await resolveAllyProtection(combat, orc, ally, { incomingDamage: 50 });
    expect(p.negate).toBe(true); // only 2 HP forfeited: below the Enfeebled penalty
  });

  it("(d) a mindless enemy Refuses by policy even on a tiny hit", async () => {
    const { orc, ally, combat } = party({ enemyOver: { traits: ["mindless"] } });
    const p = await resolveAllyProtection(combat, orc, ally, { incomingDamage: 1 });
    expect(p).toMatchObject({ resistance: 7, negate: false });
    const note = ChatMessage.calls.map((c) => c.content).join("\n");
    expect(note).toContain("refuses (policy)");
  });

  it("an unknown damage total (0) is treated as Repent", async () => {
    const { orc, ally, combat } = party();
    const p = await resolveAllyProtection(combat, orc, ally);
    expect(p.negate).toBe(true);
  });

  it("(c) after does not run when the damage call throws (Enfeebled never applied)", async () => {
    const { orc, ally, combat } = party();
    const p = await resolveAllyProtection(combat, orc, ally, { incomingDamage: 20 });
    const actor = { applyDamage: vi.fn(async () => { throw new Error("boom"); }) };
    await expect(applyDamageWithProtection(actor, {}, p)).rejects.toThrow();
    expect(orc.enemyApplied).toEqual([]);
    expect(combat.flags.reactionUsed).toEqual({ champ: 1 }); // still spent exactly once
  });

  it("(g) Retributive Strike and Flash of Grandeur keep the old behaviour plus the new keys", async () => {
    const { orc, ally, combat } = party({ champItems: ["Flash of Grandeur"] });
    game.packs = { get: () => ({ getIndex: async () => [{ _id: "dz1", name: "Dazzled" }] }) };
    orc.actor.createEmbeddedDocuments = async () => [];
    const p = await resolveAllyProtection(combat, orc, ally, { incomingDamage: 20 });
    expect(p).toEqual({ resistance: 7, negate: false, after: null });
  });

  it("(h) with Glimpse and Retributive Strike both present only Glimpse runs", async () => {
    const { orc, ally, combat } = party({ champItems: ["Retributive Strike", "Glimpse of Redemption"] });
    const p = await resolveAllyProtection(combat, orc, ally, { incomingDamage: 3 });
    expect(p.negate).toBe(true);
    expect(combat.flags.reactionUsed).toEqual({ champ: 1 });
    const second = await resolveAllyProtection(combat, orc, ally, { incomingDamage: 3 });
    expect(second).toEqual({ resistance: 0, negate: false, after: null });
  });

  it("nothing reacted returns the empty protection", async () => {
    const { orc, ally, combat } = party({ champItems: [] });
    expect(await resolveAllyProtection(combat, orc, ally, { incomingDamage: 9 })).toEqual({ resistance: 0, negate: false, after: null });
  });
});
