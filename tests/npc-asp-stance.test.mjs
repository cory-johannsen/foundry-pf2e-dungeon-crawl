// #2272 Task 1: Irabel of Eiseth's Asp Stance on the reviewed gated self table, with `stance: true` (entering ends any other stance),
// through the REAL entry points the game uses: getPendingAgentTurn (the offer) -> applyAgentDecision (the execution), on Irabel's real
// pf2e 8.7.2 items and the real `Effect: Asp Stance (Irabel)`. Nothing here calls the executor or the candidate builder directly.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { validateGatedTable, gatedEntryFor, setGatedTable } from "../scripts/npc-gated-self.mjs";
import { applyGatedSelf } from "../scripts/npc-gated-self-apply.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { irabelSetup, pending, turnState, ASP_EFFECT, ASP_EFFECT_UUID, MONK_ASP_STANCE, MODULE_ID, strikeDamageDomains, alteredDamageType } from "./helpers/irabel-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const RAW = load("data/npc-gated-self-abilities.json");
const KEY = "gated-self|asp-stance-irabel";
const PIN = "0077955b258c58";

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => ({ ok: true, json: async () => (String(url).includes("npc-gated-self-abilities") ? RAW : { version: 1, entries: [] }) }));
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setGatedTable(null));
afterEach(() => { setGatedTable(null); vi.restoreAllMocks(); });

const PICK = { type: "npcSelf", slug: "asp-stance", targetId: null, rationale: "enter the stance" };
const gated = (p) => p.npcSelfVocabulary.filter((e) => e.family === "gatedSelf");
const created = (s) => s.actor.createEmbeddedDocuments.mock.calls.flatMap(([, sources]) => sources);
const OTHER_STANCE = () => ({ id: "other", name: "Effect: Mountain Stance", slug: "stance-mountain-stance", system: { traits: { value: ["stance"] } }, flags: {}, delete: vi.fn(async () => {}) });

describe("the pins: the real items hash to the table's pin", () => {
  it("Irabel's Asp Stance hashes to the pin; the Monk feat of the same name does not and is never matched", () => {
    const s = irabelSetup();
    expect(descriptionHash(s.items.stance.system.description.value)).toBe(PIN);
    expect(descriptionHash(MONK_ASP_STANCE.system.description.value)).not.toBe(PIN);
    const table = validateGatedTable(RAW).entries;
    expect(gatedEntryFor(s.items.stance, table)?.key).toBe(KEY);
    expect(gatedEntryFor(MONK_ASP_STANCE, table)).toBeNull();
  });
  it("the shipped entry carries the effect's own uuid, no gate, cost 1, stance true, and validates", () => {
    const { entries, problems } = validateGatedTable(RAW);
    expect(problems).toEqual([]);
    expect(entries.find((e) => e.key === KEY)).toMatchObject({ name: "Asp Stance", abilitySlug: "asp-stance", cost: 1, gate: { kind: "none" }, effectUuid: ASP_EFFECT_UUID, stance: true, heldBy: ["Irabel of Eiseth"] });
  });
  it("`stance` is accepted only as true", () => {
    const base = validateGatedTable(RAW).entries.find((e) => e.key === KEY);
    const ok = validateGatedTable({ version: 1, entries: [{ ...base, stance: true }] });
    expect(ok.problems).toEqual([]);
    for (const bad of [false, "yes", 1, null]) {
      const r = validateGatedTable({ version: 1, entries: [{ ...base, stance: bad }] });
      expect(r.entries, String(bad)).toEqual([]);
      expect(r.problems.join()).toMatch(/stance/);
    }
  });
});

describe("the pack effect really alters Irabel's Fist damage (the real strike domains)", () => {
  it("`fist-damage` is one of the Strike's damage domains (pf2e getAttackDamageDomains: `${slug}-damage`), in both shapes of the item", () => {
    const s = irabelSetup();
    const rule = ASP_EFFECT.system.rules.find((r) => r.key === "DamageAlteration");
    expect(rule).toMatchObject({ mode: "override", property: "damage-type", value: "piercing" });
    expect(strikeDamageDomains(s.items.fist)).toContain(rule.selectors[0]);
    expect(strikeDamageDomains(irabelSetup({ live: true }).items.fist)).toContain(rule.selectors[0]);
    expect(strikeDamageDomains(s.items.fist)).toContain(`${s.items.fist.id}-damage`); // the id-based domain exists too
  });
  it("the damage is bludgeoning without the effect and piercing with it", () => {
    const s = irabelSetup();
    expect(alteredDamageType(s.items.fist, [])).toBe("bludgeoning");
    expect(alteredDamageType(s.items.fist, [{ system: structuredClone(ASP_EFFECT.system) }])).toBe("piercing");
  });
});

describe("the real turn builder offers Asp Stance", () => {
  it("offers one 1-action gated self entry to Irabel, with no stance on her", async () => {
    const s = irabelSetup();
    const p = await pending(api, s);
    expect(gated(p)).toEqual([expect.objectContaining({ name: "Asp Stance", slug: "asp-stance", family: "gatedSelf", cost: 1, itemId: s.items.stance.id })]);
  });
  it("is still offered while another stance is live (entering replaces it)", async () => {
    const s = irabelSetup({ effects: [OTHER_STANCE()] });
    expect(gated(await pending(api, s))).toHaveLength(1);
  });
  it("is not offered while the Asp Stance effect is live, in either marker shape (module flag, or the compendium source)", async () => {
    const flagged = irabelSetup({ effects: [{ id: "a", name: ASP_EFFECT.name, slug: "x", system: { traits: { value: ["stance"] } }, flags: { [MODULE_ID]: { gatedSelfEffect: "asp-stance" } } }] });
    expect(gated(await pending(api, flagged))).toEqual([]);
    const sourced = irabelSetup({ effects: [{ id: "a", name: "Other name", slug: "x", system: { traits: { value: ["stance"] } }, flags: {}, _stats: { compendiumSource: ASP_EFFECT_UUID } }] });
    expect(gated(await pending(api, sourced))).toEqual([]);
  });
  it("is not offered with no action left, and a changed description disables it", async () => {
    expect(gated(await pending(api, irabelSetup({ actions: 0 })))).toEqual([]);
    const s = irabelSetup();
    s.items.stance.system.description.value += "<p>Also heals.</p>";
    expect(gated(await pending(api, s))).toEqual([]);
  });
  it("is never offered for the Monk feat's text under the same name", async () => {
    const s = irabelSetup();
    s.items.stance.system.description.value = MONK_ASP_STANCE.system.description.value;
    expect(gated(await pending(api, s))).toEqual([]);
  });
});

describe("the real decision path executes Asp Stance", () => {
  const decide = (s) => api.applyAgentDecision(s.combat, "irabel", `npcSelf:${s.items.stance.id}`, "r");

  it("creates the compendium effect with the gated flag (not agentSelfEffect), spends 1 action and posts the card", async () => {
    const s = irabelSetup({ picks: [PICK] });
    await pending(api, s);
    await decide(s);
    const [effect] = created(s);
    expect(effect).toMatchObject({ name: ASP_EFFECT.name, system: { rules: ASP_EFFECT.system.rules, duration: ASP_EFFECT.system.duration } });
    expect(effect.flags[MODULE_ID].gatedSelfEffect).toBe("asp-stance");
    expect(effect.flags[MODULE_ID]).not.toHaveProperty("agentSelfEffect");
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect(s.items.stance.toMessage).toHaveBeenCalledTimes(1);
  });
  it("#3445: on a troop the other stance ends on every segment (live shape: otherSegments) and the new effect lands on each", async () => {
    const s = irabelSetup({ picks: [PICK], effects: [OTHER_STANCE()] });
    s.actor.system.traits.value = [...(s.actor.system.traits.value ?? []), "troop"];
    s.actor.type = "npc";
    const seg = { id: "seg2", uuid: "Scene.s.Token.seg2.Actor.seg2", type: "npc", system: { traits: { value: ["troop"] } }, itemTypes: { effect: [OTHER_STANCE()] } };
    seg.createEmbeddedDocuments = vi.fn(async (_t, src) => src.map((x, i) => { const d = { ...x, id: `seg-new${i}` }; seg.itemTypes.effect.push(d); return d; }));
    seg.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { seg.itemTypes.effect = seg.itemTypes.effect.filter((e) => !ids.includes(e.id)); });
    s.actor.otherSegments = [seg];
    await pending(api, s);
    await decide(s);
    expect(seg.itemTypes.effect.map((e) => e.id)).toEqual(["seg-new0"]);
  });
  it("entering ends exactly the other stance's effect, before the new one exists", async () => {
    const other = OTHER_STANCE();
    const s = irabelSetup({ picks: [PICK], effects: [other, { id: "buff", name: "Effect: Bless", slug: "bless", system: { traits: { value: [] } }, flags: {} }] });
    const order = [];
    s.actor.deleteEmbeddedDocuments.mockImplementation(async (_t, ids) => { order.push(`delete:${ids.join()}`); for (const id of ids) { const at = s.actor.itemTypes.effect.findIndex((e) => e.id === id); if (at >= 0) s.actor.itemTypes.effect.splice(at, 1); } });
    const make = s.actor.createEmbeddedDocuments.getMockImplementation();
    s.actor.createEmbeddedDocuments.mockImplementation(async (...a) => { order.push("create"); return make(...a); });
    await pending(api, s);
    await decide(s);
    expect(order).toEqual(["delete:other", "create"]);
    expect(s.actor.itemTypes.effect.map((e) => e.id)).toContain("buff");
  });
  it("with no other stance nothing else is deleted", async () => {
    const s = irabelSetup({ picks: [PICK] });
    await pending(api, s);
    await decide(s);
    expect(s.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("after entering, the Fist's real damage domains carry the alteration: the damage type is piercing; it is not offered again", async () => {
    const s = irabelSetup({ picks: [PICK] });
    expect(alteredDamageType(s.items.fist, s.actor.itemTypes.effect)).toBe("bludgeoning");
    await pending(api, s);
    await decide(s);
    expect(alteredDamageType(s.items.fist, s.actor.itemTypes.effect)).toBe("piercing");
    turnState(s.combat).maneuverPicks = [];
    expect(gated(await pending(api, s))).toEqual([]);
  });
  it("a compendium effect that does not resolve spends nothing and ends no stance", async () => {
    const other = OTHER_STANCE();
    const s = irabelSetup({ picks: [PICK], effects: [other] });
    globalThis.fromUuid = vi.fn(async () => null);
    await pending(api, s);
    await decide(s);
    expect(created(s)).toEqual([]);
    expect(s.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(s.combat).actionsRemaining).toBe(3);
  });
});

describe("applyGatedSelf: the stance step (pure)", () => {
  const entry = () => validateGatedTable(RAW).entries.find((e) => e.key === KEY);
  const deps = (over = {}) => ({
    readFacts: vi.fn(() => ({ items: [], coinsSp: 0 })), prepareEffect: vi.fn(async () => ({ source: true })), removeStale: vi.fn(async () => {}),
    createEffect: vi.fn(async () => true), endOtherStance: vi.fn(async () => true), ...over,
  });
  it("ends the other stance after the effect resolved and before it is created", async () => {
    const d = deps();
    const order = [];
    for (const k of ["prepareEffect", "endOtherStance", "createEffect"]) { const f = d[k]; d[k] = vi.fn(async (...a) => { order.push(k); return f(...a); }); }
    const r = await applyGatedSelf({ item: { name: "Asp Stance" }, entry: entry() }, d);
    expect(order).toEqual(["prepareEffect", "endOtherStance", "createEffect"]);
    expect(r.performed).toBe(true);
  });
  it("a stance entry with no way to end a stance does nothing (fail closed)", async () => {
    const d = deps({ endOtherStance: undefined });
    const r = await applyGatedSelf({ item: { name: "Asp Stance" }, entry: entry() }, d);
    expect(r).toEqual({ performed: false });
    expect(d.createEffect).not.toHaveBeenCalled();
  });
  it("an entry without `stance` never calls it", async () => {
    const d = deps();
    const { stance, ...plain } = entry();
    await applyGatedSelf({ item: { name: "Asp Stance" }, entry: plain }, d);
    expect(d.endOtherStance).not.toHaveBeenCalled();
  });
});
