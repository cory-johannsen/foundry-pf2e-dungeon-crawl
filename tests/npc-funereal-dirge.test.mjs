import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { parseSaveAbility, npcAbilityExcludesTarget } from "../scripts/npc-ability-parse.mjs";
import { validateSaveOverridesTable, setSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";
import { ENDED_BY_CORE } from "../scripts/dungeon-combat.mjs";

// #2449: Funereal Dirge (Cairn Wight) ships as a reviewed row whose critical failure grants the pack effect item.
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8")).entries;
const PACK_EFFECT = JSON.parse(readFileSync(new URL("./fixtures/effect-funereal-dirge-8.7.2.json", import.meta.url), "utf8"));
const UUID = "Compendium.pf2e.bestiary-effects.Item.8ecPVgMeWDxc4jI4";
const { entries } = validateSaveOverridesTable(JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8")));
const item = () => { const e = SLICE.find((x) => x.name === "Funereal Dirge" && x.actor === "Cairn Wight"); return { ...structuredClone(e.item), name: e.name }; };
beforeEach(() => setSaveOverridesTable(entries));
afterEach(() => setSaveOverridesTable([]));

describe("Funereal Dirge row", () => {
  const d = () => parseSaveAbility(item(), { siblings: [] });
  it("parses as an auto override: Will DC 21, 50-ft emanation, 1d4 recharge, living only", () => {
    expect(d()).toMatchObject({ mode: "auto", family: "override", save: "will", dc: 21, rechargeFormula: "1d4", shape: { areaType: "emanation", distanceFeet: 50 } });
    expect(d().targetFilter.livingOnly).toBe(true);
  });
  it("degrees: crit success none, success Frightened 1, failure Frightened 2, crit failure Frightened 2 plus the effect item (only there)", () => {
    const g = d().degrees;
    expect(g.criticalSuccess.none).toBe(true);
    expect(g.success.conditions.map((c) => [c.slug, c.value])).toEqual([["frightened", 1]]);
    expect(g.failure.conditions.map((c) => [c.slug, c.value])).toEqual([["frightened", 2]]);
    expect(g.criticalFailure.conditions.map((c) => [c.slug, c.value])).toEqual([["frightened", 2]]);
    expect(g.criticalFailure.effectItem).toBe(UUID);
    for (const k of ["criticalSuccess", "success", "failure"]) expect(g[k].effectItem).toBeUndefined();
  });
  it("an undead and a construct are excluded; a living creature is not", () => {
    const f = d();
    const t = (traits) => ({ traits: new Set(traits) });
    expect(npcAbilityExcludesTarget(f, t(["undead"]))).toBe(true);
    expect(npcAbilityExcludesTarget(f, t(["construct"]))).toBe(true);
    expect(npcAbilityExcludesTarget(f, t(["humanoid"]))).toBe(false);
  });
});

describe("applyNpcAbilityDegree grants the effect item (through the real degree path)", () => {
  const spy = () => vi.spyOn(console, "warn").mockImplementation(() => {});
  function board() {
    const created = [];
    const actor = { itemTypes: { effect: [] }, conditions: [], createEmbeddedDocuments: vi.fn(async (_t, docs) => { created.push(...docs); return docs.map((x, i) => ({ id: `e${i}`, ...x })); }) };
    globalThis.fromUuid = vi.fn(async (u) => (u === UUID ? { toObject: () => structuredClone(PACK_EFFECT) } : null));
    globalThis.game = { ...(globalThis.game ?? {}), time: { worldTime: 1000 }, user: { isGM: true } };
    const flags = {};
    const combat = { round: 1, turn: 0, combatants: [], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
    return { created, actor, combat, flags, target: { id: "t1", name: "Victim", actor }, combatant: { id: "w", name: "Wight", actor: {} } };
  }
  it("a critical-failure degree with an effect item creates it once, as the pack has it, and the card says so", async () => {
    spy();
    const b = board();
    const text = await ENDED_BY_CORE.applyDegree(b.combat, b.combatant, { name: "Funereal Dirge" }, b.target, { none: false, conditions: [], penalties: [], immuneSeconds: null, effectItem: UUID });
    expect(b.created).toHaveLength(1);
    expect(b.created[0].system.rules).toEqual(PACK_EFFECT.system.rules);
    expect(text).toMatch(/Effect: Funereal Dirge/);
  });
  it("a degree without an effect item grants nothing", async () => {
    const b = board();
    await ENDED_BY_CORE.applyDegree(b.combat, b.combatant, { name: "Funereal Dirge" }, b.target, { none: false, conditions: [], penalties: [], immuneSeconds: null });
    expect(b.created).toHaveLength(0);
  });
});
