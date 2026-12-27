/**
 * #1887 Task 2: Archon's Protection on the opt-in NPC protector path, over the REAL pf2e 8.7.2 items
 * (tests/fixtures/npc-before-hit-items.json) through the real collector, resolver and damage seams.
 *
 * SEAM TABLE (the fail-closed gate; read from the code, characterized by #1392's tests/reaction-intercept-damage.test.mjs).
 * `resolveAllyProtection` resolves the protector BEFORE the damage is applied and the caller applies the damage through
 * `applyDamageWithProtection`, which puts a temporary Resistance (all-damage) effect on the ally for that one
 * `applyDamage` call, so PF2e itself floors every damage instance at 0 and the module never subtracts. An NPC protector
 * (`allowNpc: true`) is allowed only where the damage source is identifiable AND that holds:
 *   caller (enclosing function)                            attacker kind                                  allowNpc
 *   rollAndApplyStrike (dungeon-combat)                    AI attacker's Strike                           true
 *   rollAndApplyStrikeAtVariant (dungeon-combat)           AI attacker's Strike (variant / reaction)      true
 *   executeTwoUnarmedStrikes (dungeon-combat)              AI attacker's two held Strike damage rolls     true
 *   applyManualStrikeDamage (dungeon-combat)               human-driven Strike damage, module path        true
 *   interceptDamage (reaction-intercept)                   human-driven Strike / spell / basic-save card  true  (#1392 (a)(b)(c): item.actor)
 *   executeSaveDamageReaction (dungeon-combat)             an NPC reaction's save damage to a creature    false (not characterized by #1392)
 *   executeSaveEffectWithDamageReaction (dungeon-combat)   an NPC reaction's save damage (Trip Up)        false (not characterized by #1392)
 *   aegisAfterStep (dungeon-combat)                        Archon's Aegis's damage to the enemy           false (the enemy's own protectors: champions only)
 * No `resolveAllyProtection` call exists, so an NPC protector never acts, for: persistent-damage ticks (#1392 (d): no
 * attacker), trap/hazard damage (#1392 (e): not a combatant, resolved inline), HP-bar edits and calls with no `item`
 * (#1392 (f)(g)(h)): nothing identifies a source, so those stay unprotected on purpose.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { collectAllyProtectionOptions, resolveAllyProtection, applyDamageWithProtection, rollAndApplyStrike } from "../scripts/dungeon-combat.mjs";
import { readTextResistance } from "../scripts/npc-reactions-ally.mjs";
import { reactionItemsFor, REACTION_DEFS } from "../scripts/npc-reactions.mjs";
import * as mod from "../scripts/reaction-intercept.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

const ITEMS = JSON.parse(readFileSync(new URL("./fixtures/npc-before-hit-items.json", import.meta.url), "utf8"));
const named = (name) => ITEMS.filter((i) => i.name === name);
const liveItem = (row) => ({ id: `${row.creature}-${row.name}`, name: row.name, type: "action", system: structuredClone(row.system) });
const archon = (creature) => liveItem(named("Archon's Protection").find((r) => r.creature === creature));
const GRID = 100;
const RESISTANCE = { Aesra: 10, Giylea: 20, Qarna: 5, Rekhep: 15, Zoaem: 3, Exscinder: 15, Okenevem: 15, Gnokesh: 5, Kadamel: 20 };

function install() {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { calls: [], create: async (d) => { ChatMessage.calls.push(d); return { id: `m${ChatMessage.calls.length}`, ...d }; }, getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    settings: { get: (_m, key) => (key === "reactionInterception" ? true : ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key]) },
    packs: { get: () => null },
    system: { version: "8.7.2" },
    pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } },
  };
  mod.resetInterceptionState({ verified: true });
}

function strikeAction({ slug = "spear", outcome = "success", total = 25, dc = 15 } = {}) {
  const rollCalls = [];
  return {
    type: "strike", ready: true, slug, label: slug, traits: [],
    item: { slug, isRanged: false, system: { attackEffects: { value: [] } } },
    rollCalls,
    variants: [{ roll: async (args) => { rollCalls.push(args); game.messages.contents.push({ id: `atk${game.messages.contents.length}`, flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: dc }, options: ["item:melee"] } } }, rolls: [{ total, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] }] }); } }],
    damage: async () => ({ total: 6 }),
  };
}

function creature({ id, x = 0, y = 0, disposition, type = "npc", items = [], strikes = [], agentControlled = true, level = 5, actorId = `${id}-actor`, hasPlayerOwner = false, defeated = false }) {
  const flags = { agentControlled };
  const created = [];
  const deleted = [];
  const applied = [];
  return {
    id, name: id, tokenId: `${id}-token`, isDefeated: defeated,
    token: { id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition, move: async function (c) { Object.assign(this, c); } },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: actorId, uuid: `Actor.${actorId}`, type, level, items, conditions: [], hasPlayerOwner, hasCondition: () => false, attributes: { shield: null },
      system: { details: { level: { value: level } }, actions: strikes, attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } },
      applyDamage: async (args) => { applied.push(args); return "applied"; },
      createEmbeddedDocuments: async (_t, docs) => { created.push(...docs); return docs.map((d, i) => ({ id: `fx${i}`, ...d })); },
      deleteEmbeddedDocuments: async (_t, ids) => { deleted.push(...ids); },
    },
    created, deleted, applied,
  };
}

function makeCombat(combatants, round = 1) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "combat1", round, turn: 0, started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: null,
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key], setFlag: async (_m, key, value) => { flags[key] = value; }, flags,
  };
  game.combats.contents.push(combat);
  return combat;
}

/** The archon (npc, AI) beside its ally (npc), the enemy a party creature next to the ally. Distances in squares (5 ft). */
function scene({ item = archon("Aesra"), archonX = 0, allyX = 100, enemyX = 100, archonExtra = {}, enemyExtra = {} } = {}) {
  const spear = strikeAction();
  const arc = creature({ id: "archon", x: archonX, y: 0, disposition: -1, items: [item], strikes: [spear], ...archonExtra });
  const ally = creature({ id: "ally", x: allyX, y: 100, disposition: -1 });
  const enemy = creature({ id: "hero", x: enemyX, y: 0, disposition: 1, type: "character", agentControlled: false, actorId: "pc-actor", hasPlayerOwner: true, ...enemyExtra });
  return { arc, ally, enemy, spear, combat: makeCombat([enemy, arc, ally]) };
}
const protect = (s, o = {}) => resolveAllyProtection(s.combat, s.enemy, s.ally, { allowNpc: true, incomingDamage: 10, ...o });

describe("#1887 readTextResistance over the real texts", () => {
  it("reads each Archon's Protection item's own number: 3, 5, 10, 15 and 20", () => {
    expect(named("Archon's Protection")).toHaveLength(9);
    for (const row of named("Archon's Protection")) expect(readTextResistance(liveItem(row)), row.creature).toBe(RESISTANCE[row.creature]);
  });
  it("reads the Aegis (20) and every Glimpse of Redemption text (6, 7, 10)", () => {
    expect(readTextResistance(liveItem(named("Archon's Aegis")[0]))).toBe(20);
    expect(Object.fromEntries(named("Glimpse of Redemption").map((r) => [r.creature, readTextResistance(liveItem(r))]))).toEqual({ "Aasimar Redeemer": 7, Jahsi: 10, "Shabti Redeemer": 6 });
  });
  it("is null when the number is missing or ambiguous", () => {
    const item = (html) => ({ system: { description: { value: html } } });
    expect(readTextResistance(item("<p>The ally is unharmed.</p>"))).toBeNull();
    expect(readTextResistance(item("<p>resistance 5 to fire, then resistance 10 to all damage</p>"))).toBeNull();
    expect(readTextResistance(item("<p>resistance two</p>"))).toBeNull();
    expect(readTextResistance({})).toBeNull();
    expect(readTextResistance(null)).toBeNull();
  });
});

describe("#1887 the archons-protection row", () => {
  it("is pinned to the eight real texts and opts in to the NPC path", () => {
    const def = REACTION_DEFS.find((d) => d.id === "archons-protection");
    expect(def).toMatchObject({ kind: "allyProtect", triggers: ["enemyDamagesAlly"], npcReactor: true, bothWithinFeet: 15, resistanceFromText: true, counterStrike: true, priority: 6 });
    expect(def.descriptionHashes).toEqual(["0a7f2159f116a8", "0c7503b507ecef", "13efdb97b9594c", "197da51f94f0c0", "1470cdd47022bd", "14a6b204264120", "00cc8751c98354", "006806b0c418ca"]);
  });
  it("every real item (nine creatures) matches it by hash, and only it", () => {
    for (const row of named("Archon's Protection")) expect(reactionItemsFor({ type: "npc", items: [liveItem(row)] }).map((f) => f.def.id), row.creature).toEqual(["archons-protection"]);
  });
});

describe("#1887 collecting an NPC protector", () => {
  beforeEach(install);

  it("each of the nine real archons offers the option with its own resistance and its ready melee Strike in reach", () => {
    for (const creatureName of Object.keys(RESISTANCE)) {
      const s = scene({ item: archon(creatureName) });
      const options = collectAllyProtectionOptions(s.combat, s.enemy, s.ally, { allowNpc: true });
      expect(options.map((o) => o.def.id), creatureName).toEqual(["archons-protection"]);
      expect(options[0].ctx.resistance, creatureName).toBe(RESISTANCE[creatureName]);
      expect(options[0].ctx.actionSlug, creatureName).toBe("spear");
    }
  });

  it("no Strike in the option when the enemy is out of the archon's reach but within 15 feet", () => {
    const s = scene({ archonX: 0, allyX: 300, enemyX: 300 }); // ally and enemy 15 ft (3 squares) from the archon
    const [o] = collectAllyProtectionOptions(s.combat, s.enemy, s.ally, { allowNpc: true });
    expect(o.ctx.resistance).toBe(10);
    expect(o.ctx.actionSlug).toBeNull();
  });

  it("is off unless the seam allows NPC protectors (the default)", () => {
    const s = scene();
    expect(collectAllyProtectionOptions(s.combat, s.enemy, s.ally)).toHaveLength(0);
    expect(collectAllyProtectionOptions(s.combat, s.enemy, s.ally, { allowNpc: false })).toHaveLength(0);
  });

  it("needs BOTH the ally and the enemy within 15 feet of the archon", () => {
    const far = (o) => { const s = scene(o); return collectAllyProtectionOptions(s.combat, s.enemy, s.ally, { allowNpc: true }); };
    expect(far({ allyX: 400, enemyX: 100 })).toHaveLength(0); // ally 20 ft away
    expect(far({ allyX: 100, enemyX: 400 })).toHaveLength(0); // enemy 20 ft away
    expect(far({ allyX: 300, enemyX: 300 })).toHaveLength(1); // both exactly 15 ft away
  });

  it("the archon is never the ally it protects", () => {
    const s = scene();
    expect(collectAllyProtectionOptions(s.combat, s.enemy, s.arc, { allowNpc: true })).toHaveLength(0);
  });

  it("a spent reaction, a defeated archon, a human-controlled archon and an unseen enemy give none", () => {
    const spent = scene(); spent.combat.flags.reactionUsed = { archon: 1 };
    expect(collectAllyProtectionOptions(spent.combat, spent.enemy, spent.ally, { allowNpc: true })).toHaveLength(0);
    const dead = scene({ archonExtra: { defeated: true } });
    expect(collectAllyProtectionOptions(dead.combat, dead.enemy, dead.ally, { allowNpc: true })).toHaveLength(0);
    const manual = scene({ archonExtra: { agentControlled: false } });
    expect(collectAllyProtectionOptions(manual.combat, manual.enemy, manual.ally, { allowNpc: true })).toHaveLength(0);
  });

  it("only an enemy of the archon triggers it: damage from its own side's creature gives none", () => {
    const s = scene({ enemyExtra: { disposition: -1 } });
    expect(collectAllyProtectionOptions(s.combat, s.enemy, s.ally, { allowNpc: true })).toHaveLength(0);
  });

  it("a changed text, or a text without exactly one resistance number, gives none", () => {
    const drifted = archon("Aesra"); drifted.system.description.value += "<p>Also resistance 99.</p>";
    const a = scene({ item: drifted });
    expect(collectAllyProtectionOptions(a.combat, a.enemy, a.ally, { allowNpc: true })).toHaveLength(0);
  });

  it("an NPC with only a champion-style Glimpse of Redemption item (the Aasimar Redeemer's) is never an NPC protector", () => {
    const aasimar = liveItem(named("Glimpse of Redemption").find((r) => r.creature === "Aasimar Redeemer"));
    const s = scene({ item: aasimar });
    expect(collectAllyProtectionOptions(s.combat, s.enemy, s.ally, { allowNpc: true })).toHaveLength(0);
  });

  it("champions are unchanged: a character protector still works with allowNpc true or false", () => {
    for (const allowNpc of [true, false]) {
      const sword = strikeAction({ slug: "sword" });
      const champ = creature({ id: "paladin", x: 0, disposition: 1, type: "character", items: [{ type: "action", name: "Retributive Strike", system: { actionType: { value: "reaction" }, rules: [] } }], strikes: [sword] });
      const ally = creature({ id: "ally", x: 100, y: 100, disposition: 1, type: "character" });
      const orc = creature({ id: "orc", x: 100, disposition: -1, agentControlled: false });
      const combat = makeCombat([orc, champ, ally]);
      expect(collectAllyProtectionOptions(combat, orc, ally, { allowNpc }).map((o) => o.def.id)).toEqual(["retributive-strike"]);
    }
  });
});

describe("#1887 resolving and applying NPC ally protection", () => {
  beforeEach(install);

  it("gives the ally the archon's own resistance, spends the reaction, and the archon Strikes the enemy in reach", async () => {
    const s = scene({ item: archon("Giylea") });
    const p = await protect(s);
    expect(p).toEqual({ resistance: 20, negate: false, after: null });
    expect(s.spear.rollCalls).toHaveLength(1);
    expect(s.combat.flags.reactionUsed).toEqual({ archon: 1 });
  });

  it("a second damage roll in the same round gets nothing (the reaction is spent), and only one protector runs per roll", async () => {
    const s = scene({ item: archon("Zoaem") });
    const second = creature({ id: "archon2", x: 0, y: 100, disposition: -1, items: [archon("Giylea")], strikes: [strikeAction()] });
    s.combat.combatants.push(second);
    const first = await protect(s);
    expect(first.resistance).toBe(3); // the first archon in combat order; the second is never consulted for this roll
    const used = Object.keys(s.combat.flags.reactionUsed);
    expect(used).toHaveLength(1); // the second archon was never consulted
    const next = await protect(s);
    expect(next.resistance).toBe(20); // the other archon protects the NEXT roll; never both at once
    expect(Object.keys(s.combat.flags.reactionUsed)).toHaveLength(2);
    expect((await protect(s)).resistance).toBe(0);
  });

  it("applyDamageWithProtection puts one Resistance (all-damage) rule element of the archon's number on the ally for the one call, then removes it", async () => {
    const s = scene({ item: archon("Qarna") });
    const p = await protect(s);
    const order = [];
    const actor = {
      createEmbeddedDocuments: async (_t, docs) => { order.push(["create", docs[0].system.rules[0]]); return [{ id: "fx" }]; },
      applyDamage: async () => { order.push(["apply"]); },
      deleteEmbeddedDocuments: async () => { order.push(["delete"]); },
    };
    await applyDamageWithProtection(actor, { damage: { total: 3 } }, p); // damage below the resistance: PF2e floors at 0, the module subtracts nothing
    expect(order).toEqual([["create", { key: "Resistance", type: "all-damage", value: 5 }], ["apply"], ["delete"]]);
  });

  it("with the seam not allowing NPC protectors nothing happens and the reaction stays unspent", async () => {
    const s = scene();
    const p = await resolveAllyProtection(s.combat, s.enemy, s.ally, { incomingDamage: 10 });
    expect(p).toEqual({ resistance: 0, negate: false, after: null });
    expect(s.combat.flags.reactionUsed).toBeUndefined();
  });
});

describe("#1887 the damage seams", () => {
  beforeEach(install);

  it("an AI attacker's Strike (rollAndApplyStrike) is protected by an NPC archon: the damage is applied under the archon's resistance", async () => {
    const strike = strikeAction({ slug: "claw" });
    const attacker = creature({ id: "hero", x: 100, y: 0, disposition: 1, type: "character", agentControlled: true, actorId: "pc-actor", strikes: [strike] });
    const arc = creature({ id: "archon", x: 0, y: 0, disposition: -1, items: [archon("Rekhep")], strikes: [strikeAction()] });
    const target = creature({ id: "ally", x: 100, y: 100, disposition: -1 });
    const combat = makeCombat([attacker, arc, target]);
    const outcome = await rollAndApplyStrike(combat, attacker, target);
    expect(outcome).toBe("success");
    expect(combat.flags.reactionUsed).toEqual({ archon: 1 });
    expect(target.created.map((d) => d.system.rules[0])).toEqual([{ key: "Resistance", type: "all-damage", value: 15 }]);
    expect(target.applied).toHaveLength(1); // the damage landed once, with the resistance in force
    expect(target.deleted).toEqual(["fx0"]);
  });

  it("a human-driven Strike or spell card (interceptDamage) is protected by an NPC archon", async () => {
    const s = scene({ item: archon("Kadamel") });
    const card = { damage: { total: 10, instances: [{ type: "slashing" }] }, token: { id: "ally-token" }, item: { type: "weapon", actor: s.enemy.actor }, rollOptions: new Set(["origin:item:type:weapon"]), outcome: "success" };
    const out = await mod.interceptDamage(s.ally.actor, card);
    expect(out.__allyProtection).toMatchObject({ resistance: 20, negate: false });
    expect(s.spear.rollCalls).toHaveLength(1);
    install(); // a fresh game.combats: the first combat holds the spent reaction and the same token ids
    const spell = scene({ item: archon("Qarna") });
    const out2 = await mod.interceptDamage(spell.ally.actor, { ...card, item: { type: "spell", actor: spell.enemy.actor } });
    expect(out2.__allyProtection.resistance).toBe(5);
  });

  it("persistent damage, trap damage and sourceless damage are never protected by an NPC archon", async () => {
    const s = scene();
    const tick = { damage: { total: 4, instances: [{ type: "fire" }] }, token: { id: "ally-token" }, item: { type: "condition", slug: "persistent-damage", actor: s.ally.actor }, outcome: "success" };
    expect(await mod.interceptDamage(s.ally.actor, tick)).toBeNull();
    expect(await mod.interceptDamage(s.ally.actor, { ...tick, item: { type: "melee", actor: { id: "hazard-actor", type: "hazard" } } })).toBeNull();
    expect(await mod.interceptDamage(s.ally.actor, { ...tick, item: undefined })).toBeNull();
    expect(s.combat.flags.reactionUsed).toBeUndefined();
  });
});

describe("#1887 the allowlist is pinned: every resolveAllyProtection caller and what it passes", () => {
  const source = (file) => readScriptText(new URL(`../scripts/${file}`, import.meta.url), "utf8");
  const callers = (file) => {
    const text = source(file);
    const out = [];
    let at = -1;
    while ((at = text.indexOf("resolveAllyProtection(", at + 1)) !== -1) {
      if (/(function|import)\s+\w*\s*$/.test(text.slice(Math.max(0, at - 30), at)) || text.slice(Math.max(0, at - 16), at).includes("function ")) continue;
      const before = text.slice(0, at);
      const fn = [...before.matchAll(/^(?:export )?(?:async )?function (\w+)/gm)].pop()?.[1];
      const line = text.slice(at, text.indexOf("\n", at));
      out.push([fn, /allowNpc:\s*true/.test(line)]);
    }
    return out;
  };
  it("dungeon-combat: Strike seams allow NPC protectors, the NPC save-damage reaction seams do not", () => {
    const found = Object.fromEntries(callers("dungeon-combat.mjs").filter(([fn]) => fn));
    expect(found).toEqual({
      executeSaveDamageReaction: false,
      executeSaveEffectWithDamageReaction: false,
      applyManualStrikeDamage: true,
      rollAndApplyStrikeMarked: true, // #2543: the body of rollAndApplyStrike, behind its withModuleRoll wrapper
      rollAndApplyStrikeAtVariantMarked: true, // #2543: likewise
      executeTwoUnarmedStrikes: true,
      aegisAfterStep: false, // Archon's Aegis's own damage to the enemy: the enemy's protectors are champions only
    });
  });
  it("reaction-intercept: interceptDamage allows them", () => {
    expect(callers("reaction-intercept.mjs")).toEqual([["interceptDamage", true]]);
  });
});
