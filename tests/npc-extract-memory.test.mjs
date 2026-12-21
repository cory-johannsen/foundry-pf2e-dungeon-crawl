// #1350: Nymolus's Extract Memory, the "target must be Grabbed, Paralyzed, Restrained or Unconscious" ended-by row (requires: "helplessTarget").
// Real pf2e 8.7.2 item (pathfinder-monster-core-2/nymolus.json). Offering goes through the REAL getPendingAgentTurn, execution through the REAL
// applyAgentDecision (save, degree applier and effect creator are the module's own; only the dice are scripted). Targets are built in BOTH shapes:
// compendium-ish (`actor.conditions` an Array of { slug }) and live (a Collection of condition items). A willing creature is the GM-set flag (#3244), tested in tests/willing-drain-readers.test.mjs.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import Ajv from "ajv";
import { validateEndedByTable, setEndedByTable, endedByEntryFor } from "../scripts/npc-ended-by.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { endedBoard, packItem, SOURCES } from "./helpers/ended-by-fixture.mjs";
import { turnState } from "./helpers/feat-execution-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-ended-by-abilities": load("data/npc-ended-by-abilities.json"), "npc-grab-save-abilities": load("data/npc-grab-save-abilities.json") };
const HASH = "0d752c5c79d0b9";
const KEY = "ended-by|extract-memory|nymolus-0d75";

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setEndedByTable(null));
afterEach(() => { setEndedByTable(null); vi.restoreAllMocks(); });

const pending = async (s) => api.getPendingAgentTurn(s.combat);
const ended = (p) => p.npcSelfVocabulary.filter((e) => e.family === "endedBy");
const decide = (s, targetId = "foe") => api.applyAgentDecision(s.combat, "src", `npcSelf:${s.item.id}:${targetId}`, "r");
const logOf = (s) => s.combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1);
const pick = [{ type: "npcSelf", slug: "extract-memory", targetId: "foe", rationale: "r" }];
const rows = () => validateEndedByTable(load("data/npc-ended-by-abilities.json"));
const row = () => rows().entries.find((e) => e.key === KEY);

describe("the Extract Memory row", () => {
  it("pins the real Nymolus text, validates against the schema and the runtime validator", () => {
    const item = packItem("extract");
    expect(item.system.actions.value).toBe(3);
    expect(descriptionHash(item.system.description.value)).toBe(HASH);
    expect(SOURCES.extract[2]).toBe(HASH);
    const raw = load("data/npc-ended-by-abilities.json");
    const validate = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-ended-by-abilities.schema.json"));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(rows().problems).toEqual([]);
  });
  it("is Will DC 27, 3 actions, adjacent, requires a helpless target; Confused 1 minute (world time) on failure and critical failure only", () => {
    const e = row();
    expect(e).toMatchObject({ name: "Extract Memory", descriptionHash: HASH, cost: 3, save: { stat: "will", dc: 27 }, shape: { type: "single", rangeFeet: 5 }, requires: "helplessTarget", targetFilter: null, replaces: false, frequency: null });
    expect(e.degrees.criticalSuccess).toMatchObject({ none: true, conditions: [] });
    expect(e.degrees.success).toMatchObject({ none: true, conditions: [] });
    for (const d of ["failure", "criticalFailure"]) expect(e.degrees[d].conditions).toEqual([{ slug: "confused", durationSeconds: 60 }]);
    expect(e.gmNotes.join(" ")).toMatch(/10 minutes of memory/);
    expect(e.gmNotes.join(" ")).toMatch(/willing/i);
  });
  it("the validator rejects an unknown requires value and accepts helplessTarget", () => {
    const base = structuredClone(load("data/npc-ended-by-abilities.json"));
    const bad = structuredClone(base);
    bad.entries.find((e) => e.key === KEY).requires = "willingTarget";
    expect(validateEndedByTable(bad).entries.some((e) => e.key === KEY)).toBe(false);
    expect(validateEndedByTable(base).entries.some((e) => e.key === KEY)).toBe(true);
  });
  it("a changed text matches no row", () => {
    setEndedByTable(rows().entries);
    const item = packItem("extract");
    expect(endedByEntryFor(item)?.key).toBe(KEY);
    item.system.description.value += "<p>Extra.</p>";
    expect(endedByEntryFor(item)).toBeNull();
  });
});

describe.each([[false], [true]])("the real turn builder (live shape %s)", (live) => {
  it.each(["grabbed", "paralyzed", "restrained", "unconscious"])("offers Extract Memory against an adjacent %s opponent", async (slug) => {
    const out = ended(await pending(endedBoard({ ability: "extract", live, foes: [{ id: "foe", gx: 1, conditions: [slug] }] })));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: "npcSelf", family: "endedBy", name: "Extract Memory", cost: 3, targetId: "foe" });
  });
  it("does not offer it against a healthy adjacent opponent or one with only an unrelated condition", async () => {
    expect(ended(await pending(endedBoard({ ability: "extract", live, foes: [{ id: "foe", gx: 1 }] })))).toEqual([]);
    expect(ended(await pending(endedBoard({ ability: "extract", live, foes: [{ id: "foe", gx: 1, conditions: ["prone", "frightened"] }] })))).toEqual([]);
  });
  it("does not offer it at 10 feet, against an ally, with only 2 actions, or when the text changed", async () => {
    expect(ended(await pending(endedBoard({ ability: "extract", live, foes: [{ id: "foe", gx: 2, conditions: ["unconscious"] }] })))).toEqual([]);
    expect(ended(await pending(endedBoard({ ability: "extract", live, foes: [{ id: "foe", gx: 1, conditions: ["unconscious"], disposition: -1 }] })))).toEqual([]);
    expect(ended(await pending(endedBoard({ ability: "extract", live, actions: 2, foes: [{ id: "foe", gx: 1, conditions: ["unconscious"] }] })))).toEqual([]);
    expect(ended(await pending(endedBoard({ ability: "extract", live, foes: [{ id: "foe", gx: 1, conditions: ["unconscious"] }], itemOver: (i) => { i.system.description.value += "<p>Extra.</p>"; } })))).toEqual([]);
  });
  it("reads the live condition collection alone (no getCondition) and getCondition alone (no conditions collection)", async () => {
    const a = endedBoard({ ability: "extract", live, foes: [{ id: "foe", gx: 1, conditions: ["restrained"] }] });
    delete a.byId("foe").actor.getCondition;
    expect(ended(await pending(a))).toHaveLength(1);
    const b = endedBoard({ ability: "extract", live, foes: [{ id: "foe", gx: 1, conditions: ["restrained"] }] });
    Object.defineProperty(b.byId("foe").actor, "conditions", { configurable: true, get: () => undefined });
    expect(ended(await pending(b))).toHaveLength(1);
  });
  it("offers it only against the helpless one of two adjacent opponents", async () => {
    const s = endedBoard({ ability: "extract", live, foes: [{ id: "well", gx: 1 }, { id: "down", gx: 1, gy: 0, conditions: ["unconscious"] }] });
    const out = ended(await pending(s));
    expect(out.map((e) => e.targetId)).toEqual(["down"]);
  });
});

describe.each([[false], [true]])("the real decision path (live shape %s)", (live) => {
  const run = async (degree, conditions = ["unconscious"]) => {
    const s = endedBoard({ ability: "extract", live, foes: [{ id: "foe", gx: 1, conditions }], degrees: { foe: degree }, picks: pick });
    await pending(s);
    await decide(s);
    return s;
  };
  it("failure: Will DC 27, Confused for 60 seconds (world time, not combat-bound), all 3 actions spent, the memory note on the card", async () => {
    const s = await run("failure");
    expect(s.saved).toEqual([{ target: "foe", stat: "will", dc: 27 }]);
    expect(s.byId("foe").actor.getCondition("confused")).toBeTruthy();
    expect(turnState(s.combat).actionsRemaining).toBe(0);
    expect(logOf(s).result.text).toMatch(/Extract Memory/);
    expect(JSON.stringify(logOf(s))).toMatch(/10 minutes of memory/);
    const made = s.created.map((c) => c.source).concat(s.byId("foe").actor.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1]));
    expect(JSON.stringify(made)).not.toMatch(/endsWithCombat/);
  });
  it("critical failure: Confused too", async () => {
    expect((await run("criticalFailure")).byId("foe").actor.getCondition("confused")).toBeTruthy();
  });
  it.each(["success", "criticalSuccess"])("%s: no Confused (the memory loss is a note), the actions are still spent", async (degree) => {
    const s = await run(degree);
    expect(s.byId("foe").actor.getCondition("confused")).toBeNull();
    expect(turnState(s.combat).actionsRemaining).toBe(0);
  });
  it("a target that stopped being helpless between offer and decision is not hit and nothing is spent", async () => {
    const s = endedBoard({ ability: "extract", live, foes: [{ id: "foe", gx: 1, conditions: ["unconscious"] }], degrees: { foe: "failure" }, picks: pick });
    await pending(s);
    s.byId("foe").actor.deleteEmbeddedDocuments("Item", ["cond-foe-unconscious"]);
    await decide(s);
    expect(s.saved).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
  });
});
