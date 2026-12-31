import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyBasicSaveDamage, autoDefeatZeroHpNpcs } from "../scripts/dungeon-combat.mjs";
import { setTriggerTable, validateTriggerTable, clearDamageSources } from "../scripts/npc-trigger-abilities.mjs";

// #4512: the pf2e SYSTEM defeats an NPC inside its own damage call (the combatant is already `isDefeated` when the module's seam runs), so the seam's `!target.isDefeated` branch never ran
// the OTHER creatures' "died" reactions (Thus Always to Tyrants, Soul Feast, ...). The real order here: applyBasicSaveDamage -> note written -> the damage call -> the system sets 0 HP and
// isDefeated -> the updateActor hook (autoDefeatZeroHpNpcs, as module.mjs calls it) -> the module's own defeat step. Live shapes: a troop victim's segments share the base actor id.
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

import { noteDamageSource } from "../scripts/npc-trigger-abilities.mjs";
const noteSource = (v, c) => noteDamageSource(v.actor.id, { attackerCombatantId: c.id, damageTypes: [], kind: "save" });

beforeEach(() => { installStubs(); setTriggerTable(tableEntries); clearDamageSources(); seen.length = 0; });
afterEach(() => { setTriggerTable(null); clearDamageSources(); });

const roll = (total) => ({ total, alter: async (m) => ({ total: Math.floor(total * m) }) });
const caster = (extra = {}) => mk({ id: "ka", items: [freeItem("Thus Always to Tyrants")], level: 4, hp: 50, x: 100, ...extra });
/** A victim whose damage call is the SYSTEM's: HP drops, the system defeats the combatant, and the updateActor hook runs inside the call. */
function systemVictim(extra = {}) {
  const v = mk({ id: "vic", level: 4, hp: 1, disposition: 1, ...extra });
  v.actorId = v.actor.id;
  const store = {};
  v.token.setFlag = async (_m, k, val) => { store[k] = val; };
  v.token.getFlag = (_m, k) => store[k];
  v.actor.applyDamage = async ({ damage }) => {
    v.actor.system.attributes.hp.value = Math.max(0, v.actor.system.attributes.hp.value - damage.total);
    if (v.actor.system.attributes.hp.value === 0) {
      v.isDefeated = true; // the system's own defeat
      await autoDefeatZeroHpNpcs(v.actor, { system: { attributes: { hp: { value: 0 } } } }); // the updateActor hook, inside the damage call
    }
  };
  return v;
}
const killedBy = (id) => seen.filter((s) => s.id === "thus-always-to-tyrants" && s.result.performed).length;

describe("the system defeats the victim inside the damage call (#4512)", () => {
  it("a plain victim: the bearer's kill offers the aura EXACTLY once (the module's own defeat step afterwards adds nothing)", async () => {
    const c = caster(), v = systemVictim();
    makeCombat([hero(), c, v]);
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    expect(v.isDefeated).toBe(true);
    expect(killedBy()).toBe(1);
  });
  it("a TROOP victim (two segments sharing the base actor id): once, not once per segment", async () => {
    const c = caster(), v = systemVictim();
    const seg = { ...v.token, id: "vic-t2" };
    Object.defineProperty(v, "tokens", { get: () => [v.token, seg] });
    makeCombat([hero(), c, v]);
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    expect(killedBy()).toBe(1);
  });
  it("the module's own branch (the victim is NOT pre-defeated) still offers it exactly once", async () => {
    const c = caster(), v = systemVictim();
    v.actor.applyDamage = async ({ damage }) => { v.actor.system.attributes.hp.value = Math.max(0, v.actor.system.attributes.hp.value - damage.total); };
    makeCombat([hero(), c, v]);
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    expect(killedBy()).toBe(1);
  });
  it("a killer other than the bearer: nothing offered on either path", async () => {
    const c = caster(), v = systemVictim(), other = mk({ id: "other", level: 4, hp: 50, x: 200 });
    makeCombat([hero(), c, v, other]);
    await applyBasicSaveDamage(roll(5), "failure", v, other);
    expect(killedBy()).toBe(0);
  });
  it("the hook firing again for the same death (same round) does not double it", async () => {
    const c = caster(), v = systemVictim();
    makeCombat([hero(), c, v]);
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    await autoDefeatZeroHpNpcs(v.actor, { system: { attributes: { hp: { value: 0 } } } });
    expect(killedBy()).toBe(1);
  });
  it("a corpse hit again, in a LATER round, offers nothing", async () => {
    const c = caster(), v = systemVictim();
    const combat = makeCombat([hero(), c, v]);
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    expect(killedBy()).toBe(1);
    combat.round = 2;
    noteSource(v, c);
    await autoDefeatZeroHpNpcs(v.actor, { system: { attributes: { hp: { value: 0 } } } });
    expect(killedBy()).toBe(1);
  });
  it("a victim whose own Ferocity keeps it standing: the system's defeat is undone and no \"died\" reaction of anyone runs", async () => {
    const c = caster(), v = systemVictim({ items: [ferocityItem()] });
    makeCombat([hero(), c, v]);
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    expect(v.isDefeated).toBe(false);
    expect(killedBy()).toBe(0);
  });
  // Foundry's Hooks.callAll does not await an async handler: the updateActor hook's work CONTINUES after the damage call returned, i.e. after applyBasicSaveDamage settled the
  // tracked damage and dropped the killer note. The killer must still be known to that late run.
  it("the hook's work runs AFTER the damage call returned (not awaited, as Hooks.callAll): the bearer is still the killer, offered once", async () => {
    const c = caster(), v = systemVictim();
    let late;
    v.actor.applyDamage = async ({ damage }) => {
      v.actor.system.attributes.hp.value = Math.max(0, v.actor.system.attributes.hp.value - damage.total);
      v.isDefeated = true;
      late = new Promise((resolve) => setTimeout(resolve, 0)).then(() => autoDefeatZeroHpNpcs(v.actor, { system: { attributes: { hp: { value: 0 } } } })); // not awaited by the damage call
    };
    makeCombat([hero(), c, v]);
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    await late;
    expect(killedBy()).toBe(1);
  });
  it("the late hook for a creature that SURVIVED (HP above 0) leaves no note behind to credit a later untracked death", async () => {
    const c = caster(), v = systemVictim({ hp: 30 });
    const combat = makeCombat([hero(), c, v]);
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    expect(v.actor.system.attributes.hp.value).toBe(25);
    v.actor.system.attributes.hp.value = 0; v.isDefeated = true; // a later death with no tracked damage (persistent damage, a hazard)
    await autoDefeatZeroHpNpcs(v.actor, { system: { attributes: { hp: { value: 0 } } } });
    expect(killedBy()).toBe(0);
    expect(combat).toBeTruthy();
  });
  // The kept note is bounded (#4512): overwritten by the next tracked damage, dropped when the target is healed, ignored in a later round, cleared on read and at combat end.
  it("a kept note does not credit a LATER death in a later round (no tracked damage the second time)", async () => {
    const c = caster(), v = systemVictim();
    v.actor.applyDamage = async ({ damage }) => { v.actor.system.attributes.hp.value = Math.max(0, v.actor.system.attributes.hp.value - damage.total); }; // no hook: the note stays kept
    const combat = makeCombat([hero(), c, v]);
    combat.round = 1;
    v.actor.system.attributes.hp.value = 1;
    await applyBasicSaveDamage(roll(5), "failure", v, c); // the module's own seam reads (and clears) it: re-note as a kept one
    seen.length = 0;
    v.isDefeated = false; v.actor.system.attributes.hp.value = 1;
    v.actor.applyDamage = async ({ damage }) => { v.actor.system.attributes.hp.value = 0; v.isDefeated = true; };
    // damage that leaves a kept note but whose death read never happens this round
    await applyBasicSaveDamage(roll(5), "failure", v, c);
    seen.length = 0; v.isDefeated = false; v.actor.system.attributes.hp.value = 0; // revived at 1 below, then dies untracked in round 2
    combat.round = 2;
    await autoDefeatZeroHpNpcs(v.actor, { system: { attributes: { hp: { value: 0 } } } });
    expect(killedBy()).toBe(0);
  });
  it("the next tracked damage by a DIFFERENT attacker replaces a kept note: the first killer is not credited for the second death", async () => {
    const c = caster(), v = systemVictim(), other = mk({ id: "other", level: 4, hp: 50, x: 200 });
    v.actor.applyDamage = async ({ damage }) => { v.actor.system.attributes.hp.value = Math.max(0, v.actor.system.attributes.hp.value - damage.total); }; // no defeat, no hook
    makeCombat([hero(), c, v, other]);
    await applyBasicSaveDamage(roll(5), "failure", v, c); // v at 0 HP, defeated by the module's own seam; its note read
    noteSource(v, c); // a kept note for c (as a late hook would have left)
    v.isDefeated = false; v.actor.system.attributes.hp.value = 1;
    seen.length = 0;
    await applyBasicSaveDamage(roll(5), "failure", v, other); // a different killer
    expect(killedBy()).toBe(0);
  });
  it("healing the target (an update with HP above 0) drops a kept note", async () => {
    const c = caster(), v = systemVictim();
    makeCombat([hero(), c, v]);
    const { noteDamageSource: note, takeDamageSource: take } = await import("../scripts/npc-trigger-abilities.mjs");
    note(v.actor.id, { attackerCombatantId: c.id, damageTypes: [], kind: "save", keptRound: 1 });
    v.actor.system.attributes.hp.value = 5;
    await autoDefeatZeroHpNpcs(v.actor, { system: { attributes: { hp: { value: 5 } } } });
    expect(take(v.actor.id)).toBeNull();
  });
  it("an in-flight note (no keptRound) survives an update that leaves the target standing: only a KEPT note is dropped on a heal", async () => {
    const c = caster(), v = systemVictim({ hp: 30 });
    makeCombat([hero(), c, v]);
    const { takeDamageSource: take } = await import("../scripts/npc-trigger-abilities.mjs");
    noteSource(v, c);
    await autoDefeatZeroHpNpcs(v.actor, { system: { attributes: { hp: { value: 29 } } } });
    expect(take(v.actor.id)).toMatchObject({ attackerCombatantId: "ka" });
  });
  it("a hook with no HP change in its diff (not a damage hit) runs nothing", async () => {
    const c = caster(), v = systemVictim();
    makeCombat([hero(), c, v]);
    v.actor.system.attributes.hp.value = 0;
    v.isDefeated = true;
    noteSource(v, c);
    await autoDefeatZeroHpNpcs(v.actor, { system: { attributes: { temp: 3 } } });
    expect(killedBy()).toBe(0);
  });
});
