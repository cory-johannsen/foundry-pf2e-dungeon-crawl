import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { computeReadyNpcAbilities } from "../scripts/dungeon-combat.mjs";
import { buildNpcAbilityVocabulary } from "../scripts/agent-candidates.mjs";
import { validateSaveOverridesTable, setSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";

// #2885: the real table and parser through the real readiness builder and the vocabulary: Stare is offered at any distance, in line of
// sight only, never to an evil or Blinded (cannot see) target. Live shapes: target `traits` a Set, `conditions` an array of items.
const RAW = JSON.parse(readFileSync(new URL("./fixtures/derghodaemons-stare-item.json", import.meta.url), "utf8"));
const { entries } = validateSaveOverridesTable(JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8")));
beforeEach(() => {
  setSaveOverridesTable(entries);
  globalThis.game = { time: { worldTime: 1000 }, i18n: { format: (k) => k }, user: { isGM: true } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { setSaveOverridesTable([]); vi.restoreAllMocks(); });

const item = () => ({ id: "st1", name: RAW.name, type: "action", slug: null, system: structuredClone(RAW.system), update: vi.fn() });
const npcActor = () => { const it = item(); const a = { type: "npc", level: 12, items: [it], itemTypes: { action: [it], weapon: [], feat: [], effect: [] }, traits: new Set(["daemon", "fiend"]), conditions: [], isImmuneTo: () => false, getCondition: () => null }; it.actor = a; return a; };
const combat = { round: 1, turn: 0, getFlag: () => undefined, combatants: [] };
const me = () => ({ id: "d1", name: "Derghodaemon", isDefeated: false, token: { disposition: -1 }, actor: npcActor(), getFlag: () => undefined });
const target = (id, { traits = [], blinded = false } = {}) => ({ id, name: id, actor: { traits: new Set(traits), conditions: blinded ? [{ slug: "blinded" }] : [], isImmuneTo: () => false, getCondition: (s) => (blinded && s === "blinded" ? {} : null) } });

describe("Stare is offered by line of sight at any distance", () => {
  it("is a single-target ability with no range cap; evil and Blinded targets are reported out", () => {
    const ts = [target("ok"), target("evil", { traits: ["evil"] }), target("blind", { blinded: true })];
    const { readySingleTargetAbilities: r } = computeReadyNpcAbilities(combat, me(), ts);
    expect(r).toHaveLength(1);
    expect(r[0].rangeFeet).toBe(Infinity);
    expect([...r[0].immuneIds].sort()).toEqual(["blind", "evil"]);
  });
  it("the vocabulary offers it at 400 squares in sight, not without line of sight, and never for an immune target", () => {
    const { readySingleTargetAbilities } = computeReadyNpcAbilities(combat, me(), [target("evil", { traits: ["evil"] })]);
    const opp = (id, distanceSquares, hasLineOfSight) => ({ id, name: id, distanceSquares, hasLineOfSight });
    const v = buildNpcAbilityVocabulary({ readySingleTargetAbilities, opponents: [opp("far", 400, true), opp("walled", 3, false), opp("evil", 5, true)], actionsRemaining: 3 });
    expect(v.map((e) => e.targetId)).toEqual(["far"]);
  });
});
