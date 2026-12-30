// tests/stitch-skin.test.mjs
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { getPendingAgentTurn, executeNpcSelfCandidate, endProseTogglesAtCombatEnd } from "../scripts/dungeon-combat.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { getAbilityMemory, setAbilityMemory } from "../scripts/ability-memory.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #1672: Stitch Skin (Skitterstitch, Skinstitch) -- a 1-action self-heal of 8 HP
// offered only after a successful Flay since its last use. Real compiled text
// (the coverage slice, identical to the PF2e 8.7.2 packs).
const { entries: SLICE } = JSON.parse(readFileSync(new URL("./fixtures/npc-self-ability-slice.json", import.meta.url), "utf8"));

// Pinned description hashes of the two real 8.7.2 items.
const HASHES = { Skitterstitch: "15fb02902ebbb3", Skinstitch: "0fa832082977b1" };

function stitchSkin(actor) {
  const entry = SLICE.find((e) => e.actor === actor && e.name === "Stitch Skin");
  const item = structuredClone(entry.item);
  return { ...item, id: "ab1", slug: null, uuid: "Actor.npc.Item.ab1", update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = Number(this.formula); return this; }
    async toMessage() {}
  };
  globalThis.fromUuid = vi.fn(async () => null);
});

function setup(actorName, { hp = 10, maxHp = 20, memory = true } = {}) {
  const item = stitchSkin(actorName);
  const npc = makeCombatant({ id: "npc", gx: 1, gy: 1, disposition: -1, action: [item] });
  npc.actor.items = [item];
  npc.actor.system.attributes.hp = { value: hp, max: maxHp };
  npc.actor.applyDamage = vi.fn(async ({ damage }) => {
    const h = npc.actor.system.attributes.hp;
    h.value = Math.max(0, Math.min(h.max, h.value - damage));
  });
  const foe = makeCombatant({ id: "foe", gx: 5, gy: 1, disposition: 1, type: "character" });
  const combat = makeCombat(npc, [foe], { picks: [], actionsRemaining: 3, width: 12 });
  combat.turns = [npc, foe];
  combat.unsetFlag = vi.fn(async (_m, key) => { await combat.setFlag(_m, key, undefined); });
  return { npc, combat, memory, item };
}

const offered = async (combat) => (await getPendingAgentTurn(combat)).npcSelfVocabulary;
const CAND = { type: "npcSelf", family: "selfHeal", itemId: "ab1" };

describe.each(["Skitterstitch", "Skinstitch"])("Stitch Skin: %s (#1672)", (name) => {
  it("is pinned by its real description hash", () => {
    expect(descriptionHash(stitchSkin(name).system.description.value)).toBe(HASHES[name]);
  });
  it("parses as an 8 HP selfHeal gated on a successful Flay", () => {
    expect(parseSelfAbility(stitchSkin(name))).toMatchObject({
      family: "selfHeal", cost: 1, params: { formula: "8" },
      requirements: [{ type: "abilityUsedSince", memory: "flay", state: "succeeded" }],
    });
  });
  it("is not offered before any Flay", async () => {
    const { combat } = setup(name);
    expect(await offered(combat)).toEqual([]);
  });
  it("is offered after a successful Flay when HP is missing, and not at full HP", async () => {
    const { combat } = setup(name);
    await setAbilityMemory(combat, "npc", "flay", "succeeded");
    expect(await offered(combat)).toEqual([expect.objectContaining({ family: "selfHeal", slug: "stitch-skin", cost: 1 })]);
    const full = setup(name, { hp: 20 });
    await setAbilityMemory(full.combat, "npc", "flay", "succeeded");
    expect(await offered(full.combat)).toEqual([]);
  });
  it("heals 8 (capped at max HP), clears the memory, and is then not offered again", async () => {
    const { npc, combat } = setup(name, { hp: 10, maxHp: 14 });
    await setAbilityMemory(combat, "npc", "flay", "succeeded");
    const result = await executeNpcSelfCandidate(combat, npc, CAND);
    expect(result).toMatchObject({ performed: true, healed: 4 });
    expect(npc.actor.applyDamage).toHaveBeenCalledWith(expect.objectContaining({ damage: -8, token: npc.token }));
    expect(getAbilityMemory(combat, "npc", "flay")).toBeNull();
    npc.actor.system.attributes.hp.value = 5;
    expect(await offered(combat)).toEqual([]);
  });
  it("a stale candidate with no Flay memory is not performed", async () => {
    const { npc, combat } = setup(name);
    expect(await executeNpcSelfCandidate(combat, npc, CAND)).toEqual({ performed: false });
    expect(npc.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("combat end clears the store", async () => {
    const { combat } = setup(name);
    await setAbilityMemory(combat, "npc", "flay", "succeeded");
    game.combats = { ...game.combats, has: () => true }; // #4271: this combat is still listed (the flag memories are cleared only on a live combat; a deleted one is gone with them)
    await endProseTogglesAtCombatEnd(combat);
    expect(getAbilityMemory(combat, "npc", "flay")).toBeNull();
    expect(combat.getFlag(MODULE_ID, "abilityMemory")).toBeFalsy();
  });
});
