/**
 * #1887 Task 3: Archon's Aegis and the Shabti Redeemer's Glimpse of Redemption, over the REAL pf2e 8.7.2 items
 * (tests/fixtures/npc-before-hit-items.json) through the real collector, resolver and damage funnel.
 *
 * GATE (Step 1, read from the real texts and the linked effect pack/bestiary-effects):
 *  - Archon's Aegis: "The ally gains resistance 20 to all damage against the triggering damage and the enemy takes
 *    @Damage[(1d8+4)[piercing]] damage (@Check[reflex|dc:34|basic] save)." The linked Effect: Archon's Aegis is one
 *    Resistance all-damage 20 rule (duration 1 round, turn-start) = the module's own one-call resistance effect. Every part
 *    of the text is applied: resistance (allyResistanceEffectSource), the enemy's basic Reflex save and the damage with
 *    basic-save degrees. Nothing is left unmodeled.
 *  - Shabti Redeemer Glimpse of Redemption: the foe chooses unharmed, or resistance 6 and, after the damaging effect is
 *    applied, Enfeebled 2 until the end of its next turn (the same shape the champion row applies, with the item's own
 *    numbers). Nothing is left unmodeled. The Aasimar Redeemer (resistance 7) and Jahsi (resistance 10) texts have the same
 *    shape but are not reviewed rows (owner-review point), so they stay off.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolveAllyProtection, applyDamageWithProtection, executeAllyProtection } from "../scripts/dungeon-combat.mjs";
import { readAegisRider, readGlimpseNumbers, runAegisRider } from "../scripts/npc-reactions-ally.mjs";
import { reactionItemsFor, REACTION_DEFS } from "../scripts/npc-reactions.mjs";

const ITEMS = JSON.parse(readFileSync(new URL("./fixtures/npc-before-hit-items.json", import.meta.url), "utf8"));
const named = (name) => ITEMS.filter((i) => i.name === name);
const liveItem = (row) => ({ id: `${row.creature}-${row.name}`, name: row.name, type: "action", system: structuredClone(row.system) });
const aegisItem = () => liveItem(named("Archon's Aegis")[0]);
const shabtiItem = () => liveItem(named("Glimpse of Redemption").find((r) => r.creature === "Shabti Redeemer"));
const GRID = 100;
const BASE_DAMAGE = 9; // the stubbed (unscaled) 1d8+4 roll

function install() {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => String(s) } };
  globalThis.ChatMessage = { calls: [], create: async (d) => { ChatMessage.calls.push(d); return { id: `m${ChatMessage.calls.length}`, ...d }; }, getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.CONFIG = {
    Dice: {
      rolls: [
        class DamageRoll {
          constructor(formula) { this.formula = formula; this.total = null; }
          async evaluate() { this.total = BASE_DAMAGE; return this; }
          async alter(multiplier) { const s = new DamageRoll(this.formula); s.total = Math.floor(BASE_DAMAGE * multiplier); s.multiplier = multiplier; return s; }
        },
      ],
    },
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    packs: { get: () => null },
    pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } },
  };
}

const saveStub = (degree) => ({ roll: async () => ({ degreeOfSuccess: degree }) });

function creature({ id, x = 0, y = 0, disposition, type = "npc", items = [], agentControlled = true, level = 5, saves = null, traits = [] }) {
  const flags = { agentControlled };
  const held = new Map();
  const applied = [];
  const enemyApplied = [];
  return {
    id, name: id, tokenId: `${id}-token`, isDefeated: false,
    token: { id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition },
    getFlag: (_m, key) => flags[key],
    applied, enemyApplied,
    actor: {
      id: `${id}-actor`, uuid: `Actor.${id}`, type, level, items, traits: new Set(traits), saves, attributes: { shield: null },
      get conditions() { return [...held.values()]; },
      hasCondition: (slug) => held.has(slug),
      getCondition: (slug) => held.get(slug) ?? null,
      increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => { held.set(slug, { slug, value }); enemyApplied.push([slug, value]); }),
      system: { details: { level: { value: level } }, actions: [], attributes: { hp: { value: 30, max: 30 } }, movement: { speeds: { land: { value: 30 } } } },
      applyDamage: async (args) => { applied.push(args); return "applied"; },
    },
  };
}

function makeCombat(combatants) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "combat1", round: 1, turn: 0, started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: null, scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key], setFlag: async (_m, key, value) => { flags[key] = value; }, flags,
  };
  for (const c of combatants) c.parent = combat;
  game.combats.contents.push(combat);
  return combat;
}

function scene({ item, saves = { reflex: saveStub(1) }, enemyExtra = {} } = {}) {
  const arc = creature({ id: "archon", x: 0, disposition: -1, items: [item] });
  const ally = creature({ id: "ally", x: 100, y: 100, disposition: -1 });
  const enemy = creature({ id: "hero", x: 100, disposition: 1, type: "npc", agentControlled: true, saves, ...enemyExtra });
  return { arc, ally, enemy, combat: makeCombat([enemy, arc, ally]) };
}
const protect = (s, o = {}) => resolveAllyProtection(s.combat, s.enemy, s.ally, { allowNpc: true, incomingDamage: 20, ...o });

describe("#1887 parsers over the real texts", () => {
  it("readAegisRider reads the dice, the type and the DC from the item's own enrichers", () => {
    expect(readAegisRider(aegisItem())).toEqual({ damage: "1d8+4", damageType: "piercing", dc: 34 });
  });
  it("readAegisRider is null when either enricher is missing or there is more than one", () => {
    const html = aegisItem().system.description.value;
    const item = (h) => ({ system: { description: { value: h } } });
    expect(readAegisRider(item(html.replace(/@Check\[[^\]]*\]/, "a save")))).toBeNull();
    expect(readAegisRider(item(html.replace(/@Damage\[[^\]]*\]\]/, "damage")))).toBeNull();
    expect(readAegisRider(item(html + "@Damage[(2d6)[fire]]"))).toBeNull();
    expect(readAegisRider(item(html + "@Check[will|dc:20|basic]"))).toBeNull();
    expect(readAegisRider({})).toBeNull();
  });
  it("readGlimpseNumbers reads the resistance and the Enfeebled value of each real Glimpse text", () => {
    expect(Object.fromEntries(named("Glimpse of Redemption").map((r) => [r.creature, readGlimpseNumbers(liveItem(r))]))).toEqual({
      "Aasimar Redeemer": { resistance: 7, enfeebled: 2 },
      Jahsi: { resistance: 10, enfeebled: 2 },
      "Shabti Redeemer": { resistance: 6, enfeebled: 2 },
    });
  });
  it("readGlimpseNumbers is null when a number is unreadable or the duration is not 'until the end of its next turn'", () => {
    const html = shabtiItem().system.description.value;
    const item = (h) => ({ system: { description: { value: h } } });
    expect(readGlimpseNumbers(item(html.replace("resistance 6", "resistance")))).toBeNull();
    expect(readGlimpseNumbers(item(html.replace("Enfeebled 2", "Enfeebled")))).toBeNull();
    expect(readGlimpseNumbers(item(html.replace("until the end of its next turn", "for 1 minute")))).toBeNull();
    expect(readGlimpseNumbers({})).toBeNull();
  });
});

describe("#1887 the Aegis and Shabti rows", () => {
  it("are pinned to the real texts and opt in to the NPC path; the champion rows are unchanged", () => {
    expect(REACTION_DEFS.find((d) => d.id === "archons-aegis")).toMatchObject({ kind: "allyProtect", triggers: ["enemyDamagesAlly"], descriptionHashes: ["1d2d8cf268d237"], npcReactor: true, bothWithinFeet: 15, resistanceFromText: true, aegis: true, priority: 6 });
    expect(REACTION_DEFS.find((d) => d.id === "glimpse-of-redemption-npc")).toMatchObject({ kind: "allyProtectChoice", enemyChoice: "glimpse", descriptionHashes: ["06851ab732c7dd"], npcReactor: true, bothWithinFeet: 15, resistanceFromText: true, glimpseFromText: true, priority: 7 });
    expect(REACTION_DEFS.find((d) => d.id === "glimpse-of-redemption").npcReactor).toBeUndefined();
    expect(reactionItemsFor({ type: "npc", items: [aegisItem()] }).map((f) => f.def.id)).toEqual(["archons-aegis"]);
    expect(reactionItemsFor({ type: "npc", items: [shabtiItem()] }).map((f) => f.def.id)).toContain("glimpse-of-redemption-npc");
  });
});

describe("#1887 runAegisRider: basic-save degrees", () => {
  const rider = { damage: "1d8+4", damageType: "piercing", dc: 34 };
  const run = async (outcome) => {
    const rolled = [];
    const hit = [];
    const result = await runAegisRider({
      rider,
      rollSave: async (descriptor) => { rolled.push(descriptor); return { outcome }; },
      rollDamage: async (formula, multiplier) => ({ formula, multiplier, total: Math.floor(BASE_DAMAGE * multiplier) }),
      applyDamage: async (roll, o) => { hit.push([roll, o]); },
    });
    return { result, rolled, hit };
  };
  for (const [outcome, multiplier, total] of [["criticalFailure", 2, 18], ["failure", 1, 9], ["success", 0.5, 4]]) {
    it(`${outcome}: ${multiplier}x of (1d8+4)[piercing] is applied`, async () => {
      const { result, rolled, hit } = await run(outcome);
      expect(rolled).toEqual([{ save: "reflex", dc: 34 }]);
      expect(hit).toHaveLength(1);
      expect(hit[0][0]).toMatchObject({ formula: "(1d8+4)[piercing]", multiplier, total });
      expect(result).toMatchObject({ performed: true, outcome });
    });
  }
  it("criticalSuccess: no damage", async () => {
    const { result, hit } = await run("criticalSuccess");
    expect(hit).toHaveLength(0);
    expect(result).toMatchObject({ performed: true, outcome: "criticalSuccess" });
  });
  it("a save that cannot be rolled applies nothing and says so; a damage error is reported, never thrown", async () => {
    const none = await runAegisRider({ rider, rollSave: async () => null, rollDamage: async () => { throw new Error("no"); }, applyDamage: async () => { throw new Error("no"); } });
    expect(none.performed).toBe(false);
    expect(none.note).toMatch(/by hand/);
    const boom = await runAegisRider({ rider, rollSave: async () => ({ outcome: "failure" }), rollDamage: async () => { throw new Error("dice"); }, applyDamage: async () => {} });
    expect(boom.performed).toBe(false);
    expect(boom.note).toMatch(/by hand/);
  });
});

describe("#1887 Archon's Aegis end to end", () => {
  beforeEach(install);

  it("the ally resists 20 and, after the damage applies, the enemy rolls Reflex DC 34 and takes the damage by degree", async () => {
    for (const [degree, outcome, expectedTotal] of [[0, "criticalFailure", BASE_DAMAGE * 2], [1, "failure", BASE_DAMAGE], [2, "success", Math.floor(BASE_DAMAGE / 2)], [3, "criticalSuccess", null]]) {
      install();
      const s = scene({ item: aegisItem(), saves: { reflex: saveStub(degree) } });
      const p = await protect(s);
      expect(p).toMatchObject({ resistance: 20, negate: false });
      expect(typeof p.after).toBe("function");
      expect(s.enemy.applied).toHaveLength(0); // not before the ally's damage
      const target = { applyDamage: vi.fn(async () => "ok") };
      await applyDamageWithProtection(target, { damage: { total: 20 } }, p);
      if (expectedTotal == null) expect(s.enemy.applied, outcome).toHaveLength(0);
      else {
        expect(s.enemy.applied, outcome).toHaveLength(1);
        expect(s.enemy.applied[0].damage.total).toBe(expectedTotal);
        expect(s.enemy.applied[0].damage.formula).toBe("(1d8+4)[piercing]");
        expect(s.enemy.applied[0].outcome).toBe(outcome);
      }
      expect(s.combat.flags.reactionUsed).toEqual({ archon: 1 });
    }
  });

  it("an enemy that has no Reflex statistic keeps the resistance applied, posts a GM note and never throws", async () => {
    const s = scene({ item: aegisItem(), saves: null });
    const p = await protect(s);
    expect(p.resistance).toBe(20);
    await expect(applyDamageWithProtection({ applyDamage: async () => "ok" }, { damage: { total: 20 } }, p)).resolves.toBe("ok");
    expect(s.enemy.applied).toHaveLength(0);
    expect(ChatMessage.calls.map((c) => c.content).join("\n")).toMatch(/by hand/);
  });

  it("the Aegis has no Strike: only the resistance and the rider", async () => {
    const s = scene({ item: aegisItem() });
    const [o] = (await import("../scripts/dungeon-combat.mjs")).collectAllyProtectionOptions(s.combat, s.enemy, s.ally, { allowNpc: true });
    expect(o.def.id).toBe("archons-aegis");
    expect(o.ctx.actionSlug).toBeNull();
    expect(o.ctx.aegis).toEqual({ damage: "1d8+4", damageType: "piercing", dc: 34 });
  });
});

describe("#1887 the Shabti's Glimpse of Redemption", () => {
  beforeEach(install);

  it("Repent (a small hit) negates the damage; the reaction is spent", async () => {
    const s = scene({ item: shabtiItem() });
    const p = await protect(s, { incomingDamage: 3 });
    expect(p).toEqual({ resistance: 0, negate: true, after: null });
    expect(s.combat.flags.reactionUsed).toEqual({ archon: 1 });
  });

  it("Refuse gives the Shabti's own resistance 6 (never 2 + level) and, after the damage, Enfeebled 2 until the end of the foe's next turn", async () => {
    const s = scene({ item: shabtiItem() });
    const p = await protect(s, { incomingDamage: 20 });
    expect(p).toMatchObject({ resistance: 6, negate: false });
    expect(s.enemy.enemyApplied).toHaveLength(0);
    await p.after();
    expect(s.enemy.enemyApplied).toEqual([["enfeebled", 2]]);
    expect(s.combat.flags.npcAbilityExpiry[0]).toMatchObject({ targetId: "hero", conditionSlug: "enfeebled", source: "Glimpse of Redemption" });
  });

  it("the executor honours the item's own Enfeebled value (a text with Enfeebled 3 gives Enfeebled 3), not a typed 2", async () => {
    const s = scene({ item: shabtiItem() });
    const def = REACTION_DEFS.find((d) => d.id === "glimpse-of-redemption-npc");
    const chosen = { reactor: s.arc, def, ctx: { item: shabtiItem(), actionSlug: null, incomingDamage: 20, resistance: 9, glimpse: { resistance: 9, enfeebled: 3 } } };
    const result = await executeAllyProtection(s.combat, chosen, s.enemy, s.ally, null);
    expect(result.resistance).toBe(9);
    await result.after();
    expect(s.enemy.enemyApplied).toEqual([["enfeebled", 3]]);
  });

  it("a mindless enemy Refuses by policy (the Shabti's enemy choice is the champion's, with the Shabti's numbers)", async () => {
    const s = scene({ item: shabtiItem(), enemyExtra: { traits: ["mindless"] } });
    const p = await protect(s, { incomingDamage: 1 });
    expect(p).toMatchObject({ resistance: 6, negate: false });
  });

  it("the Aasimar Redeemer's and Jahsi's Glimpse items are not NPC rows and never offer a protection", async () => {
    for (const creatureName of ["Aasimar Redeemer", "Jahsi"]) {
      install();
      const s = scene({ item: liveItem(named("Glimpse of Redemption").find((r) => r.creature === creatureName)) });
      expect(await protect(s)).toEqual({ resistance: 0, negate: false, after: null });
      expect(s.combat.flags.reactionUsed).toBeUndefined();
    }
  });
});
