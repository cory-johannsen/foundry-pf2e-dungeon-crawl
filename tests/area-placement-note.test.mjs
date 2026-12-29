import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { describePlacement, summarisePlacement, geometryLines } from "../scripts/area-geometry-note.mjs";
import { buildAreaSpellCandidates, buildBreathWeaponCandidates, buildNpcAbilityVocabulary, CHOOSER_WHY } from "../scripts/agent-candidates.mjs";
import { recordAgentAction, placementNoteLines } from "../scripts/combat-leaves-2.mjs";
import { stubGlobals } from "./helpers/troop-fixture.mjs";

// #4242: the area note explains the chosen centre. A chosen placement (computeAreaPlacements' shape with its optional `measure`) and its siblings are
// summarised on the candidate when the chooser picks, and rendered once (GM-only) into the AI action record. Live shapes: a placement is
// { centerType, centerId, affected: [{ id, name }], affectedAllies: [...], measure? } and `measure.rows` are as computeAreaPlacements builds them.
beforeEach(() => { stubGlobals(); vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

const placement = (centerId, foes, allies = 0, measure) => ({
  centerType: "opponent", centerId,
  affected: Array.from({ length: foes }, (_v, i) => ({ id: `f${centerId}${i}`, name: `Foe${i}` })),
  affectedAllies: Array.from({ length: allies }, (_v, i) => ({ id: `a${centerId}${i}`, name: `Ally${i}` })),
  ...(measure ? { measure } : {}),
});
const MEASURE = (gx, gy, rows) => ({ centre: { x: gx * 100 + 50, y: gy * 100 + 50, gx, gy }, radiusFeet: 20, rows });
const chosen = () => placement("p1", 2, 0, MEASURE(1, 6, [
  { id: "h1", name: "Hero", side: "foe", inTemplate: true, centreFeet: 10 },
  { id: "ant", name: "Giant Ant Army", side: "foe", inTemplate: true, centreFeet: 15, segment: { index: 2, count: 4 } },
  { id: "far", name: "Far Hero", side: "foe", inTemplate: false, centreFeet: 35 },
]));

describe("describePlacement", () => {
  it("one line for the centre with the counts, the other centres and the chooser's rule, then a row per token", () => {
    const lines = describePlacement(summarisePlacement(chosen()), [summarisePlacement(placement("p2", 1, 0, MEASURE(4, 2, []))), summarisePlacement(placement("p3", 0, 1, MEASURE(9, 9, [])))], { label: "Eclipse Burst", why: "most foes caught, then fewest allies" });
    expect(lines[0]).toBe("Eclipse Burst: centre B7, 20 ft burst; caught 2 foes, 0 allies. Other centres: E3 would catch 1 foe and 0 allies; J10 would catch 0 foes and 1 ally. Chosen for: most foes caught, then fewest allies.");
    expect(lines.slice(1)).toEqual([
      "Hero: 10 ft from the centre (centre in template).",
      "Giant Ant Army segment 2 of 4: 15 ft from the centre (centre in template).",
      "Far Hero: 35 ft from the centre (centre not in template).",
    ]);
  });
  it("names the inclusion test the placer reports (a later test changes the wording, not the code)", () => {
    const p = summarisePlacement(chosen());
    p.test = "any part";
    expect(describePlacement(p, [], { label: "X", why: "w" })[1]).toBe("Hero: 10 ft from the centre (any part in template).");
  });
  it("with no other candidate there is no 'Other centres' sentence", () => {
    const [head] = describePlacement(summarisePlacement(chosen()), [], { label: "Eclipse Burst", why: "w" });
    expect(head).not.toContain("Other centres");
  });
  it("a placement without a measure renders nothing and does not throw", () => {
    expect(describePlacement(summarisePlacement(placement("p1", 2)), [], { label: "X", why: "w" })).toEqual([]);
    expect(describePlacement(null, [], { label: "X" })).toEqual([]);
    expect(summarisePlacement(null)).toBeNull();
  });
  it("more than 12 rows: 12 and '+N more'", () => {
    const rows = Array.from({ length: 14 }, (_v, i) => ({ id: `r${i}`, name: `R${i}`, side: "foe", inTemplate: false, centreFeet: 30 + i }));
    const lines = describePlacement(summarisePlacement(placement("p1", 0, 0, MEASURE(0, 0, rows))), [], { label: "X", why: "w" });
    expect(lines).toHaveLength(1 + 12 + 1);
    expect(lines.at(-1)).toBe("+2 more");
  });
  it("geometryLines renders it when the area input carries a placement, and never throws on a bad one", () => {
    const area = { kind: "placement", label: "Eclipse Burst", why: "w", placement: summarisePlacement(chosen()), others: [] };
    expect(geometryLines({ scene: { grid: { size: 100 } } }, area, [], {})[0]).toMatch(/^Eclipse Burst: centre B7, 20 ft burst; caught 2 foes, 0 allies/);
    expect(geometryLines({}, { kind: "placement", placement: { measure: 5 } }, [], {})).toEqual([]);
  });
});

describe("the chooser puts the note on the candidate it picks", () => {
  const spell = (placements) => ({ id: "s1", entryId: "e1", slug: "eclipse-burst", label: "Eclipse Burst", cost: 2, save: "will", basic: false, placements });
  it("an area spell: the chosen placement and at most 3 others by foes caught, with the chooser's rule", () => {
    const placements = [placement("a", 1, 0, MEASURE(0, 0, [])), placement("b", 3, 0, MEASURE(1, 1, [])), placement("c", 2, 0, MEASURE(2, 2, [])), placement("d", 2, 1, MEASURE(3, 3, [])), placement("e", 0, 0, MEASURE(4, 4, []))];
    const [c] = buildAreaSpellCandidates({ readyAreaSpells: [spell(placements)], actionsRemaining: 3 });
    expect(c.centerId).toBe("b");
    expect(c.placementNote.chosen).toMatchObject({ foes: 3, allies: 0 });
    expect(c.placementNote.others.map((o) => o.centre)).toEqual([{ gx: 2, gy: 2 }, { gx: 3, gy: 3 }, { gx: 0, gy: 0 }]);
    expect(c.placementNote.others.map((o) => [o.foes, o.allies])).toEqual([[2, 0], [2, 1], [1, 0]]);
    expect(c.placementNote.why).toBe(CHOOSER_WHY.areaSpell);
  });
  it("a placement with no measure (mocked or unreadable): the candidate has no note at all", () => {
    const [c] = buildAreaSpellCandidates({ readyAreaSpells: [spell([placement("a", 1), placement("b", 2)])], actionsRemaining: 3 });
    expect("placementNote" in c).toBe(false);
  });
  it("a breath weapon states its own rule (foes only); an NPC area ability states 'no ally'", () => {
    const [b] = buildBreathWeaponCandidates({ readyBreathWeapons: [{ itemId: "i", slug: "breath", label: "Breath", cost: 2, damageFormula: "4d6", damageType: "fire", save: "reflex", dc: 20, placements: [placement("a", 1, 0, MEASURE(0, 0, []))] }], actionsRemaining: 3 });
    expect(b.placementNote.why).toBe(CHOOSER_WHY.breathWeapon);
    const entries = buildNpcAbilityVocabulary({ readyAreaAbilities: [{ id: "ab", itemId: "ab", slug: "eclipse-burst", label: "Eclipse Burst", cost: 2, summary: "Eclipse Burst", affectsAllies: true, placements: [placement("a", 2, 0, MEASURE(0, 0, [])), placement("b", 3, 1, MEASURE(1, 1, []))] }], opponents: [], actionsRemaining: 3 });
    const area = entries.find((e) => e.placementNote);
    expect(area.centerId).toBe("a");
    expect(area.placementNote.why).toBe(CHOOSER_WHY.npcArea);
  });
  it("the table names a rule for every chooser", () => {
    expect(Object.keys(CHOOSER_WHY).sort()).toEqual(["areaSpell", "basicBurst", "breathWeapon", "npcArea"]);
    for (const v of Object.values(CHOOSER_WHY)) expect(v).toMatch(/foes/);
  });
});

describe("the AI action record", () => {
  const combatStub = () => {
    const flags = {};
    return { id: "c", round: 1, turn: 0, getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; }, combatants: [], scene: { id: "s" } };
  };
  const actor = { id: "x", name: "Priest", uuid: "Actor.x" };
  const combatant = { id: "pr", name: "Priest", actor, token: { id: "t", hidden: false } };
  const candidate = (note) => ({ id: "castArea:eclipse-burst", type: "castArea", cost: 2, summary: "Eclipse Burst (hits Hero)", ...(note ? { placementNote: note } : {}) });
  const note = () => ({ label: "Eclipse Burst", why: "most foes caught", chosen: summarisePlacement(chosen()), others: [] });

  it("placementNoteLines is the rendered note, [] without one", () => {
    expect(placementNoteLines(candidate(note()))[0]).toMatch(/^Eclipse Burst: centre B7, 20 ft burst; caught 2 foes, 0 allies/);
    expect(placementNoteLines(candidate(null))).toEqual([]);
    expect(placementNoteLines(null)).toEqual([]);
  });
  it("recordAgentAction stores the lines in the GM note and never in the player-visible result", async () => {
    const combat = combatStub();
    await recordAgentAction(combat, combatant, candidate(note()), { performed: true, results: [{ targetId: "h1", text: "failure", tone: "success" }], gmNote: "Hero rolled" }, null, "model");
    const [rec] = combat.getFlag("pf2e-dungeon-crawl", "agentLog");
    expect(rec.gmNote).toContain("Hero rolled");
    expect(rec.gmNote).toContain("Eclipse Burst: centre B7, 20 ft burst");
    expect(rec.gmNote).toContain("Far Hero: 35 ft from the centre (centre not in template).");
    expect(JSON.stringify(rec.result)).not.toContain("centre");
    expect(rec.summary).not.toContain("centre");
  });
  it("a candidate with no note stores exactly the executor's GM note", async () => {
    const combat = combatStub();
    await recordAgentAction(combat, combatant, candidate(null), { performed: true, results: [], gmNote: "only this" }, null, "model");
    expect(combat.getFlag("pf2e-dungeon-crawl", "agentLog")[0].gmNote).toBe("only this");
  });
});

// ---- added late, after the implementation (mutants M7, M9, M15, M17 survived) ----
import { readFileSync } from "node:fs";
import { buildTierScalingAreaSpellCandidates } from "../scripts/agent-candidates.mjs";
import { computeAreaPlacements } from "../scripts/combat-leaves.mjs";
import { plainCombatant, G } from "./helpers/troop-fixture.mjs";
import { validateBasicBurstTable, setBasicBurstTable } from "../scripts/npc-basic-burst.mjs";
import { basicBurstEntries } from "../scripts/npc-basic-burst-execute.mjs";

describe("added late: measure rows are sorted nearest first even when an outside token is nearer than an inside one", () => {
  it("a half-plane template that excludes a near token", async () => {
    stubGlobals();
    globalThis.game.scenes = { viewed: { id: "s" } };
    globalThis.game.settings = { get: () => 0 };
    globalThis.canvas = { templates: { get: () => ({ shape: { contains: (dx) => dx >= 0 } }) } };
    const centre = plainCombatant("c0", 5, 5, { name: "Centre" });
    const nearBehind = plainCombatant("behind", 4, 5, { name: "Behind" }); // 5 ft away, outside the half-plane
    const farInside = plainCombatant("ahead", 9, 5, { name: "Ahead" }); // 20 ft, inside
    const combat = { id: "c", combatants: [centre, nearBehind, farInside], getFlag: () => undefined, scene: { id: "s", grid: { size: G, distance: 5 }, createEmbeddedDocuments: async (_t, rows) => rows.map((_r, i) => ({ id: `t${i}` })), deleteEmbeddedDocuments: async () => {} } };
    const [p] = await computeAreaPlacements(combat, [{ centerType: "opponent", centerId: "c0", originToken: centre.token }], [centre, nearBehind, farInside], [], 20);
    expect(p.measure.rows.map((r) => r.id)).toEqual(["c0", "behind", "ahead"]);
  });
});
describe("added late: describePlacement lists at most 3 other centres even when handed more", () => {
  it("four others: three named", () => {
    const others = [1, 2, 3, 4].map((n) => summarisePlacement(placement(`o${n}`, n, 0, MEASURE(n, n, [])), { brief: true }));
    const [head] = describePlacement(summarisePlacement(chosen()), others, { label: "X", why: "w" });
    expect(head.match(/would catch/g)).toHaveLength(3);
  });
});
describe("added late: the tier spell and the basic burst candidates carry the note too", () => {
  it("a tier-scaling area spell", () => {
    const [c] = buildTierScalingAreaSpellCandidates({ readyTierScalingAreaSpells: [{ id: "s", entryId: "e", slug: "tier", label: "Tier", cost: 2, save: "reflex", basic: true, placements: [placement("a", 2, 0, MEASURE(0, 0, [])), placement("b", 1, 0, MEASURE(1, 1, []))] }], actionsRemaining: 3 });
    expect(c.placementNote.why).toBe(CHOOSER_WHY.areaSpell);
    expect(c.placementNote.others).toHaveLength(1);
  });
  it("a basic burst offer", async () => {
    const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
    const TABLE = validateBasicBurstTable(load("data/npc-basic-burst-saves.json")).entries;
    const SLICE = load("tests/fixtures/npc-basic-burst-slice.json").entries;
    setBasicBurstTable(TABLE);
    try {
      const real = structuredClone(SLICE.find((e) => e.name === "Sacred Salvo").item);
      const item = { ...real, id: "salvo", slug: "sacred-salvo", traits: new Set(real.system.traits.value), toMessage: vi.fn(async () => {}) };
      const mk = (id, gx) => ({ id, name: id, isDefeated: false, actor: { id, type: "npc", name: id, system: { traits: { value: ["humanoid"] }, attributes: { hp: { value: 100, max: 100 } } }, itemTypes: { effect: [] } }, token: { id: `t-${id}`, x: gx * G, y: 0, width: 1, height: 1, disposition: 0 } });
      const user = mk("user", 0);
      user.actor.items = [item];
      const foe = mk("foe", 4);
      const combat = { id: "cb", scene: { grid: { size: G, distance: 5 } }, combatants: [user, foe] };
      const core = {
        combatantTargets: () => [foe], combatantAllies: () => [], pf2eDistanceFeet: () => 20,
        computeAreaPlacements: async (_c, centers) => centers.map((c) => ({ centerType: c.centerType, centerId: c.centerId, affected: [{ id: "foe", name: "foe" }], affectedAllies: [], measure: MEASURE(4, 0, [{ id: "foe", name: "foe", side: "foe", inTemplate: true, centreFeet: 0 }]) })),
        actionItemSlug: (i) => i.slug ?? null, featGatingTraits: () => [],
      };
      const row = TABLE.find((r) => r.name === item.name);
      const [entry] = await basicBurstEntries(combat, user, item, row, 3, core);
      expect(entry.placementNote.why).toBe(CHOOSER_WHY.basicBurst);
      expect(entry.placementNote.label).toBe("Sacred Salvo");
      expect(entry.placementNote.chosen).toMatchObject({ foes: 1, allies: 0 });
    } finally { setBasicBurstTable(null); }
  });
});
