import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { getPendingAgentTurn, executeNpcSelfCandidate, seedRestrictedExtraActions, getAgentTurnState } from "../scripts/dungeon-combat.mjs";
import { cleanupAgentSelfEffectsPass } from "../scripts/combat-leaves-3.mjs";
import { setGrabSaveTable, validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { registerUntilHealedHooks, UNTIL_HEALED_FLAG } from "../scripts/until-healed.mjs";
import { initAgentTurnState, extraActionPermits, liveExtraActions, buildCandidateList } from "../scripts/agent-candidates.mjs";
import { ability, opponent, setup, installStrikeGlobals, withConditions } from "./helpers/npc-strike-fixture.mjs";

// #2739: the whole path through the REAL seams. A live-shaped Chupacabra holding a Grabbed PC: the real candidate builder (getPendingAgentTurn)
// offers Suck Blood only against it and not while its own Quickened lasts; the real executor (executeNpcSelfCandidate) drains it (Drained 1
// until healed) and gives the recurring restricted Quickened; the real seeding grants one Strike-or-Stride extra action on three successive
// turns; the registered until-healed hook pair ends only the Drained; the combat-end sweep leaves the 1-minute effect (world time).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const FIXTURE = load("tests/fixtures/npc-chupacabra-8.7.2.json");
const TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";
const SUCK = "1213d56b4d56cd", CHUPAR = "068bdbfa36fbbb";
let hooks;
beforeEach(() => {
  installStrikeGlobals();
  setGrabSaveTable(TABLE);
  hooks = {};
  registerUntilHealedHooks({ on: (name, fn) => { hooks[name] = fn; } }, { isActiveGm: () => true });
});

const text = (hash) => FIXTURE.items.find((i) => i.hash === hash).system.description.value;
const nameOf = (hash) => FIXTURE.items.find((i) => i.hash === hash).name;

/** A PC in the live shape: hp, a Set of traits, embedded effects kept in `items` and `itemTypes.effect`, a Grabbed condition. */
function pcAt(id, gx, gy, { grabbed = true, hp = 40 } = {}) {
  const c = opponent(id, gx, gy, { hp });
  withConditions(c, grabbed ? ["grabbed"] : []);
  const effects = [];
  c.actor.itemTypes.effect = effects;
  c.actor.items = effects;
  c.actor.uuid = `Actor.${id}`;
  c.actor.system.attributes.hp.max = 60;
  c.actor.system.attributes.hp.temp = 0;
  c.actor.system.traits.value = ["human", "humanoid"];
  c.actor.traits = new Set(["human", "humanoid"]);
  c.actor.createEmbeddedDocuments = vi.fn(async (_t, srcs) => srcs.map((s) => { const e = { id: `fx${id}${effects.length}`, ...structuredClone(s) }; effects.push(e); return e; }));
  c.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const i of ids) { const k = effects.findIndex((e) => e.id === i); if (k >= 0) effects.splice(k, 1); } });
  return c;
}

function chupacabra({ hash = SUCK, pcs, grabbed = pcs.map((p) => p.id), round = 2, preEffects = [] }) {
  const item = ability({ name: nameOf(hash), description: text(hash) });
  const w = setup({ item, strikes: [], opponents: pcs, picks: [], npcGx: 1, npcGy: 1 });
  const effects = [...preEffects];
  w.npc.actor.itemTypes.effect = effects;
  w.npc.actor.items = [item, ...effects];
  w.npc.actor.update = vi.fn(async () => {});
  w.npc.actor.createEmbeddedDocuments = vi.fn(async (_t, srcs) => srcs.map((s) => { const e = { id: `n${effects.length}`, ...structuredClone(s) }; effects.push(e); return e; }));
  w.npc.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { for (const i of ids) { const k = effects.findIndex((e) => e.id === i); if (k >= 0) effects.splice(k, 1); } });
  w.combat.round = round;
  const get = w.combat.getFlag;
  w.combat.getFlag = (m, k) => (k === "grabs" ? { npc: { targets: grabbed.map((id) => ({ targetId: id, round: 1 })) } } : get(m, k));
  w.item = item;
  w.effects = effects;
  return w;
}
const offered = async (w) => (await getPendingAgentTurn(w.combat)).npcSelfVocabulary.filter((e) => e.family === "grabSave").map((e) => e.targetId);
const suck = (w, targetId = "pc") => executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: w.item.id, targetId });
const quickened = (w) => w.effects.filter((e) => e.flags?.[MODULE]?.quickenedBy);
const drainedFx = (c) => c.actor.itemTypes.effect.filter((e) => e.flags?.[MODULE]?.[UNTIL_HEALED_FLAG]);

async function setHp(actor, patch, extra = {}) {
  const h = actor.system.attributes.hp;
  const changes = { system: { attributes: { hp: patch } } };
  const options = { ...extra };
  hooks.preUpdateActor(actor, changes, options);
  const before = h.value;
  Object.assign(h, patch);
  if (patch.value !== undefined && options.damageTaken === undefined) options.damageTaken = before - patch.value;
  await hooks.updateActor(actor, changes, options);
}

describe.each([[SUCK, "Suck Blood"], [CHUPAR, "Chupar"]])("%s %s through the real seams", (hash, name) => {
  it("offered only against the held, Grabbed PC; Drained 1 until healed; a recurring Quickened with the Strike/Stride restriction; not offered again", async () => {
    const pc = pcAt("pc", 2, 1);
    const other = pcAt("other", 1, 2, { grabbed: true }); // adjacent and Grabbed but held by someone else
    const w = chupacabra({ hash, pcs: [pc, other], grabbed: ["pc"] });
    expect(await offered(w)).toEqual(["pc"]);
    const entry = (await getPendingAgentTurn(w.combat)).npcSelfVocabulary.find((e) => e.name === name);
    expect(entry.summary).toMatch(/Drained 1 until it is healed.*Quickened for 1 minute.*Strike or Stride only/);

    const r = await suck(w);
    expect(r).toMatchObject({ performed: true });
    expect(w.item.toMessage).toHaveBeenCalledTimes(1);
    expect(drainedFx(pc)).toHaveLength(1);
    expect(drainedFx(pc)[0].flags[MODULE][UNTIL_HEALED_FLAG]).toMatchObject({ conditionSlug: "drained", value: 1 });
    expect(drainedFx(other)).toHaveLength(0);
    expect(quickened(w)).toHaveLength(1);
    const q = quickened(w)[0];
    expect(q.flags[MODULE].restrictedQuickened).toEqual({ restrictTo: ["strike", "stride"], recurring: true });
    expect(q.system.duration).toEqual({ value: 1, unit: "minutes", expiry: "turn-start", sustained: false });

    expect(await offered(w)).toEqual([]); // not again while quickened in this way
    const again = await suck(w);
    expect(again.performed === false || quickened(w).length === 1).toBe(true);
    expect(quickened(w)).toHaveLength(1);
  });
  it("a Restrained-only creature is not offered", async () => {
    const pc = pcAt("pc", 2, 1, { grabbed: false });
    withConditions(pc, ["restrained"]);
    const w = chupacabra({ hash, pcs: [pc] });
    expect(await offered(w)).toEqual([]);
  });
});

describe("the extra action over the minute (real seeding and the real permit check)", () => {
  it("seeds one Strike-or-Stride extra action on each of three successive turns, never anything else", async () => {
    const pc = pcAt("pc", 2, 1);
    const w = chupacabra({ pcs: [pc] });
    await suck(w);
    for (const round of [3, 4, 5]) {
      const combat = { round, turn: 0, combatants: [w.npc] };
      const state = seedRestrictedExtraActions(combat, "npc", initAgentTurnState());
      expect(state.extraActions).toEqual([{ count: 1, restrictTo: ["strike", "stride"], expiresAt: { round, turn: 0 } }]);
      const [extra] = liveExtraActions(state.extraActions, { round, turn: 0 });
      expect(["strike", "stride"].every((type) => extraActionPermits(extra, { type, cost: 1 }))).toBe(true);
      expect(extraActionPermits(extra, { type: "npcSelf", cost: 1 })).toBe(false);
      expect(extraActionPermits(extra, { type: "cast", cost: 1 })).toBe(false);
    }
  });
  it("the real turn-state builder gives the Chupacabra the extra action on each later turn: with no actions left a Stride is still offered, a cost-1 npcSelf is not", async () => {
    const pc = pcAt("pc", 5, 1, { grabbed: false });
    const w = chupacabra({ pcs: [pc], grabbed: [], round: 2 });
    w.npc.actor.itemTypes.effect.push({ id: "q1", flags: { [MODULE]: { quickenedBy: "grab-save|suck-blood-1213d5", restrictedQuickened: { restrictTo: ["strike", "stride"], recurring: true } } } });
    for (const round of [3, 4]) {
      w.combat.round = round; // the stored turn state is for round 1/2: a fresh one is built and seeded
      const state = getAgentTurnState(w.combat, "npc");
      expect(state.extraActions).toEqual([{ count: 1, restrictTo: ["strike", "stride"], expiresAt: { round, turn: 0 } }]);
      const list = buildCandidateList({ opponents: [{ id: "pc", name: "pc", distanceSquares: 6 }], readyActions: [], turnState: { ...state, actionsRemaining: 0 } });
      expect(list.map((c) => c.type).sort()).toEqual(["endTurn", "stride"]);
    }
  });
});

describe("Quickened from another source (#2960, #3972: one shared extra action; nothing but its own effect blocks it)", () => {
  it("another restricted Quickened effect: Drained applies AND the second Quickened effect is created", async () => {
    const pc = pcAt("pc", 2, 1);
    const w = chupacabra({ pcs: [pc], preEffects: [{ id: "bc", flags: { [MODULE]: { restrictedQuickened: { restrictTo: ["step", "stride"], round: 2 } } } }] });
    expect(await offered(w)).toEqual(["pc"]);
    await suck(w);
    expect(drainedFx(pc)).toHaveLength(1);
    expect(quickened(w)).toHaveLength(1);
    expect(w.effects.filter((e) => e.flags?.[MODULE]?.restrictedQuickened)).toHaveLength(2);
  });
  it("a plain Quickened condition no longer blocks it either (#3972): Drained applies and the Quickened effect is created", async () => {
    const pc = pcAt("pc", 2, 1);
    const w = chupacabra({ pcs: [pc] });
    withConditions(w.npc, []);
    w.npc.actor.conditions = [{ slug: "quickened" }];
    await suck(w);
    expect(drainedFx(pc)).toHaveLength(1);
    expect(quickened(w)).toHaveLength(1);
  });
});

describe("independent lifetimes", () => {
  it("healing the PC by 1 HP ends the Drained and leaves the chupacabra's Quickened", async () => {
    const pc = pcAt("pc", 2, 1);
    const w = chupacabra({ pcs: [pc] });
    await suck(w);
    expect(drainedFx(pc)).toHaveLength(1);
    await setHp(pc.actor, { value: pc.actor.system.attributes.hp.value + 1 }, { damageTaken: -1 });
    expect(drainedFx(pc)).toHaveLength(0);
    expect(quickened(w)).toHaveLength(1);
  });
  it("the combat-end sweep leaves the 1-minute effect (world time, not combat-scoped)", async () => {
    const pc = pcAt("pc", 2, 1);
    const w = chupacabra({ pcs: [pc] });
    await suck(w);
    await cleanupAgentSelfEffectsPass(w.combat);
    expect(quickened(w)).toHaveLength(1);
  });
});
