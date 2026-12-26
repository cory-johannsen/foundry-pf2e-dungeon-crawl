import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { REACTION_DEFS, REACTION_TRIGGERS, reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { subjectMatches } from "../scripts/npc-reactions-death.mjs";
import { collectOtherDeathReactionOptions, applyDefeatIfReducedToZero, resolveReactions } from "../scripts/dungeon-combat.mjs";
import {
  setTriggerTable, validateTriggerTable, noteDamageSource, clearDamageSources, takeDamageSource,
} from "../scripts/npc-trigger-abilities.mjs";
import { setUndyingMythTable, validateUndyingMythTable } from "../scripts/undying-myth.mjs";

// #1699 Task 3: registry rows, the new triggers and `died` filters, Never Fall at the free death step.
const GRID = 100;
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-trigger-slice.json");
const tableEntries = validateTriggerTable(load("data/npc-trigger-abilities.json")).entries;
const myth = validateUndyingMythTable(load("data/npc-undying-myth.json")).entries;
const mythSlice = load("tests/fixtures/npc-undying-myth-slice.json");
const sliceItem = (name) => slice.entries.find((e) => e.name === name).item;
const def = (id) => REACTION_DEFS.find((d) => d.id === id);

const ROWS = [
  { id: "never-fall", name: "Never Fall", kind: "freeCancelDefeat", trigger: "reducedToZero" },
  { id: "lifedrinker", name: "Lifedrinker", kind: "healOnKill", trigger: "died" },
  { id: "thus-always-to-tyrants", name: "Thus Always to Tyrants", kind: "killAura", trigger: "died" },
  { id: "numbing-strike", name: "Numbing Strike", kind: "ownStrikeEffect", trigger: "ownStrikeHit" },
  { id: "warded-casting", name: "Warded Casting", kind: "wardedCasting", trigger: "ownSpellCast" },
  { id: "pallid-curse", name: "Pallid Curse", kind: "curseOnDamage", trigger: "ownDamageDealt" },
];

describe("#1699 registry rows and triggers", () => {
  it("REACTION_TRIGGERS gains the three own-event triggers", () => {
    for (const t of ["ownStrikeHit", "ownSpellCast", "ownDamageDealt"]) expect(REACTION_TRIGGERS).toContain(t);
  });

  for (const row of ROWS) {
    it(`${row.name}: a free, always-policy row matching only its own item name`, () => {
      const d = def(row.id);
      expect(d).toBeTruthy();
      expect(d.free).toBe(true);
      expect(d.kind).toBe(row.kind);
      expect(d.triggers).toEqual([row.trigger]);
      expect(d.policy({})).toBe(true);
      for (const other of ROWS) expect(d.match.test(other.name), `${row.name} vs ${other.name}`).toBe(other.name === row.name);
      expect(d.match.test("Reactive Strike")).toBe(false);
      expect(d.match.test(`${row.name.toLowerCase()} extra`)).toBe(true);
      expect(d.match.test(`Un${row.name}`)).toBe(false);
    });
  }

  it("a died row's subject filter is the reviewed table entry's", () => {
    for (const id of ["lifedrinker", "thus-always-to-tyrants"]) {
      const entry = tableEntries.find((e) => e.name === def(id).label);
      expect(def(id).subject).toEqual(entry.subject);
    }
    expect(def("never-fall").subject).toBeUndefined();
  });

  it("no other registry row is free (#1669 adds the frenzy decision row, #1700 Divine Weapon, #1701 the two choose-one rows, #2088 Bloodletting, #1872 Sustaining Steel, #1903 Diplomatic Solution, #2379 Frightful Strike and Exquisite Pain, #3290 Censorious Lash)", () => {
    expect(REACTION_DEFS.filter((d) => d.free).map((d) => d.id).sort()).toEqual([...ROWS.map((r) => r.id), "frenzy", "divine-weapon", "debilitating-strike", "kharostan-wicked-bite", "bloodletting", "sustaining-steel", "diplomatic-solution", "icy-protection", "imperious-aura", "effortless-impulse", "unleash-psyche", "cloak-of-high-tide" /* #3729 */, "frightful-strike", "exquisite-pain", "censorious-lash"].sort());
  });
});

describe("#1699 reactionItemsFor and free-action items (finding 1)", () => {
  const actor = (items) => ({ items, type: "npc" });
  it("finds the six items, which are all actionType free", () => {
    for (const row of ROWS) {
      const item = sliceItem(row.name);
      expect(item.system.actionType.value).toBe("free");
      const found = reactionItemsFor(actor([item]));
      expect(found.map((f) => f.def.id), row.name).toEqual([row.id]);
    }
  });
  it("a free-action item never matches a non-free row, and a reaction-typed Reactive Strike is unaffected", () => {
    const freeStrike = { type: "action", name: "Reactive Strike", system: { actionType: { value: "free" }, rules: [] } };
    expect(reactionItemsFor(actor([freeStrike]))).toEqual([]);
    const reactive = { type: "action", name: "Reactive Strike", system: { actionType: { value: "reaction" }, rules: [] } };
    expect(reactionItemsFor(actor([reactive])).map((f) => f.def.id)).toEqual(["reactive-strike"]);
  });
  it("a passive item with a free row's name is not found", () => {
    const passive = { type: "action", name: "Lifedrinker", system: { actionType: { value: "passive" } } };
    expect(reactionItemsFor(actor([passive]))).toEqual([]);
  });
});

describe("#1699 subjectMatches new fields", () => {
  const base = { sameSide: false, subjectAlive: true, squares: 1, distanceFt: 5, canSee: true, canSense: true, isSelf: false };
  it("a filter without the new fields behaves exactly as before", () => {
    const f = { relation: "any", within: "adjacent" };
    expect(subjectMatches(f, base)).toBe(true);
    expect(subjectMatches(f, { ...base, squares: 3 })).toBe(false);
    expect(subjectMatches({ relation: "ally" }, base)).toBe(false);
    expect(subjectMatches({ relation: "any", alive: true }, { ...base, subjectAlive: false })).toBe(false);
    // new facts present on the facts side change nothing for an old filter
    expect(subjectMatches(f, { ...base, killedByReactor: false, subjectLevel: 1, reactorLevel: 20, wasLiving: false })).toBe(true);
  });
  it("killedByReactor", () => {
    expect(subjectMatches({ relation: "any", killedByReactor: true }, { ...base, killedByReactor: true })).toBe(true);
    expect(subjectMatches({ relation: "any", killedByReactor: true }, { ...base, killedByReactor: false })).toBe(false);
    expect(subjectMatches({ relation: "any", killedByReactor: true }, base)).toBe(false);
  });
  it("levelAtLeast (a number)", () => {
    const f = { relation: "any", levelAtLeast: 15 };
    expect(subjectMatches(f, { ...base, subjectLevel: 15 })).toBe(true);
    expect(subjectMatches(f, { ...base, subjectLevel: 16 })).toBe(true);
    expect(subjectMatches(f, { ...base, subjectLevel: 14 })).toBe(false);
    expect(subjectMatches(f, base)).toBe(false);
  });
  it("levelAtLeastReactor (boolean)", () => {
    const f = { relation: "any", levelAtLeastReactor: true };
    expect(subjectMatches(f, { ...base, subjectLevel: 5, reactorLevel: 5 })).toBe(true);
    expect(subjectMatches(f, { ...base, subjectLevel: 6, reactorLevel: 5 })).toBe(true);
    expect(subjectMatches(f, { ...base, subjectLevel: 4, reactorLevel: 5 })).toBe(false);
    expect(subjectMatches({ relation: "any", levelAtLeastReactor: false }, { ...base, subjectLevel: 4, reactorLevel: 5 })).toBe(true);
  });
  it("wasLiving", () => {
    const f = { relation: "any", wasLiving: true };
    expect(subjectMatches(f, { ...base, wasLiving: true })).toBe(true);
    expect(subjectMatches(f, { ...base, wasLiving: false })).toBe(false);
  });
});

// --- combat harness -------------------------------------------------------
let combatCounter = 0;
function installStubs(worldTime = 1000) {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { calls: [], create: async (d) => (ChatMessage.calls.push(d), { id: "m", ...d }), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    time: { worldTime },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], find(fn) { return this.contents.find(fn); }, filter(fn) { return this.contents.filter(fn); }, has() { return false; }, get() { return null; } },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    pf2e: { Modifier: class {} },
  };
}
const freeItem = (name) => structuredClone(sliceItem(name));
const reactionItem = (name, html = "") => ({ type: "action", name, system: { actionType: { value: "reaction" }, rules: [], description: { value: html } } });
const ferocityItem = () => reactionItem("Ferocity", "<p>@Localize[PF2E.NPC.Abilities.Glossary.Ferocity]</p>");

function mk({ id, items = [], hp = 30, max = 100, level = 10, traits = [], disposition = -1, agent = true, x = 0, type = "npc" } = {}) {
  const flags = {};
  const actorFlags = {};
  const c = {
    id, name: id, tokenId: `${id}-t`, isDefeated: false, toggles: 0,
    token: { id: `${id}-t`, x, y: 0, width: 1, height: 1, disposition, move: async function (p) { Object.assign(this, p); } },
    getFlag: (_m, k) => (k === "agentControlled" ? agent : flags[k]),
    toggleDefeated: async () => { c.toggles++; c.isDefeated = !c.isDefeated; },
  };
  c.actor = {
    id: `${id}-actor`, type, name: id, items, traits: new Set(traits),
    system: { actions: [], attributes: { hp: { value: hp, max } }, details: { level: { value: level } }, traits: { value: traits }, movement: { speeds: { land: { value: 30 } } } },
    updates: [], increased: [],
    update: async (u) => { c.actor.updates.push(u); for (const [p, v] of Object.entries(u)) { const keys = p.split("."); let o = c.actor; for (const k of keys.slice(0, -1)) o = o[k] ??= {}; o[keys.at(-1)] = v; } },
    getFlag: (_m, k) => actorFlags[k] ?? (k.includes(".") ? k.split(".").reduce((o, p) => o?.[p], actorFlags) : undefined),
    setFlag: async (_m, k, v) => { actorFlags[k] = v; },
    getCondition: () => null,
    increaseCondition: async (s) => c.actor.increased.push(s),
    actorFlags,
  };
  return c;
}
function makeCombat(combatants, round = 1) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: `c${++combatCounter}`, round, turn: 0, started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    scene: { id: "s", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; }, flags,
  };
  game.combats.contents.push(combat);
  for (const c of combatants) c.parent = combat;
  return combat;
}
const hero = (extra = {}) => mk({ id: "hero", disposition: 1, agent: false, type: "character", items: [], x: 900, ...extra });

beforeEach(() => { installStubs(); setTriggerTable(tableEntries); clearDamageSources(); setUndyingMythTable(myth); });
afterEach(() => { setTriggerTable(null); setUndyingMythTable(null); clearDamageSources(); });

describe("#1699 collectOtherDeathReactionOptions: Lifedrinker", () => {
  const balor = (extra = {}) => mk({ id: "balor", items: [freeItem("Lifedrinker")], level: 15, hp: 50, x: 100, ...extra });
  const victim = (extra = {}) => mk({ id: "victim", level: 15, hp: 0, disposition: 1, ...extra });
  const offered = (combat, subject) => collectOtherDeathReactionOptions(combat, subject, "died").map((o) => `${o.reactor.id}:${o.def.id}`);

  it("offered for the balor's own recorded kill of a living creature of level 15+", () => {
    const b = balor(), v = victim();
    const combat = makeCombat([hero(), b, v]);
    noteDamageSource(v.actor.id, { attackerCombatantId: "balor", damageTypes: ["slashing"], kind: "strike" });
    expect(offered(combat, v)).toEqual(["balor:lifedrinker"]);
  });
  it("not for level 14, an ally's kill, no recorded source, or a construct/undead", () => {
    const cases = [
      [{ level: 14 }, "balor"], [{}, "ally"], [{}, null], [{ traits: ["construct"] }, "balor"], [{ traits: ["undead"] }, "balor"],
    ];
    for (const [vx, attacker] of cases) {
      clearDamageSources();
      const b = balor(), v = victim(vx);
      const combat = makeCombat([hero(), b, v]);
      if (attacker) noteDamageSource(v.actor.id, { attackerCombatantId: attacker, damageTypes: [], kind: "strike" });
      expect(offered(combat, v), JSON.stringify([vx, attacker])).toEqual([]);
    }
  });
  it("the source is read once per death, so every reactor sees the same one", () => {
    const b1 = balor({ id: "b1" }), b2 = balor({ id: "b2", x: 200 }), v = victim();
    const combat = makeCombat([hero(), b1, b2, v]);
    noteDamageSource(v.actor.id, { attackerCombatantId: "b1", damageTypes: [], kind: "strike" });
    expect(offered(combat, v)).toEqual(["b1:lifedrinker"]);
    expect(takeDamageSource(v.actor.id)).toBeNull();
  });
  it("a free option does not need an unused reaction; a non-free row still does", () => {
    const b = balor({ items: [freeItem("Lifedrinker"), reactionItem("Soul Feast", "<p>regaining @Damage[2d8[healing]]</p>")] });
    const v = victim();
    const combat = makeCombat([hero(), b, v]);
    combat.flags.reactionUsed = { balor: 1 };
    noteDamageSource(v.actor.id, { attackerCombatantId: "balor", damageTypes: [], kind: "strike" });
    expect(offered(combat, v)).toEqual(["balor:lifedrinker"]);
    delete combat.flags.reactionUsed;
    noteDamageSource(v.actor.id, { attackerCombatantId: "balor", damageTypes: [], kind: "strike" });
    expect(offered(combat, v).sort()).toEqual(["balor:lifedrinker", "balor:soul-feast"]);
  });
  it("a changed description (hash mismatch) is not offered", () => {
    const item = freeItem("Lifedrinker");
    item.system.description.value = item.system.description.value.replace("15th", "16th");
    const b = balor({ items: [item] }), v = victim();
    const combat = makeCombat([hero(), b, v]);
    noteDamageSource(v.actor.id, { attackerCombatantId: "balor", damageTypes: [], kind: "strike" });
    expect(offered(combat, v)).toEqual([]);
  });
  it("the victim's own death never answers itself and an unmanaged balor is skipped", () => {
    const b = balor({ agent: false }), v = victim();
    const combat = makeCombat([hero(), b, v]);
    noteDamageSource(v.actor.id, { attackerCombatantId: "balor", damageTypes: [], kind: "strike" });
    expect(offered(combat, v)).toEqual([]);
  });
});

describe("#1699 collectOtherDeathReactionOptions: Thus Always to Tyrants (finding 2)", () => {
  const sentinel = (extra = {}) => mk({ id: "sent", items: [freeItem("Thus Always to Tyrants")], level: 10, x: 100, ...extra });
  const offered = (combat, subject) => collectOtherDeathReactionOptions(combat, subject, "died").map((o) => o.def.id);
  it("fires for an ENEMY of the reactor killed by it at equal or higher level", () => {
    for (const level of [10, 12]) {
      clearDamageSources();
      const s = sentinel(), v = mk({ id: "v", level, hp: 0, disposition: 1 });
      const combat = makeCombat([hero(), s, v]);
      noteDamageSource(v.actor.id, { attackerCombatantId: "sent", damageTypes: [], kind: "strike" });
      expect(offered(combat, v)).toEqual(["thus-always-to-tyrants"]);
    }
  });
  it("not for a lower-level enemy, an ally, or another creature's kill", () => {
    const lower = mk({ id: "v", level: 9, hp: 0, disposition: 1 });
    const ally = mk({ id: "v", level: 12, hp: 0, disposition: -1 });
    const other = mk({ id: "v", level: 12, hp: 0, disposition: 1 });
    for (const [v, attacker] of [[lower, "sent"], [ally, "sent"], [other, "hero"]]) {
      clearDamageSources();
      const s = sentinel();
      const combat = makeCombat([hero(), s, v]);
      noteDamageSource(v.actor.id, { attackerCombatantId: attacker, damageTypes: [], kind: "strike" });
      expect(offered(combat, v)).toEqual([]);
    }
  });
});

describe("#1699 free options skip the reaction spend", () => {
  it("a died free row runs without marking the reaction used", async () => {
    const b = mk({ id: "balor", items: [freeItem("Lifedrinker")], level: 15, hp: 50, x: 100 });
    const v = mk({ id: "victim", level: 15, hp: 0, disposition: 1 });
    const combat = makeCombat([hero(), b, v]);
    noteDamageSource(v.actor.id, { attackerCombatantId: "balor", damageTypes: [], kind: "strike" });
    await applyDefeatIfReducedToZero(v);
    expect(v.toggles).toBe(1);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });
  it("a free option still runs when the reactor's reaction is already spent", async () => {
    const b = mk({ id: "balor", items: [freeItem("Lifedrinker")], level: 15, hp: 50, x: 100 });
    const v = mk({ id: "victim", level: 15, hp: 0, disposition: 1 });
    const combat = makeCombat([hero(), b, v]);
    combat.flags.reactionUsed = { balor: 1 };
    noteDamageSource(v.actor.id, { attackerCombatantId: "balor", damageTypes: [], kind: "strike" });
    await applyDefeatIfReducedToZero(v);
    expect(combat.flags.reactionUsed).toEqual({ balor: 1 });
  });
  it("resolveReactions runs a free option for a spent reactor, each free option on its own, and skips a non-free one", async () => {
    const b = mk({ id: "balor", items: [freeItem("Lifedrinker")], level: 15, hp: 50, x: 100 });
    const v = mk({ id: "victim", level: 15, hp: 0, disposition: 1 });
    const combat = makeCombat([hero(), b, v]);
    combat.flags.reactionUsed = { balor: 1 };
    const free = { reactor: b, def: def("lifedrinker"), ctx: {} };
    const normal = { reactor: b, def: def("soul-feast"), ctx: {} };
    const ran = [];
    const exec = async (chosen) => { ran.push(chosen.def.id); return {}; };
    await resolveReactions(combat, { trigger: "died", subject: v, options: [free] }, exec);
    await resolveReactions(combat, { trigger: "died", subject: v, options: [normal] }, exec);
    expect(ran).toEqual(["lifedrinker"]);
  });
});

describe("#1699 Never Fall at the free death step", () => {
  const obrimar = (extra = {}) => mk({ id: "obrimar", items: [freeItem("Never Fall")], hp: 0, max: 200, level: 16, ...extra });
  const hpOf = (c) => c.actor.system.attributes.hp.value;

  it("the first drop stands at 25 HP, sets the flag, and the reaction stays unused", async () => {
    const o = obrimar();
    const combat = makeCombat([hero(), o]);
    await applyDefeatIfReducedToZero(o);
    expect(o.toggles).toBe(0);
    expect(o.isDefeated).toBe(false);
    expect(hpOf(o)).toBe(25);
    expect(o.actor.actorFlags["neverFall.usedAt"]).toBe(1000);
    expect(combat.flags.reactionUsed).toBeUndefined();
    expect(combat.flags.deathReactionHandled).toBeUndefined();
    expect(ChatMessage.calls.filter((c) => String(c.content).includes("NeverFall"))).toHaveLength(1);
  });
  it("the second drop within a day is a normal defeat; after 86400 s it works again", async () => {
    const o = obrimar();
    makeCombat([hero(), o]);
    await applyDefeatIfReducedToZero(o);
    o.actor.system.attributes.hp.value = 0;
    game.time.worldTime = 1000 + 86399;
    await applyDefeatIfReducedToZero(o);
    expect(o.toggles).toBe(1);
    expect(hpOf(o)).toBe(0);

    const p = obrimar({ id: "p" });
    makeCombat([hero(), p]);
    game.time.worldTime = 1000;
    await applyDefeatIfReducedToZero(p);
    p.actor.system.attributes.hp.value = 0;
    game.time.worldTime = 1000 + 86400;
    await applyDefeatIfReducedToZero(p);
    expect(p.toggles).toBe(0);
    expect(hpOf(p)).toBe(25);
    expect(p.actor.actorFlags["neverFall.usedAt"]).toBe(87400);
  });
  it("a creature without the item, an unmanaged one and a changed description are untouched", async () => {
    const plain = obrimar({ id: "plain", items: [] });
    const unmanaged = obrimar({ id: "un", agent: false });
    const edited = obrimar({ id: "ed", items: [(() => { const i = freeItem("Never Fall"); i.system.description.value = i.system.description.value.replace("25", "45"); return i; })()] });
    for (const c of [plain, unmanaged, edited]) {
      makeCombat([hero(), c]);
      await applyDefeatIfReducedToZero(c);
      expect(c.toggles, c.id).toBe(1);
      expect(hpOf(c), c.id).toBe(0);
    }
  });
  it("runs before Ferocity (Ferocity untouched until the second drop) and does not spend the reaction", async () => {
    const o = obrimar({ items: [ferocityItem(), freeItem("Never Fall")] });
    const combat = makeCombat([hero(), o]);
    await applyDefeatIfReducedToZero(o);
    expect(hpOf(o)).toBe(25);
    expect(o.actor.increased).toEqual([]);
    o.actor.system.attributes.hp.value = 0;
    await applyDefeatIfReducedToZero(o);
    expect(o.actor.increased).toEqual(["wounded"]);
    expect(hpOf(o)).toBe(1);
    expect(o.toggles).toBe(0);
    expect(combat.flags.reactionUsed).toEqual({ obrimar: 1 });
  });
  it("Undying Myth runs BEFORE Never Fall: points spent, Never Fall flag unset", async () => {
    const f = mythSlice.entries[0];
    const um = { type: "action", name: f.name, system: { actionType: { value: "free" }, description: { value: f.item.system.description.value } } };
    const o = obrimar({ items: [freeItem("Never Fall"), um] });
    o.actor.system.resources = { mythicPoints: { value: 3, max: 3 } };
    makeCombat([hero(), o]);
    await applyDefeatIfReducedToZero(o);
    expect(o.actor.actorFlags["neverFall.usedAt"]).toBeUndefined();
    expect(o.actor.system.resources.mythicPoints.value).toBe(0);
    expect(o.toggles).toBe(0);
    // no points left: Never Fall is the next free cancel
    o.actor.system.attributes.hp.value = 0;
    await applyDefeatIfReducedToZero(o);
    expect(o.actor.actorFlags["neverFall.usedAt"]).toBe(1000);
    expect(hpOf(o)).toBe(25);
  });
});
