import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyDefeatIfReducedToZero, autoDefeatZeroHpNpcs } from "../scripts/dungeon-combat.mjs";
import { setUndyingMythTable, validateUndyingMythTable, undyingMythOffer, UNDYING_MYTH_NAME } from "../scripts/undying-myth.mjs";

// #1675 Task 3: Undying Myth cancels the defeat in the #959 death seam as a FREE action.
const GRID = 100;
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-undying-myth-slice.json");
const table = validateUndyingMythTable(load("data/npc-undying-myth.json")).entries;
const sliceFor = (creature) => slice.entries.find((s) => s.actors.includes(creature));
const undyingItem = (creature, mutate = (t) => t) => {
  const f = sliceFor(creature);
  return { type: "action", name: f.name, system: { actionType: { value: "free" }, description: { value: mutate(f.item.system.description.value) } } };
};

let combatCounter = 0;
function installStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { calls: [], create: async (d) => (ChatMessage.calls.push(d), { id: "m", ...d }), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], find(fn) { return this.contents.find(fn); }, filter(fn) { return this.contents.filter(fn); }, has() { return false; }, get() { return null; } },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    pf2e: { Modifier: class {} },
  };
}

function setPath(obj, path, value) {
  const keys = path.split(".");
  let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] ??= {};
  o[keys.at(-1)] = value;
}

function strikeAction() {
  const rollCalls = [];
  return {
    type: "strike", ready: true, slug: "claw", label: "Claw", traits: [], rollCalls,
    item: { slug: "claw", isRanged: false, system: { attackEffects: { value: [] } } },
    variants: [{ roll: async (a) => { rollCalls.push(a); game.messages.contents.push({ id: `a${rollCalls.length}`, flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome: "success", dc: { value: 20 }, options: ["melee"] } } }, rolls: [{ total: 25, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] }] }); } }],
    damage: async () => ({ total: 6 }),
  };
}
const reactionItem = (name, html = "") => ({ type: "action", name, system: { actionType: { value: "reaction" }, rules: [], description: { value: html } } });
const ferocityItem = () => reactionItem("Ferocity", "<p>@Localize[PF2E.NPC.Abilities.Glossary.Ferocity]</p>");

/** An agent-controlled NPC at `hp` with `points` Mythic Points (max 3 unless `mythic: false`). */
function mythNpc({ id = "boss", creature = "Verex-That-Was", items, hp = 0, maxHp = 100, points = 3, mythic = true, agent = true, strikes = [], x = 0, controlled = agent } = {}) {
  const c = {
    id, name: id, tokenId: `${id}-t`, isDefeated: false,
    token: { id: `${id}-t`, x, y: 0, width: 1, height: 1, disposition: -1, move: async function (p) { Object.assign(this, p); } },
    getFlag: (_m, k) => (k === "agentControlled" ? controlled : undefined),
    toggles: 0,
    toggleDefeated: async () => { c.toggles++; c.isDefeated = !c.isDefeated; },
  };
  c.actor = {
    id: `${id}-actor`, type: "npc", name: id, items: items ?? [undyingItem(creature)],
    system: { actions: strikes, attributes: { hp: { value: hp, ...(maxHp == null ? {} : { max: maxHp }) } }, resources: { mythicPoints: { value: points, max: mythic ? 3 : 0 } }, movement: { speeds: { land: { value: 30 } } } },
    updates: [], increased: [],
    update: async (u) => { c.actor.updates.push(u); for (const [p, v] of Object.entries(u)) setPath(c.actor, p, v); },
    getCondition: () => null,
    increaseCondition: async (s) => c.actor.increased.push(s),
  };
  return c;
}
function hero() {
  const c = mythNpc({ id: "hero", items: [], x: 0 });
  c.actor.type = "character"; c.actor.id = "pc-actor"; c.actor.conditions = []; c.token.disposition = 1; c.getFlag = () => false;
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
const hpOf = (c) => c.actor.system.attributes.hp.value;
const pointsOf = (c) => c.actor.system.resources.mythicPoints.value;
const umChats = () => ChatMessage.calls.filter((c) => String(c.content).includes("UndyingMythChat"));

beforeEach(() => { installStubs(); setUndyingMythTable(table); });
afterEach(() => setUndyingMythTable(null));

describe("#1675 Undying Myth at the death seam", () => {
  it("cancels the defeat, spends all points, heals halfMax, posts one chat line, and leaves the reaction unused", async () => {
    const b = mythNpc({ maxHp: 101 });
    const combat = makeCombat([hero(), b]);
    await applyDefeatIfReducedToZero(b);
    expect(b.toggles).toBe(0);
    expect(b.isDefeated).toBe(false);
    expect(pointsOf(b)).toBe(0);
    expect(hpOf(b)).toBe(50); // floor(101 / 2)
    expect(umChats()).toHaveLength(1);
    expect(combat.flags.reactionUsed).toBeUndefined();
    expect(combat.flags.deathReactionHandled).toBeUndefined();
  });

  it("a fixed amount is added to the current HP and never exceeds the maximum", async () => {
    const a = mythNpc({ creature: "Areelu Vorlesh", maxHp: 300 });
    makeCombat([hero(), a]);
    await applyDefeatIfReducedToZero(a);
    expect(hpOf(a)).toBe(200);
    const capped = mythNpc({ id: "cap", creature: "Areelu Vorlesh", maxHp: 150 });
    makeCombat([hero(), capped]);
    await applyDefeatIfReducedToZero(capped);
    expect(hpOf(capped)).toBe(150);
  });

  it("finds Yig's '(Mythic) Undying Myth' item and heals the fixed 250", async () => {
    const yig = mythNpc({ id: "yig", creature: "Yig", maxHp: 900 });
    expect(yig.actor.items[0].name).toBe("(Mythic) Undying Myth");
    expect(UNDYING_MYTH_NAME.test(yig.actor.items[0].name)).toBe(true);
    makeCombat([hero(), yig]);
    await applyDefeatIfReducedToZero(yig);
    expect(hpOf(yig)).toBe(250);
    expect(yig.toggles).toBe(0);
  });

  it("every real variant is offered with a mythic NPC", () => {
    for (const f of slice.entries) {
      const b = mythNpc({ creature: f.actors[0] });
      expect(undyingMythOffer(b.actor), f.actors[0]).not.toBeNull();
    }
  });

  it("keeps the creature's reaction free: a later defensive reaction is still available", async () => {
    const b = mythNpc();
    const combat = makeCombat([hero(), b]);
    await applyDefeatIfReducedToZero(b);
    const { getReactionUsed } = await import("../scripts/dungeon-combat.mjs");
    if (getReactionUsed) expect(getReactionUsed(combat, b.id, combat.round)).toBeFalsy();
    expect(combat.flags.reactionUsed?.[b.id]).toBeUndefined();
  });

  it("a later second drop finds 0 points: the creature dies normally, and Ferocity still runs then", async () => {
    const plain = mythNpc({ id: "p" });
    makeCombat([hero(), plain]);
    await applyDefeatIfReducedToZero(plain);
    plain.actor.system.attributes.hp.value = 0;
    await applyDefeatIfReducedToZero(plain);
    expect(plain.toggles).toBe(1);

    const f = mythNpc({ id: "f", items: [undyingItem("Verex-That-Was"), ferocityItem()] });
    const combat = makeCombat([hero(), f]);
    await applyDefeatIfReducedToZero(f);
    expect(f.actor.increased).toEqual([]);
    f.actor.system.attributes.hp.value = 0;
    await applyDefeatIfReducedToZero(f);
    expect(f.actor.increased).toEqual(["wounded"]);
    expect(f.toggles).toBe(0);
    expect(hpOf(f)).toBe(1);
    expect(combat.flags.reactionUsed).toEqual({ f: 1 });
  });

  it("Undying Myth beats Ferocity on one drop: Ferocity is not run and the reaction stays unused", async () => {
    const f = mythNpc({ items: [ferocityItem(), undyingItem("Verex-That-Was")] });
    const combat = makeCombat([hero(), f]);
    await applyDefeatIfReducedToZero(f);
    expect(f.actor.increased).toEqual([]);
    expect(hpOf(f)).toBe(50);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("with Final Spite: at 0 points only the dying strike runs; with points Undying Myth cancels first", async () => {
    const claw = strikeAction();
    const dry = mythNpc({ id: "dry", items: [undyingItem("Verex-That-Was"), reactionItem("Final Spite")], strikes: [claw], x: 100, points: 0 });
    const combat = makeCombat([hero(), dry]);
    await applyDefeatIfReducedToZero(dry);
    expect(claw.rollCalls).toHaveLength(1);
    expect(dry.toggles).toBe(1);
    expect(combat.flags.reactionUsed).toEqual({ dry: 1 });

    const claw2 = strikeAction();
    const live = mythNpc({ id: "live", items: [undyingItem("Verex-That-Was"), reactionItem("Final Spite")], strikes: [claw2], x: 100 });
    makeCombat([hero(), live]);
    await applyDefeatIfReducedToZero(live);
    expect(claw2.rollCalls).toHaveLength(0);
    expect(live.toggles).toBe(0);
  });

  it("concurrent callers run it once", async () => {
    const b = mythNpc();
    makeCombat([hero(), b]);
    await Promise.all([applyDefeatIfReducedToZero(b), applyDefeatIfReducedToZero(b)]);
    expect(umChats()).toHaveLength(1);
    expect(b.actor.updates.filter((u) => "system.attributes.hp.value" in u)).toHaveLength(1);
    expect(b.toggles).toBe(0);
    expect(hpOf(b)).toBe(50);
  });

  it("system-applied damage: undoes the system's defeat and runs it", async () => {
    const b = mythNpc();
    b.isDefeated = true;
    b.actorId = b.actor.id;
    const combat = makeCombat([hero(), b]);
    await autoDefeatZeroHpNpcs(b.actor, { system: { attributes: { hp: { value: 0 } } } });
    expect(b.isDefeated).toBe(false);
    expect(hpOf(b)).toBe(50);
    expect(pointsOf(b)).toBe(0);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("is unaffected for an unmanaged NPC, a non-mythic NPC and a changed description", async () => {
    const unmanaged = mythNpc({ id: "u", agent: false });
    makeCombat([hero(), unmanaged]);
    await applyDefeatIfReducedToZero(unmanaged);
    expect(unmanaged.toggles).toBe(1);
    expect(hpOf(unmanaged)).toBe(0);

    const plain = mythNpc({ id: "n", mythic: false, points: 0 });
    makeCombat([hero(), plain]);
    await applyDefeatIfReducedToZero(plain);
    expect(plain.toggles).toBe(1);

    const edited = mythNpc({ id: "e", items: [undyingItem("Verex-That-Was", (t) => t.replace("remains", "stays"))] });
    makeCombat([hero(), edited]);
    await applyDefeatIfReducedToZero(edited);
    expect(edited.toggles).toBe(1);
    expect(pointsOf(edited)).toBe(3);
  });

  it("a player character is untouched", async () => {
    const pcWith = mythNpc({ id: "pcw" });
    pcWith.actor.type = "character";
    pcWith.actor.increaseCondition = async (s) => pcWith.actor.increased.push(s);
    makeCombat([pcWith]);
    await applyDefeatIfReducedToZero(pcWith);
    expect(pcWith.actor.increased).toEqual(["dying"]);
    expect(pointsOf(pcWith)).toBe(3);
    expect(umChats()).toHaveLength(0);
  });

  it("an unresolvable heal (no max HP) falls through and the creature dies normally", async () => {
    const b = mythNpc({ maxHp: null });
    makeCombat([hero(), b]);
    await applyDefeatIfReducedToZero(b);
    expect(b.toggles).toBe(1);
    expect(pointsOf(b)).toBe(3);
    expect(umChats()).toHaveLength(0);
  });

  it("never throws: a failing write leaves the creature to die normally", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const b = mythNpc();
    b.actor.update = async () => { throw new Error("boom"); };
    makeCombat([hero(), b]);
    await expect(applyDefeatIfReducedToZero(b)).resolves.not.toThrow();
    expect(b.toggles).toBe(1);
    err.mockRestore();
  });
});
