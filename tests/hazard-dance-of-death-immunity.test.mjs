import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { validateHazardReactionTable, hazardReactionsFor, resetHazardDriftWarnings, setHazardReactionTable } from "../scripts/hazard-reactions.mjs";
import { validateRoutineTable } from "../scripts/hazard-turn.mjs";
import { validateSaveStep, runSaveStep } from "../scripts/hazard-routine-save.mjs";
import { immuneToAny, immuneByProblems, preludeRollOptions } from "../scripts/hazard-immunity.mjs";
import { readForcedActions, setForcedActions } from "../scripts/forced-actions.mjs";
import { liveHazard } from "./helpers/hazard-pack.mjs";
import * as env from "./helpers/hazard-runtime-env.mjs";

vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn(), getRunState: vi.fn() }));
const runtime = await import("../scripts/hazard-reaction-runtime.mjs");
const { installGlobals, creature, tokenDoc, makeScene, hazardToken, whispers, MODULE_ID } = env;

// #3682: Dance of Death honours auditory (Prelude) and auditory/mental (routine) immunity; the Prelude's Will save carries the item's traits as roll
// options. The hazard items are the REAL pf2e 8.7.2 pack items. An immunity is a plain Array of { type, exceptions? } (the shape
// isImmuneToAffliction reads), never a Set. The `exceptions` shape of a PREPARED live creature is UNVERIFIED LIVE (the tests named so).
const { packsDir } = requirePf2eDataDir();
const PACK = JSON.parse(readFileSync(`${packsDir}/hazards/dance-of-death.json`, "utf8"));
const PRELUDE = PACK.items.find((i) => i.name === "Prelude");
const PRELUDE_TRAITS = PRELUDE.system.traits.value;
const load = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const REACTIONS = load("data/hazard-reactions.json");
const TABLE = validateHazardReactionTable(REACTIONS).entries;
const ROUTINE_TABLE = validateRoutineTable(load("data/hazard-routines.json")).entries;
const PRELUDE_ENTRY = TABLE.find((e) => e.key === "dance-of-death-prelude");
const ROUTINE_ROW = ROUTINE_TABLE.find((r) => r.name === PACK.name);
const STEP = ROUTINE_ROW.steps[0];
const KEY = "PF2EDC.Dungeon.Trap.Reaction.";

describe("the pack traits the reviewed fields are derived from", () => {
  it("the Prelude is auditory + incapacitation + occult (no mental); the routine step adds mental", () => {
    expect([...PRELUDE_TRAITS].sort()).toEqual(["auditory", "incapacitation", "occult"]);
    expect([...STEP.traits].sort()).toEqual(["auditory", "incapacitation", "mental", "occult"]);
  });
  it("the Prelude row is immune-by auditory only; the routine step auditory and mental", () => {
    expect(PRELUDE_ENTRY.immuneBy).toEqual(["auditory"]);
    expect(STEP.immuneBy).toEqual(["auditory", "mental"]);
    for (const t of PRELUDE_ENTRY.immuneBy) expect(PRELUDE_TRAITS).toContain(t);
    for (const t of STEP.immuneBy) expect(STEP.traits).toContain(t);
  });
});

describe("immuneToAny", () => {
  const imm = (...types) => ({ system: { attributes: { immunities: types.map((type) => ({ type })) } } });
  it("returns the first of `types` the creature is immune to (a plain Array of { type })", () => {
    expect(immuneToAny(imm("fire", "mental", "auditory"), ["auditory", "mental"])).toBe("auditory");
    expect(immuneToAny(imm("mental"), ["auditory", "mental"])).toBe("mental");
    expect(immuneToAny(imm("fire"), ["auditory", "mental"])).toBeNull();
    expect(immuneToAny(imm("auditory"), [])).toBeNull();
    expect(immuneToAny(imm("auditory"), undefined)).toBeNull();
  });
  it("an unreadable actor is not immune (no actor, no system, a Set, a string)", () => {
    for (const a of [null, undefined, {}, { system: {} }, { system: { attributes: { immunities: new Set(["auditory"]) } } }, { system: { attributes: { immunities: "auditory" } } }]) expect(immuneToAny(a, ["auditory"])).toBeNull();
  });
  it("source shape from the pack (a real entry with exceptions): the exception names a damage type, not the hazard's traits, so the immunity stands", () => {
    const shred = JSON.parse(readFileSync(`${packsDir}/book-of-the-dead-bestiary/shredskin.json`, "utf8"));
    const entry = shred.system.attributes.immunities.find((i) => i.exceptions?.length);
    expect(entry).toEqual({ exceptions: ["slashing"], type: "critical-hits" });
    expect(immuneToAny({ system: { attributes: { immunities: [entry] } } }, ["critical-hits"], { traits: ["slashing"] })).toBeNull(); // RAW: the exception removes the immunity for a source with that trait
    expect(immuneToAny({ system: { attributes: { immunities: [entry] } } }, ["critical-hits"], { traits: ["fire"] })).toBe("critical-hits");
  });
  it("UNVERIFIED LIVE prepared shape { type, exceptions: [string] }: an exception naming one of the hazard's traits, or the type itself, removes the immunity; another does not", () => {
    const a = (exceptions) => ({ system: { attributes: { immunities: [{ type: "auditory", exceptions }] } } });
    const traits = ["auditory", "incapacitation", "occult"];
    expect(immuneToAny(a(["occult"]), ["auditory"], { traits })).toBeNull();
    expect(immuneToAny(a(["auditory"]), ["auditory"], { traits })).toBeNull();
    expect(immuneToAny(a(["fire"]), ["auditory"], { traits })).toBe("auditory");
    expect(immuneToAny(a([]), ["auditory"], { traits })).toBe("auditory");
    expect(immuneToAny(a(undefined), ["auditory"], { traits })).toBe("auditory");
  });
  it("UNVERIFIED LIVE: an exception it cannot read (an object, a number) is not trusted: the creature is not immune", () => {
    const a = (exceptions) => ({ system: { attributes: { immunities: [{ type: "auditory", exceptions }] } } });
    expect(immuneToAny(a([{ label: "x" }]), ["auditory"], { traits: [] })).toBeNull();
    expect(immuneToAny(a([3]), ["auditory"], { traits: [] })).toBeNull();
  });
  it("one immunity entry with an exception does not hide a second plain one of another type", () => {
    const actor = { system: { attributes: { immunities: [{ type: "auditory", exceptions: ["occult"] }, { type: "mental" }] } } };
    expect(immuneToAny(actor, ["auditory", "mental"], { traits: ["occult"] })).toBe("mental");
  });
});

describe("immuneByProblems and the validators", () => {
  it("accepts a non-empty array of non-empty strings and nothing else", () => {
    expect(immuneByProblems(["auditory"])).toEqual([]);
    expect(immuneByProblems(["auditory", "mental"])).toEqual([]);
    for (const bad of ["auditory", "", [], [""], [" "], ["auditory", 3], null, {}, 3]) expect(immuneByProblems(bad).length, JSON.stringify(bad)).toBeGreaterThan(0);
  });
  it("the reaction validator accepts the reviewed row and rejects a malformed immuneBy (the row is dropped, never silently ignored)", () => {
    expect(validateHazardReactionTable(REACTIONS).problems).toEqual([]);
    for (const bad of ["auditory", "", [], [""], null]) {
      const raw = structuredClone(REACTIONS);
      raw.entries.find((e) => e.key === "dance-of-death-prelude").immuneBy = bad;
      const { entries, problems } = validateHazardReactionTable(raw);
      expect(entries.find((e) => e.key === "dance-of-death-prelude"), JSON.stringify(bad)).toBeUndefined();
      expect(problems.join("|")).toMatch(/immuneBy/);
    }
  });
  it("immuneBy belongs to the approachesWithin trigger only", () => {
    const raw = structuredClone(REACTIONS);
    const other = raw.entries.find((e) => e.trigger.kind !== "approachesWithin");
    other.immuneBy = ["auditory"];
    expect(validateHazardReactionTable(raw).problems.join("|")).toMatch(/immuneBy[\s\S]*approachesWithin|approachesWithin[\s\S]*immuneBy/);
  });
  it("the JSON schema knows the field and rejects a string", () => {
    const validate = new Ajv({ allErrors: true }).compile(load("data/schema/hazard-reactions.schema.json"));
    expect(validate(REACTIONS), JSON.stringify(validate.errors)).toBe(true);
    const raw = structuredClone(REACTIONS);
    raw.entries.find((e) => e.key === "dance-of-death-prelude").immuneBy = "auditory";
    expect(validate(raw)).toBe(false);
  });
  it("the save-step validator accepts the reviewed step and rejects a malformed immuneBy", () => {
    expect(validateSaveStep(structuredClone(STEP))).toEqual([]);
    for (const bad of ["auditory", "", [], [""], ["a", 1]]) expect(validateSaveStep({ ...structuredClone(STEP), immuneBy: bad }).join("|"), JSON.stringify(bad)).toMatch(/immuneBy/);
  });
  it("a malformed immuneBy drops the routine row from the table", () => {
    const raw = load("data/hazard-routines.json");
    raw.entries.find((r) => r.name === PACK.name).steps[0].immuneBy = "auditory";
    const { entries, problems } = validateRoutineTable(raw);
    expect(entries.find((r) => r.name === PACK.name)).toBeUndefined();
    expect(problems.join("|")).toMatch(/immuneBy/);
  });
});

describe("preludeRollOptions", () => {
  it("each trait and item:trait:<trait> of the real Prelude item (Set-safe: duplicates are harmless to the system's roll-option Set)", () => {
    const opts = preludeRollOptions(PRELUDE);
    for (const t of PRELUDE_TRAITS) expect(opts).toEqual(expect.arrayContaining([t, `item:trait:${t}`]));
    expect(new Set(opts).size).toBe(opts.length);
    expect(preludeRollOptions(null)).toEqual([]);
    expect(preludeRollOptions({})).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// the Prelude at runtime

function dancer(id, { outcome = "failure", conditions = [], type = "character", immunities, segments = null } = {}) {
  const base = creature(id, id, { outcome, mods: { will: 5 }, conditions: [], type });
  const store = {};
  const effects = [];
  const items = conditions.map(([slug, value]) => ({ slug, value, system: { slug, value: { value } } }));
  const actor = Object.assign(base, {
    getFlag: (m, k) => (m === MODULE_ID ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { delete store[k]; }),
    itemTypes: { condition: items, effect: effects },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { for (const d of docs) effects.push({ ...d, id: `eff${effects.length}`, delete: vi.fn(async () => {}) }); return docs; }),
    store,
    effects,
    ...(segments ? { type: "npc", system: { exploration: [], traits: { value: ["troop"] } }, otherSegments: segments } : {}),
  });
  if (immunities) actor.system = { ...actor.system, attributes: { immunities } };
  return actor;
}

let g;
beforeEach(() => {
  g = installGlobals();
  resetHazardDriftWarnings();
  setHazardReactionTable(TABLE);
  runtime.installHazardReactions();
});

function setup(movers) {
  const haunt = liveHazard("dance-of-death");
  const hTok = hazardToken(haunt, 10, 5, { id: "htok-dance" });
  const toks = movers.map(({ actor, at }) => tokenDoc(actor, at[0], at[1]));
  const scene = makeScene([hTok, ...toks]);
  const join = vi.fn(async () => ({ joined: true }));
  const deps = { joinHazard: join, lockReactions: vi.fn(async () => true), isGM: () => true };
  return { haunt, toks, scene, join, deps };
}
const NEAR = [14, 5];
const move = (t) => ({ x: t.x });
const approach = async (actor) => {
  const s = setup([{ actor, at: NEAR }]);
  await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
  return s;
};

describe("the Prelude honours auditory immunity", () => {
  it("an auditory-immune creature makes no save, takes no record and no Off-Guard; a GM whisper says why; the haunt still rolls initiative", async () => {
    const pc = dancer("pc1", { outcome: "criticalFailure", immunities: [{ type: "auditory" }] });
    const s = await approach(pc);
    expect(pc.saves.will.roll).not.toHaveBeenCalled();
    expect(readForcedActions(pc)).toBeNull();
    expect(pc.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(s.deps.lockReactions).not.toHaveBeenCalled();
    const w = whispers(g.created).filter((x) => x.key === `${KEY}ImmuneNote`);
    expect(w).toHaveLength(1);
    expect(w[0].data ?? w[0]).toMatchObject({ trap: PACK.name, name: "pc1", type: "auditory" });
    expect(s.join).toHaveBeenCalledOnce();
  });
  it("the latch records it: settling again inside 30 feet neither whispers nor joins again", async () => {
    const pc = dancer("pc1", { immunities: [{ type: "auditory" }] });
    const s = setup([{ actor: pc, at: NEAR }]);
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    expect(whispers(g.created).filter((x) => x.key === `${KEY}ImmuneNote`)).toHaveLength(1);
    expect(s.join).toHaveBeenCalledOnce();
  });
  it("an NPC and a troop (its troop actor's immunities) are unaffected too", async () => {
    const npc = dancer("npc1", { type: "npc", immunities: [{ type: "auditory" }] });
    await approach(npc);
    expect(npc.saves.will.roll).not.toHaveBeenCalled();
    const troop = dancer("troop", { segments: [dancer("seg")] });
    troop.system = { ...troop.system, attributes: { immunities: [{ type: "auditory" }] } };
    await approach(troop);
    expect(troop.saves.will.roll).not.toHaveBeenCalled();
    expect(readForcedActions(troop)).toBeNull();
  });
  it("a creature immune to mental only (the Prelude has no mental trait) still makes the Prelude save", async () => {
    const pc = dancer("pc1", { outcome: "failure", immunities: [{ type: "mental" }] });
    await approach(pc);
    expect(pc.saves.will.roll).toHaveBeenCalledOnce();
    expect(readForcedActions(pc).count).toBe(2);
  });
  it("a creature with no immunity, or only other immunities, behaves as before", async () => {
    const a = dancer("a", { outcome: "success" });
    const b = dancer("b", { outcome: "success", immunities: [{ type: "fire" }, { type: "poison" }] });
    await approach(a);
    await approach(b);
    expect(readForcedActions(a).count).toBe(1);
    expect(readForcedActions(b).count).toBe(1);
    expect(whispers(g.created).filter((x) => x.key === `${KEY}ImmuneNote`)).toHaveLength(0);
  });
  it("Deafened keeps its own note, checked first, even when also immune", async () => {
    const pc = dancer("pc1", { conditions: [["deafened", 1]], immunities: [{ type: "auditory" }] });
    await approach(pc);
    const keys = whispers(g.created).map((x) => x.key);
    expect(keys).toContain(`${KEY}CannotHearNote`);
    expect(keys).not.toContain(`${KEY}ImmuneNote`);
  });
  it("UNVERIFIED LIVE exceptions shape: an auditory immunity excepting the Prelude's occult trait does not exempt the creature", async () => {
    const pc = dancer("pc1", { outcome: "success", immunities: [{ type: "auditory", exceptions: ["occult"] }] });
    await approach(pc);
    expect(pc.saves.will.roll).toHaveBeenCalledOnce();
    expect(readForcedActions(pc).count).toBe(1);
  });
  it("a changed Prelude text disables the row for an immune creature too: nothing fires, no immunity note", async () => {
    const pc = dancer("pc1", { immunities: [{ type: "auditory" }] });
    const s = setup([{ actor: pc, at: NEAR }]);
    Array.from(s.haunt.items)[0].system = { ...PRELUDE.system, description: { value: `${PRELUDE.system.description.value}<p>changed</p>` } };
    await runtime.handleHazardApproach(s.toks[0], move(s.toks[0]), s.deps);
    expect(whispers(g.created).filter((x) => x.key === `${KEY}ImmuneNote`)).toHaveLength(0);
    expect(s.join).not.toHaveBeenCalled();
    expect(hazardReactionsFor(s.haunt, TABLE, {})).toEqual([]);
  });
});

describe("the Prelude's Will save carries the item's traits as roll options (the system's incapacitation shift keys on them)", () => {
  it("stat.roll gets extraRollOptions with each trait and item:trait:<trait>, for a level 20 and a level 10 creature alike (the system compares levels)", async () => {
    for (const level of [20, 10]) {
      const pc = dancer(`pc${level}`, { outcome: "success" });
      pc.level = level;
      await approach(pc);
      const args = pc.saves.will.roll.mock.calls[0][0];
      expect(args.extraRollOptions).toEqual(expect.arrayContaining(["incapacitation", "item:trait:incapacitation", "auditory", "occult", "item:trait:auditory", "item:trait:occult"]));
      expect(args.item.name).toBe("Prelude");
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// the routine

const combatantOf = (actor) => ({ id: `cb-${actor.id}`, name: actor.name, actor, token: { id: `t-${actor.id}`, x: 0, y: 0, width: 1, height: 1 } });
const HAUNT = { id: "cb-haunt", name: PACK.name, tokenId: "htok-dance", actor: { name: PACK.name, img: "x.svg" }, token: { id: "htok-dance", x: 0, y: 0, width: 1, height: 1 } };
function runStep(targets, outcomes) {
  const deps = {
    targets,
    rollSave: vi.fn(async (_c, t) => outcomes[t.actor.id]),
    applyDegree: vi.fn(async () => "no effect"),
    applyBasicSaveDamage: vi.fn(async () => {}),
    getImmunityUntil: () => 0,
    rollDamage: vi.fn(async (formula, type) => ({ formula, type, total: 35 })),
    post: vi.fn(async () => {}),
  };
  return runSaveStep({ id: "c" }, HAUNT, STEP, deps).then((handled) => ({ handled, deps }));
}
const withCount = async (actor, count) => { await setForcedActions(actor, { source: "htok-dance", count }); return actor; };

describe("the routine honours auditory and mental immunity", () => {
  it.each(["auditory", "mental"])("a creature immune to %s takes no save, count or damage and the card says why", async (type) => {
    const pc = await withCount(dancer("pc1", { immunities: [{ type }] }), 2);
    const { deps, handled } = await runStep([combatantOf(pc)], { pc1: "criticalFailure" });
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(deps.rollDamage).not.toHaveBeenCalled();
    expect(deps.applyBasicSaveDamage).not.toHaveBeenCalled();
    expect(handled).toBe(0);
    expect(readForcedActions(pc).count).toBe(2);
    expect(deps.post.mock.calls.map((c) => c[0]).join("")).toContain(`pc1 is immune to ${type} and is unaffected`);
  });
  it("one immune and one not: the other still saves and is counted; the immune one is untouched", async () => {
    const immune = await withCount(dancer("im", { immunities: [{ type: "mental" }] }), 1);
    const plain = await withCount(dancer("pl"), 1);
    const { deps, handled } = await runStep([combatantOf(immune), combatantOf(plain)], { im: "criticalFailure", pl: "failure" });
    expect(deps.rollSave).toHaveBeenCalledOnce();
    expect(handled).toBe(1);
    expect(readForcedActions(immune).count).toBe(1);
    expect(readForcedActions(plain).count).toBe(2);
    const card = deps.post.mock.calls.map((c) => c[0]).join("");
    expect(card).toContain("im is immune to mental and is unaffected");
    expect(card).toContain("pl: failure");
  });
  it("a creature with other immunities only behaves as before; a troop reads its troop actor", async () => {
    const pc = await withCount(dancer("pc1", { immunities: [{ type: "fire" }] }), 1);
    const troop = await withCount(dancer("tr", { segments: [dancer("s")] }), 1);
    troop.system = { ...troop.system, attributes: { immunities: [{ type: "auditory" }] } };
    const { deps } = await runStep([combatantOf(pc), combatantOf(troop)], { pc1: "failure", tr: "failure" });
    expect(deps.rollSave).toHaveBeenCalledOnce();
    expect(readForcedActions(pc).count).toBe(2);
    expect(readForcedActions(troop).count).toBe(1);
  });
  it("UNVERIFIED LIVE exceptions shape: an auditory immunity excepting the routine's mental trait does not exempt it", async () => {
    const pc = await withCount(dancer("pc1", { immunities: [{ type: "auditory", exceptions: ["mental"] }] }), 1);
    const { deps } = await runStep([combatantOf(pc)], { pc1: "failure" });
    expect(deps.rollSave).toHaveBeenCalledOnce();
    expect(readForcedActions(pc).count).toBe(2);
  });
  it("a Deafened immune creature is dropped by the hearing filter with no immunity line", async () => {
    const pc = await withCount(dancer("pc1", { conditions: [["deafened", 1]], immunities: [{ type: "auditory" }] }), 1);
    const { deps } = await runStep([combatantOf(pc)], { pc1: "failure" });
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(deps.post.mock.calls.map((c) => c[0]).join("")).not.toContain("immune");
  });
  it("a changed routine text disables the row (routineFor matches nothing)", async () => {
    const { routineFor } = await import("../scripts/hazard-turn.mjs");
    const drifted = liveHazard("dance-of-death");
    drifted.system.details.routine = `${drifted.system.details.routine}<p>changed</p>`;
    expect(routineFor(drifted, ROUTINE_TABLE)).toBeNull();
  });
});

describe("an immunity list it cannot read never exempts a creature and says so (fail closed toward the hazard; effect-trait-immunity fails the other way for buffs)", () => {
  it("immuneToAny: a Set, a row without a type and a bad exception are reported once and give null", () => {
    for (const list of [new Set(["auditory"]), [{ type: "auditory", exceptions: [3] }], [{ type: "auditory", exceptions: "x" }], [{}]]) {
      const onUnreadable = vi.fn();
      expect(immuneToAny({ system: { attributes: { immunities: list } } }, ["auditory"], { traits: [], onUnreadable })).toBeNull();
      expect(onUnreadable).toHaveBeenCalledOnce();
    }
    const quiet = vi.fn();
    expect(immuneToAny({ system: {} }, ["auditory"], { onUnreadable: quiet })).toBeNull();
    expect(quiet).not.toHaveBeenCalled(); // no list is "no immunities", not an unreadable one
  });
  it("live-shaped Immunity objects (type, exceptions, a test() that is never consulted) are read by type: auditory counts although the system's own predicate says no", () => {
    const live = (type, exceptions = []) => ({ type, exceptions, definition: null, source: null, test: () => false });
    const actor = { attributes: { immunities: [live("fire"), live("auditory")] } };
    expect(immuneToAny(actor, ["auditory", "mental"], { traits: ["auditory"] })).toBe("auditory");
  });
  it("an exception that is an { type } object is read like a string (as blood-target and effect-trait-immunity read it); UNVERIFIED LIVE which one the system stores", () => {
    const a = { system: { attributes: { immunities: [{ type: "auditory", exceptions: [{ type: "occult" }] }] } } };
    expect(immuneToAny(a, ["auditory"], { traits: ["occult"] })).toBeNull();
  });
  it("the Prelude whispers that the list could not be read and still rolls the save", async () => {
    const pc = dancer("pc1", { outcome: "success", immunities: new Set(["auditory"]) });
    await approach(pc);
    expect(whispers(g.created).map((x) => x.key)).toContain(`${KEY}ImmuneUnreadableNote`);
    expect(pc.saves.will.roll).toHaveBeenCalledOnce();
  });
  it("the routine card says so and the creature still saves", async () => {
    const pc = await withCount(dancer("pc1", { immunities: [{ type: "auditory", exceptions: [3] }] }), 1);
    const { deps } = await runStep([combatantOf(pc)], { pc1: "failure" });
    expect(deps.rollSave).toHaveBeenCalledOnce();
    expect(deps.post.mock.calls.map((c) => c[0]).join("")).toContain("could not be read");
  });
  it("both new lang keys exist", () => {
    const lang = load("lang/en.json");
    expect(lang[`${KEY}ImmuneNote`]).toMatch(/\{trap\}.*\{name\}.*\{type\}/);
    expect(lang[`${KEY}ImmuneUnreadableNote`]).toMatch(/\{trap\}.*\{name\}/);
  });
});

describe("the routine reads exceptions against the step's own traits, and only rows of its reviewed types", () => {
  it("UNVERIFIED LIVE exceptions shape: an auditory immunity excepting the routine's occult trait does not exempt it", async () => {
    const pc = await withCount(dancer("pc1", { immunities: [{ type: "auditory", exceptions: ["occult"] }] }), 1);
    const { deps } = await runStep([combatantOf(pc)], { pc1: "failure" });
    expect(deps.rollSave).toHaveBeenCalledOnce();
  });
  it("an unreadable row of an unrelated type is not this field's business: no report, and the real immunity still counts", () => {
    const onUnreadable = vi.fn();
    const actor = { system: { attributes: { immunities: [{ type: "fire", exceptions: [3] }, { type: "auditory" }] } } };
    expect(immuneToAny(actor, ["auditory"], { traits: [], onUnreadable })).toBe("auditory");
    expect(onUnreadable).not.toHaveBeenCalled();
  });
});
