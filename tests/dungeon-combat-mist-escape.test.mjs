// #2127: Mist Escape through the REAL defeat path (applyDefeatIfReducedToZero -> applyDeathReactionsAtSeam ->
// runFreeDeathCancels -> useMistEscape -> the real Turn to Mist executor) and the system-defeat fallback
// (autoDefeatZeroHpNpcs -> maybeRunDeathReactionAfterSystemDefeat). Items and the Vapor Form base effect are the real
// pf2e 8.7.2 pack data (tests/fixtures/mist-escape-real.json); the prose and trigger tables are the shipped ones.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("../scripts/combat-leaves-4.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, proseDeps: async () => globalThis.__mistProseDeps() };
});

const { applyDefeatIfReducedToZero, autoDefeatZeroHpNpcs, getPendingAgentTurn, applyAgentDecision, mistEscapeDeps } = await import("../scripts/dungeon-combat.mjs");
const { registerMistEscapeHooks } = await import("../scripts/mist-escape-runtime.mjs");
const { validateTriggerTable, setTriggerTable } = await import("../scripts/npc-trigger-abilities.mjs");
const { isMistEscapeActive } = await import("../scripts/mist-escape.mjs");

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const REAL = load("tests/fixtures/mist-escape-real.json");
const PROSE = load("data/npc-prose-abilities.json");
const TRIGGERS = validateTriggerTable(load("data/npc-trigger-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;
let combatCounter = 0;

const realItem = (name, id) => ({ id, type: "action", name, slug: name.toLowerCase().replace(/ /g, "-"), system: structuredClone(REAL.items[name].system), toMessage: vi.fn(async () => {}), update: vi.fn() });

function installStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s }, audio: { AudioHelper: { play: () => {} } } };
  globalThis.ChatMessage = { calls: [], create: async (d) => (ChatMessage.calls.push(d), { id: "m", ...d }), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    time: { worldTime: 1000 },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], find(fn) { return this.contents.find(fn); }, filter(fn) { return this.contents.filter(fn); }, has() { return false; }, get() { return null; } },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    pf2e: { Modifier: class {} },
  };
}

/** The Count (agent-controlled NPC, 65 max HP) with the real Mist Escape and Turn to Mist; flags live in `store`. */
function makeCount({ withAbility = true, hp = 0, extraItems = [], x = 0 } = {}) {
  const store = {};
  const items = withAbility ? [realItem("Mist Escape", "me1"), realItem("Turn to Mist", "tm1"), ...extraItems] : [...extraItems];
  items.get = (id) => items.find((i) => i.id === id);
  const statuses = new Set();
  const actor = {
    id: "count-actor", type: "npc", name: "The Count of Petals", uuid: "Actor.count", items,
    system: { actions: [], attributes: { hp: { value: hp, max: 65 } }, movement: { speeds: { land: { value: 25 }, fly: { value: 0 } } } },
    store, statuses, effectsMade: [],
    getFlag: (m, k) => (m === MODULE ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { store[k] = structuredClone(v); }),
    unsetFlag: vi.fn(async (m, k) => { delete store[k]; }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) { const i = items.findIndex((e) => e.id === id); if (i >= 0) items.splice(i, 1); } return []; }),
    update: vi.fn(async (u) => { for (const [p, v] of Object.entries(u)) if (p === "system.attributes.hp.value") actor.system.attributes.hp.value = v; }),
    toggleStatusEffect: vi.fn(async (slug) => { statuses.has(slug) ? statuses.delete(slug) : statuses.add(slug); }),
    getCondition: () => null,
    increaseCondition: vi.fn(),
  };
  const token = { id: "count-t", getFlag: () => undefined, x, y: 0, width: 1, height: 1, disposition: -1, update: vi.fn(async (p) => Object.assign(token, p)), move: async function (p) { Object.assign(this, p); } };
  const combatant = {
    id: "count", actorId: "count-actor", name: "The Count of Petals", tokenId: "count-t", isDefeated: false, initiative: 17, token, actor,
    getFlag: (_m, k) => (k === "agentControlled" ? true : undefined),
    toggles: [],
    // pf2e 8.7.2 Combatant#toggleDefeated: `defeated` and the actor's "dead" overlay status change together.
    toggleDefeated: vi.fn(async function ({ to = !combatant.isDefeated } = {}) {
      if (to === combatant.isDefeated) return;
      combatant.toggles.push(to);
      combatant.isDefeated = to;
      await actor.toggleStatusEffect("dead", { overlay: true });
    }),
  };
  return { combatant, actor, token, store, items };
}

const hero = () => ({
  id: "hero", name: "Hero", isDefeated: false, token: { id: "hero-t", x: 2000, y: 0, width: 1, height: 1, disposition: 1 },
  actor: { id: "pc-actor", type: "character", conditions: [], system: { attributes: { hp: { value: 40, max: 40 } } } }, getFlag: () => false,
});
const coffinToken = (gx = 6, name = "Coffin") => ({ id: "coffin-t", name, x: gx * GRID, y: 0, width: 1, height: 1, flags: {}, getFlag: () => undefined });

function makeCombat(count, tokens = [coffinToken()]) {
  const flags = { dungeonSlot: 1 };
  const combatants = [hero(), count.combatant];
  const scene = { id: "s", grid: { size: GRID, distance: 5 }, tokens: (() => { const all = [count.token, ...tokens]; all.get = (id) => all.find((t) => t.id === id); all.contents = all; return all; })(), walls: { contents: [] }, regions: [] };
  const combat = {
    id: `c${++combatCounter}`, round: 1, turn: 1, started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    scene, getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; }, flags,
  };
  combat.combatant = count.combatant;
  game.combats.contents.push(combat);
  for (const c of combatants) c.parent = combat;
  return combat;
}

/** The shared prose-executor deps, with the REAL Vapor Form effect as the form base. */
function proseDepsFor(actor) {
  return {
    table: PROSE,
    actorActionItems: (a) => Array.from(a.items).filter((i) => i.type === "action"),
    actionItemSlug: (i) => i.slug,
    isAbilityRecharged: () => true,
    record: vi.fn(),
    loadFormBase: async () => structuredClone({ img: REAL.vaporForm.img, system: { rules: REAL.vaporForm.system.rules, description: REAL.vaporForm.system.description } }),
    createTimedEffectFromRules: vi.fn(async (_c, _i, _t, rules, _s, opts) => {
      const fx = { id: "fx1", type: "effect", name: opts.name, uuid: "Actor.count.Item.fx1", rules };
      actor.items.push(fx);
      actor.effectsMade.push(fx);
      return fx;
    }),
    createLinkedEffect: vi.fn(), announce: vi.fn(),
  };
}

let count;
beforeEach(() => {
  installStubs();
  setTriggerTable(TRIGGERS);
  count = makeCount();
  globalThis.__mistProseDeps = () => proseDepsFor(count.actor);
});
afterEach(() => {
  setTriggerTable(null);
  delete globalThis.__mistProseDeps;
});

const chats = () => ChatMessage.calls.map((c) => String(c.content));

describe("Mist Escape at the defeat seam (#2127)", () => {
  it("a Count at 0 HP with a coffin turns to mist instead of being defeated", async () => {
    const combat = makeCombat(count);
    await applyDefeatIfReducedToZero(count.combatant);
    expect(count.combatant.toggleDefeated).not.toHaveBeenCalled();
    expect(count.combatant.isDefeated).toBe(false);
    expect(count.actor.system.attributes.hp.value).toBe(0);
    expect(count.store.mistEscape).toEqual({ coffinTokenId: "coffin-t", startedWorldTime: 1000, expiresAtWorldTime: 8200, phase: "active" });
    expect(count.store.form).toMatchObject({ slug: "vapor-form", entryKey: "turn-to-mist|count-of-petals" });
    expect(count.actor.effectsMade.map((e) => e.name)).toEqual(["Vapor Form"]);
    expect(chats().some((c) => /turns to mist/.test(c))).toBe(true);
    expect(combat.flags.reactionUsed).toBeUndefined();
    expect(isMistEscapeActive(count.actor)).toBe(true);
  });

  it("a Count WITHOUT the ability falls normally, with no record and no form", async () => {
    count = makeCount({ withAbility: false });
    globalThis.__mistProseDeps = () => proseDepsFor(count.actor);
    makeCombat(count);
    await applyDefeatIfReducedToZero(count.combatant);
    expect(count.combatant.isDefeated).toBe(true);
    expect(count.store.mistEscape).toBeUndefined();
    expect(count.store.form).toBeUndefined();
  });

  it("no coffin on the scene: he falls normally and keeps the ability unspent", async () => {
    makeCombat(count, []);
    await applyDefeatIfReducedToZero(count.combatant);
    expect(count.combatant.isDefeated).toBe(true);
    expect(count.store.mistEscape).toBeUndefined();
  });

  it("a failed Turn to Mist leaves no record and he falls normally", async () => {
    globalThis.__mistProseDeps = () => ({ ...proseDepsFor(count.actor), loadFormBase: async () => null });
    makeCombat(count);
    await applyDefeatIfReducedToZero(count.combatant);
    expect(count.combatant.isDefeated).toBe(true);
    expect(count.store.mistEscape).toBeUndefined();
    expect(count.store.form).toBeUndefined();
  });

  it("a second hit while in mist form does not defeat him", async () => {
    makeCombat(count);
    await applyDefeatIfReducedToZero(count.combatant);
    await applyDefeatIfReducedToZero(count.combatant);
    expect(count.combatant.toggleDefeated).not.toHaveBeenCalled();
    expect(count.store.mistEscape.phase).toBe("active");
    expect(count.actor.effectsMade).toHaveLength(1);
  });

  it("an ended escape is never offered again", async () => {
    makeCombat(count);
    count.store.mistEscape = { coffinTokenId: "coffin-t", startedWorldTime: 0, expiresAtWorldTime: 7200, phase: "ended" };
    await applyDefeatIfReducedToZero(count.combatant);
    expect(count.combatant.isDefeated).toBe(true);
    expect(count.actor.effectsMade).toHaveLength(0);
  });
});

describe("damage outside the seam while in mist form (#2127)", () => {
  it("the system's defeat is undone, and defeated flag, dead status and initiative stay consistent", async () => {
    makeCombat(count);
    await applyDefeatIfReducedToZero(count.combatant);
    // pf2e applies damage itself and defeats the combatant (flag + dead overlay) before our hook runs.
    await count.combatant.toggleDefeated({ to: true });
    expect(count.actor.statuses.has("dead")).toBe(true);
    await autoDefeatZeroHpNpcs(count.actor, { system: { attributes: { hp: { value: 0 } } } });
    expect(count.combatant.isDefeated).toBe(false);
    expect(count.actor.statuses.has("dead")).toBe(false); // never half-defeated
    expect(count.combatant.initiative).toBe(17);
    expect(count.combatant.toggles).toEqual([true, false]);
    expect(count.store.mistEscape.phase).toBe("active");
    expect(count.actor.effectsMade).toHaveLength(1); // nothing else ran
  });

  it("a Count without the ability keeps the system's defeat", async () => {
    count = makeCount({ withAbility: false });
    makeCombat(count);
    await count.combatant.toggleDefeated({ to: true });
    await autoDefeatZeroHpNpcs(count.actor, { system: { attributes: { hp: { value: 0 } } } });
    expect(count.combatant.isDefeated).toBe(true);
    expect(count.actor.statuses.has("dead")).toBe(true);
  });
});

/** A Count already in mist form: record active, the real form effect on, coffin at `coffinGx`. */
async function intoMist({ coffinGx = 6 } = {}) {
  const combat = makeCombat(count, [coffinToken(coffinGx)]);
  await applyDefeatIfReducedToZero(count.combatant);
  // The Vapor Form flies (10 ft); the live Speeds shape is movement.speeds[type].{value,base}.
  count.actor.system.movement.speeds.fly = { value: 10, base: 10 };
  return combat;
}

describe("the mist's turn (#2127)", () => {
  it("offers only the coffin Stride and End Turn, through the real candidate build", async () => {
    const combat = await intoMist();
    const turn = await getPendingAgentTurn(combat);
    expect(turn.candidates.map((c) => c.id)).toEqual(["stride:mistEscape", "endTurn"]);
  });

  it("a creature that is not in mist keeps its normal candidates", async () => {
    count = makeCount({ hp: 30 });
    const combat = makeCombat(count);
    const turn = await getPendingAgentTurn(combat);
    expect(turn.candidates.map((c) => c.id)).not.toContain("stride:mistEscape");
  });

  it("the Stride moves toward the coffin and does not end the escape while still far", async () => {
    const combat = await intoMist({ coffinGx: 10 });
    await applyAgentDecision(combat, "count", "stride:mistEscape");
    expect(count.token.x).toBeGreaterThan(0);
    expect(count.token.x).toBeLessThan(9 * GRID);
    expect(count.store.mistEscape.phase).toBe("active");
    expect(count.combatant.isDefeated).toBe(false);
  });

  it("arriving on or beside the coffin ends the form and defeats him the normal way", async () => {
    const combat = await intoMist({ coffinGx: 2 });
    await applyAgentDecision(combat, "count", "stride:mistEscape");
    expect(count.store.mistEscape).toMatchObject({ phase: "ended", endedReason: "arrived" });
    expect(count.store.form).toBeUndefined();
    expect(count.actor.items.some((i) => i.type === "effect")).toBe(false);
    expect(count.combatant.isDefeated).toBe(true);
    expect(count.actor.statuses.has("dead")).toBe(true);
    expect(chats().some((c) => /reaches the coffin/.test(c))).toBe(true);
  });

  it("past the two hours the Stride ends the escape instead of moving", async () => {
    const combat = await intoMist({ coffinGx: 10 });
    game.time.worldTime = 1000 + 7200;
    await applyAgentDecision(combat, "count", "stride:mistEscape");
    expect(count.store.mistEscape).toMatchObject({ phase: "ended", endedReason: "expired" });
    expect(count.token.x).toBe(0);
    expect(count.combatant.isDefeated).toBe(true);
  });
});

describe("ending the escape off his own turn (#2127)", () => {
  const hooks = () => {
    const handlers = {};
    registerMistEscapeHooks({ on: (n, f) => (handlers[n] = f) }, { isActiveGM: () => true, combatsOf: () => game.combats.contents, deps: mistEscapeDeps });
    return handlers;
  };

  it("the world clock reaching two hours ends it; one second short does not", async () => {
    await intoMist();
    const h = hooks();
    await h.updateWorldTime(1000 + 7199);
    expect(count.store.mistEscape.phase).toBe("active");
    await h.updateWorldTime(1000 + 7200);
    expect(count.store.mistEscape).toMatchObject({ phase: "ended", endedReason: "expired" });
    expect(count.combatant.isDefeated).toBe(true);
    expect(count.actor.statuses.has("dead")).toBe(true);
  });

  it("deleting the combat ends the form and leaves no active record", async () => {
    const combat = await intoMist();
    await hooks().deleteCombat(combat);
    expect(count.store.mistEscape).toMatchObject({ phase: "ended", endedReason: "combat-ended" });
    expect(count.store.form).toBeUndefined();
  });

  it("only the active GM acts", async () => {
    const combat = await intoMist();
    const handlers = {};
    registerMistEscapeHooks({ on: (n, f) => (handlers[n] = f) }, { isActiveGM: () => false, combatsOf: () => game.combats.contents, deps: mistEscapeDeps });
    await handlers.updateWorldTime(99999);
    await handlers.deleteCombat(combat);
    expect(count.store.mistEscape.phase).toBe("active");
  });

  it("a deleted coffin leaves End Turn only, and the clock still ends it", async () => {
    const combat = await intoMist();
    combat.scene.tokens.splice(combat.scene.tokens.findIndex((t) => t.id === "coffin-t"), 1);
    expect((await getPendingAgentTurn(combat)).candidates.map((c) => c.id)).toEqual(["endTurn"]);
    await hooks().updateWorldTime(1000 + 7200);
    expect(count.store.mistEscape.phase).toBe("ended");
  });
});
