import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { handlePersistentBleedForBloodletting, setOwnEventDeps } from "../scripts/dungeon-combat.mjs";
import { setTriggerTable, validateTriggerTable } from "../scripts/npc-trigger-abilities.mjs";
import { installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #2088 Task 3: the emitter. A persistent-bleed tick message reaches every Bloodletting holder within 5 feet of the
// bleeding creature, through the free trigger framework (execute is recorded here; the executor has its own tests).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const FIX = load("tests/fixtures/bloodletting-father-skinsaw.json");
const tableEntries = validateTriggerTable(load("data/npc-trigger-abilities.json")).entries;

function creature({ id, gx, gy, disposition = -1, items = [], defeated = false, agent = true }) {
  const c = makeCombatant({ id, gx, gy, disposition });
  c.actor.items = items;
  c.actor.system.attributes.hp = { value: 40, max: 100, temp: 0 };
  c.isDefeated = defeated;
  c.tokenId = id;
  c.actorId = id;
  if (!agent) c.getFlag = () => undefined;
  return c;
}
const bloodletting = () => ({ ...structuredClone(FIX.item), id: "bl", uuid: "Item.bl", type: "action" });
const tick = (victim, { types = [["bleed", 3]], evaluatePersistent = true } = {}) => ({
  speaker: { scene: "s", token: victim.tokenId, actor: victim.actorId },
  rolls: [{ options: evaluatePersistent ? { evaluatePersistent: true } : {}, total: types.reduce((s, [, n]) => s + n, 0), instances: types.map(([type, total]) => ({ type, total, persistent: true })) }],
});

let emitted;
let combat;
function board(...cs) {
  const [first, ...rest] = cs;
  combat = makeCombat(first, rest, { picks: {} });
  for (const c of cs) c.parent = c.combat = combat;
  game.combats.contents = [combat];
  combat.getFlag = (_m, key) => (key === "isModuleCombat" || key === "dungeonSlot" ? "slot-1" : undefined);
  return combat;
}
beforeEach(() => {
  installGlobals();
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.settings = { get: () => undefined };
  globalThis.foundry.utils.escapeHTML = (s) => s;
  setTriggerTable(tableEntries);
  emitted = [];
  setOwnEventDeps({ execute: async (_c, chosen) => { emitted.push({ reactor: chosen.reactor.id, id: chosen.def.id, ctx: chosen.ctx }); return {}; } });
});
afterEach(() => { setTriggerTable(null); setOwnEventDeps(null); });

describe("handlePersistentBleedForBloodletting (#2088)", () => {
  it("a bleed tick on a creature 5 feet from Father Skinsaw offers Bloodletting once", async () => {
    const skin = creature({ id: "skin", gx: 1, gy: 1, items: [bloodletting()] });
    const victim = creature({ id: "victim", gx: 2, gy: 1, disposition: 1 });
    board(skin, victim);
    await handlePersistentBleedForBloodletting(tick(victim));
    expect(emitted.map((e) => [e.reactor, e.id])).toEqual([["skin", "bloodletting"]]);
    expect(emitted[0].ctx).toMatchObject({ trigger: "nearbyPersistentBleed", damaged: 3 });
    expect(emitted[0].ctx.target).toBe(victim);
  });
  it("a creature 10 feet away, a non-bleed tick and a direct bleed hit do nothing", async () => {
    const skin = creature({ id: "skin", gx: 1, gy: 1, items: [bloodletting()] });
    const far = creature({ id: "far", gx: 3, gy: 1, disposition: 1 });
    const near = creature({ id: "near", gx: 2, gy: 1, disposition: 1 });
    board(skin, far, near);
    await handlePersistentBleedForBloodletting(tick(far));
    await handlePersistentBleedForBloodletting(tick(near, { types: [["fire", 3]] }));
    await handlePersistentBleedForBloodletting(tick(near, { evaluatePersistent: false }));
    expect(emitted).toEqual([]);
  });
  it("Father Skinsaw's own bleed tick does not trigger it (he is not adjacent to himself)", async () => {
    const skin = creature({ id: "skin", gx: 1, gy: 1, items: [bloodletting()] });
    const ally = creature({ id: "ally", gx: 2, gy: 1 });
    board(skin, ally);
    await handlePersistentBleedForBloodletting(tick(skin));
    expect(emitted).toEqual([]);
  });
  it("an ally bleeding next to him counts too (any creature)", async () => {
    const skin = creature({ id: "skin", gx: 1, gy: 1, items: [bloodletting()] });
    const ally = creature({ id: "ally", gx: 2, gy: 2, disposition: -1 });
    board(skin, ally);
    await handlePersistentBleedForBloodletting(tick(ally));
    expect(emitted.map((e) => e.reactor)).toEqual(["skin"]);
  });
  it("only the active GM acts, a defeated holder does nothing, a creature without the ability does nothing", async () => {
    const skin = creature({ id: "skin", gx: 1, gy: 1, items: [bloodletting()] });
    const dead = creature({ id: "dead", gx: 2, gy: 2, items: [bloodletting()], defeated: true });
    const plain = creature({ id: "plain", gx: 1, gy: 2 });
    const victim = creature({ id: "victim", gx: 2, gy: 1, disposition: 1 });
    board(skin, dead, plain, victim);
    globalThis.game.users = { activeGM: { isSelf: false } };
    await handlePersistentBleedForBloodletting(tick(victim));
    expect(emitted).toEqual([]);
    globalThis.game.users = { activeGM: { isSelf: true } };
    await handlePersistentBleedForBloodletting(tick(victim));
    expect(emitted.map((e) => e.reactor)).toEqual(["skin"]);
  });
  it("a message outside any module combat does nothing", async () => {
    const skin = creature({ id: "skin", gx: 1, gy: 1, items: [bloodletting()] });
    const victim = creature({ id: "victim", gx: 2, gy: 1, disposition: 1 });
    board(skin, victim);
    game.combats.contents = [];
    await handlePersistentBleedForBloodletting(tick(victim));
    expect(emitted).toEqual([]);
  });
});

describe("Bloodletting end to end through the real executor (#2088)", () => {
  it("40 temporary HP effect once per round: a second tick in the same round does nothing, the next round again", async () => {
    setOwnEventDeps(null);
    const created = [];
    const item = { ...bloodletting(), update: vi.fn(async function (changes) { item.system.frequency.value = changes["system.frequency.value"]; }), toMessage: vi.fn(async () => {}) };
    item.system.frequency = { max: 1, per: "round", value: 1 };
    const skin = creature({ id: "skin", gx: 1, gy: 1, items: [item] });
    skin.actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => { created.push(...sources); return []; });
    skin.actor.update = vi.fn(async (patch) => { skin.actor.system.attributes.hp.temp = patch["system.attributes.hp.temp"]; });
    const victim = creature({ id: "victim", gx: 2, gy: 1, disposition: 1 });
    board(skin, victim);
    globalThis.fromUuid = vi.fn(async () => ({ name: FIX.effect.name, slug: "effect-bloodletting", toObject: () => structuredClone({ name: FIX.effect.name, type: "effect", system: { duration: FIX.effect.duration, rules: FIX.effect.rules }, flags: {} }) }));
    globalThis.CONFIG = { PF2E: { effectTraits: {} } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await handlePersistentBleedForBloodletting(tick(victim));
    expect(created).toHaveLength(1);
    expect(created[0].system.rules).toEqual([{ key: "TempHP", value: 40 }]);
    expect(item.system.frequency.value).toBe(0);
    expect(skin.actor.system.attributes.hp.temp).toBe(40);
    await handlePersistentBleedForBloodletting(tick(victim));
    expect(created).toHaveLength(1);
    item.system.frequency.value = 1; // the system resets a once-per-round frequency on the next round
    await handlePersistentBleedForBloodletting(tick(victim));
    expect(created).toHaveLength(2);
  });
});
