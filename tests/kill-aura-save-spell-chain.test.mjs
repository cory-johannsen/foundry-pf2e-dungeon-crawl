import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyBasicSaveDamage } from "../scripts/dungeon-combat.mjs";
import { setTriggerTable, validateTriggerTable, clearDamageSources, noteDamageSource } from "../scripts/npc-trigger-abilities.mjs";

// #4431 (kill aura): the REAL chain a burst kill takes: applyBasicSaveDamage(roll, outcome, victim, caster) -> the damage seam -> the defeat step ->
// the "died" trigger -> the reviewed Thus Always to Tyrants row. Only the aura's own executor is observed (its effect/save deps are not under test here).
const seen = [];
vi.mock("../scripts/npc-trigger-abilities.mjs", async (orig) => {
  const m = await orig();
  return { ...m, executeTriggerAbility: async (chosen, deps) => { const r = await m.executeTriggerAbility(chosen, deps); seen.push({ id: chosen.def.id, result: r }); return r; } };
});
const GRID = 100;
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-trigger-slice.json");
const tableEntries = validateTriggerTable(load("data/npc-trigger-abilities.json")).entries;
const sliceItem = (name) => slice.entries.find((e) => e.name === name).item;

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

beforeEach(() => { installStubs(); setTriggerTable(tableEntries); clearDamageSources(); seen.length = 0; });
afterEach(() => { setTriggerTable(null); clearDamageSources(); });

// A DamageRoll with the live shape enough for applyBasicSaveDamage: total, alter(), no instances needed for a plain apply.
const roll = (total) => ({ total, alter: async (m) => ({ total: Math.floor(total * m) }) });
/** The victim's damage call takes HP down by the roll's total, as pf2e's own applyDamage does. */
function lethal(v) {
  v.actor.applyDamage = async ({ damage }) => { v.actor.system.attributes.hp.value = Math.max(0, v.actor.system.attributes.hp.value - damage.total); };
}

describe("a save-spell kill by the aura's bearer reaches the kill aura (#4431)", () => {
  const caster = (extra = {}) => mk({ id: "ka", items: [freeItem("Thus Always to Tyrants")], level: 4, hp: 50, x: 100, ...extra });
  const victim = (extra = {}) => { const v = mk({ id: "vic", level: 4, hp: 1, disposition: 1, ...extra }); lethal(v); return v; };

  it("a 1-HP enemy of equal level killed by the bearer's burst damage: the aura's executor runs for the bearer", async () => {
    const c = caster(), v = victim();
    makeCombat([hero(), c, v]);
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    expect(v.toggles).toBe(1); // the victim really died through the seam
    expect(seen.map((s) => [s.id])).toEqual([["thus-always-to-tyrants"]]);
  });
  it("the same kill with the live frequency already spent (once per hour, value 0) runs the executor and it performs nothing, silently", async () => {
    const item = freeItem("Thus Always to Tyrants");
    item.system.frequency = { max: 1, per: "PT1H", value: 0 }; // LIVE shape: the derived value is present beside max/per
    const c = caster({ items: [item] }), v = victim();
    makeCombat([hero(), c, v]);
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    expect(seen).toHaveLength(1);
    expect(seen[0].result.performed ?? false).toBe(false);
  });
  // #4512: a row the creature HAS that did not pass its gates, or whose run did nothing, is never silent: the agent log names the first failing gate and the killer the death saw.
  const logOf = (combat) => (combat.flags.agentLog ?? []).filter((r) => r.combatantId === "ka").map((r) => r.summary).join("\n");
  it("a kill by ANOTHER attacker logs, for the bearer, that the Tyrants row failed at killedByReactor and who the killer was", async () => {
    const c = caster(), v = victim(), other = mk({ id: "other", level: 4, hp: 50, x: 200 });
    const combat = makeCombat([hero(), c, v, other]);
    await applyBasicSaveDamage(roll(5), "failure", v, other);
    expect(logOf(combat)).toMatch(/Thus Always to Tyrants.*killer other.*failed at subject:killedByReactor.*not offered/s);
  });
  it("the log line says which actor id the death looked up and which ids held a note (#4512: settles a keying doubt from one live run)", async () => {
    const c = caster(), v = victim(), other = mk({ id: "other", level: 4, hp: 50, x: 200 });
    const combat = makeCombat([hero(), c, v, other]);
    clearDamageSources();
    v.actor.system.attributes.hp.value = 0;
    noteDamageSource("some-other-actor", { attackerCombatantId: "ka", damageTypes: [], kind: "save" });
    await (await import("../scripts/dungeon-combat.mjs")).applyDefeatIfReducedToZero(v);
    expect(logOf(combat)).toMatch(/killer unknown, looked up actor vic-actor \(token actor (vic-actor|null)\), notes held for \[some-other-actor\]/);
  });
  it("a kill whose killer note is missing logs 'killer unknown' for the bearer", async () => {
    const c = caster(), v = victim();
    const combat = makeCombat([hero(), c, v]);
    clearDamageSources();
    v.actor.system.attributes.hp.value = 0; // an untracked death (e.g. the system's own defeat): no note was written
    await (await import("../scripts/dungeon-combat.mjs")).applyDefeatIfReducedToZero(v);
    expect(logOf(combat)).toMatch(/Thus Always to Tyrants.*killer unknown.*failed at subject:killedByReactor/s);
  });
  it("the bearer's own kill logs no not-offered line for the row (it was offered)", async () => {
    const c = caster(), v = victim();
    const combat = makeCombat([hero(), c, v]);
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    expect(logOf(combat)).not.toMatch(/not offered/);
  });
  it("the death of an ALLY of the bearer (the row's relation gate) logs nothing about the row: no noise for deaths the row never covers", async () => {
    const c = caster(), v = victim({ disposition: -1 });
    const combat = makeCombat([hero(), c, v]);
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    expect(logOf(combat)).not.toMatch(/Thus Always to Tyrants/);
  });
  it("a spent once-per-hour frequency tells the GM the aura did not run (whisper), still performing nothing", async () => {
    const item = freeItem("Thus Always to Tyrants");
    item.system.frequency = { max: 1, per: "PT1H", value: 0 };
    const c = caster({ items: [item] }), v = victim();
    makeCombat([hero(), c, v]);
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    expect(seen[0].result.performed ?? false).toBe(false);
    expect(ChatMessage.calls.map((m) => m.content).join("\n")).toMatch(/Thus Always to Tyrants.*(already used|frequency)/s);
  });
  it("a kill noted for a DIFFERENT attacker (another combatant) offers nothing", async () => {
    const c = caster(), v = victim(), other = mk({ id: "other", level: 4, hp: 50, x: 200 });
    makeCombat([hero(), c, v, other]);
    await applyBasicSaveDamage(roll(5), "failure", v, other);
    expect(seen).toEqual([]);
  });
});
