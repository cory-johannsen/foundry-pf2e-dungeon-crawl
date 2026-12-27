import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { hazardTurn, routineFor, validateRoutineTable } from "../scripts/hazard-turn.mjs";
import { validateCastStep, castStepsUnwired, runCastStep, CAST_KINDS, GM_SPELL_TICKET } from "../scripts/hazard-routine-cast.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { SPELL_DEGREE_CORE } from "../scripts/dungeon-combat.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

// #3685: the Wheel of Misery's faces 1 (Sleep), 2 (Paralyze), 4 (Blindness) and 6 (Enfeeble) are `degreeSpell` faces: runCastStep casts the spell through
// the proxy caster and applies the reviewed per-degree row of data/spell-degree-rows.json. Faces 3 and 5 keep their area resolver. Live shapes: the
// pack spell is read through the proxy (a spellcasting entry holding the spell item with its system text); a hazard token is a TokenDocument (pixel
// x/y, width/height in squares); combat.combatants is a Collection (`.contents`).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const ROUTINE = load("data/hazard-routines.json").entries.find((e) => e.name === "Wheel Of Misery");
const STEP = ROUTINE.steps[0];
const TABLE = () => load("data/spell-degree-rows.json").entries;
const PACK = checkPf2eDataDir().ok;
const GRID = 100;
const PACK_PATHS = { Sleep: "spells/spells/rank-1/sleep.json", Paralyze: "spells/spells/rank-3/paralyze.json", Blindness: "spells/spells/rank-3/blindness.json", Enfeeble: "spells/spells/rank-1/enfeeble.json", "Lightning Bolt": "spells/spells/rank-3/lightning-bolt.json", "Caustic Blast": "spells/spells/cantrip/caustic-blast.json" };
const packSpell = (name) => JSON.parse(readFileSync(`${resolvePf2eDataDir().packsDir}/${PACK_PATHS[name]}`, "utf8"));
const FACES = { 1: ["Sleep", "will", 5], 2: ["Paralyze", "will", null], 4: ["Blindness", "fortitude", null], 6: ["Enfeeble", "fortitude", null] };

const mkToken = (id, x, y, w = 1, h = 1) => ({ id, x, y, width: w, height: h });
const mkHazard = () => ({ id: "hz", name: "Wheel Of Misery", actor: { id: "a-wheel", name: "Wheel Of Misery", type: "hazard", system: { details: { routine: "<p>routine</p>" } }, getFlag: () => undefined }, token: mkToken("tok-hz", 0, 0), isDefeated: false, getFlag: () => undefined });
const mkCreature = (id, sq, sqY = 0) => ({ id, name: id, actor: { id: `a-${id}`, type: "npc" }, token: mkToken(`tok-${id}`, sq * GRID, sqY * GRID), isDefeated: false, getFlag: () => undefined });
const mkCombat = (list) => ({ id: "cb", round: 1, turn: 0, scene: { id: "sc", grid: { size: GRID, distance: 5 } }, combatants: { contents: list } });

/** The fake unpersisted npc pf2e prepares: the spell keeps its source `system` (the text), the entry statistic reads the stored spelldc. */
function fakeActor(created) {
  return (data) => {
    const entries = data.items.filter((i) => i.type === "spellcastingEntry").map((e) => ({
      id: e._id, tradition: e.system.tradition?.value ?? "arcane",
      spells: { contents: data.items.filter((i) => i.type === "spell" && i.system.location.value === e._id).map((s) => ({ id: s._id, name: s.name, rank: s.system.location.heightenedLevel, system: s.system })) },
      statistic: { dc: { value: e.system.spelldc.dc }, check: { mod: e.system.spelldc.value } },
    }));
    const a = { type: data.type, name: data.name, spellcasting: { contents: entries } };
    created.push(a);
    return a;
  };
}
function proxyDeps({ docs, over = {} } = {}) {
  const created = [];
  const onDiscard = vi.fn();
  let n = 0;
  const bySrcId = (uuid) => Object.values(docs).find((d) => d._id === uuid.split(".").pop());
  return { created, onDiscard, proxyDeps: { getSpell: async (uuid) => { const d = bySrcId(uuid); return d ? structuredClone(d) : null; }, createActor: fakeActor(created), randomID: () => `id${++n}`, onDiscard, ...over } };
}
const docsFromPack = () => Object.fromEntries(Object.keys(PACK_PATHS).map((n) => [n, packSpell(n)]));

/** Spies for the spell-degree core: the save each creature rolls is programmed per target id, and the degree applier records what it was handed. */
function degreeCore(outcomes = {}, over = {}) {
  const log = { cast: [], saves: [], applied: [] };
  return {
    log,
    core: {
      castSpellEntry: vi.fn(async (...a) => { log.cast.push(a); }),
      rollSaveWithReactions: vi.fn(async (_c, _caster, target, save, dc) => { log.saves.push({ id: target.id, save, dc }); return outcomes[target.id] ?? "failure"; }),
      applyDegree: vi.fn(async (_c, who, item, target, degree) => { log.applied.push({ who, item, id: target.id, degree }); return "applied"; }),
      getImmunityUntil: vi.fn(() => 0),
      ...over,
    },
  };
}
function mkDeps(roll, { docs, outcomes, table = TABLE(), coreOver, depsOver = {} } = {}) {
  const p = proxyDeps({ docs });
  const dc = degreeCore(outcomes, coreOver);
  const area = vi.fn(async () => [{ targetId: "x", outcome: "failure" }]);
  const reasons = [];
  return { p, ...dc, area, reasons, deps: { castCore: { castAreaSpellAndApplySaves: area }, spellDegreeCore: dc.core, spellDegreeTable: table, rollD6: vi.fn(async () => roll), post: vi.fn(), whisper: vi.fn(), report: (r) => reasons.push(r), gmActive: () => true, endTurn: vi.fn(async () => {}), trigger: vi.fn(), proxyDeps: p.proxyDeps, ...depsOver } };
}
async function run(face, creatures, over = {}) {
  const hz = mkHazard();
  const combat = mkCombat([hz, ...creatures]);
  hz.combat = combat;
  const d = mkDeps(face, { docs: PACK ? docsFromPack() : {}, ...over });
  const res = await runCastStep(combat, hz, STEP, { ...d.deps, creatures });
  return { res, hz, combat, ...d };
}
const posted = (d) => d.deps.post.mock.calls.map((c) => c[0]).join("");

describe("the shipped Wheel row (#3685)", () => {
  it("faces 1, 2, 4 and 6 are degreeSpell faces with the spell's save; 3 and 5 are as before; the step validates", () => {
    const kinds = Object.fromEntries(STEP.faces.map((f) => [f.face, f.kind]));
    expect(kinds).toEqual({ 1: "degreeSpell", 2: "degreeSpell", 3: "line", 4: "degreeSpell", 5: "area", 6: "degreeSpell" });
    for (const [face, [name, save, feet]] of Object.entries(FACES)) {
      const f = STEP.faces.find((x) => x.face === Number(face));
      expect(f).toMatchObject({ name, save });
      expect(f.areaFeet).toBe(feet ?? undefined);
    }
    expect(STEP.faces.find((f) => f.face === 3)).toEqual({ face: 3, name: "Lightning Bolt", spellUuid: "Compendium.pf2e.spells-srd.Item.9AAkVUCwF6WVNNY2", kind: "line", save: "reflex", lengthFeet: 100 });
    expect(STEP.faces.find((f) => f.face === 5)).toEqual({ face: 5, name: "Caustic Blast", spellUuid: "Compendium.pf2e.spells-srd.Item.thAHF1zxNplLCJPO", kind: "area", save: "reflex", areaFeet: 5 });
    expect(validateCastStep(STEP)).toEqual([]);
    expect(validateRoutineTable({ entries: [ROUTINE] }).problems).toEqual([]);
    expect(CAST_KINDS).toContain("degreeSpell");
  });
  it("every degreeSpell face points at its table row's spell uuid and save", () => {
    for (const f of STEP.faces.filter((x) => x.kind === "degreeSpell")) {
      const row = TABLE().find((r) => r.name === f.name);
      expect(f.spellUuid).toBe(row.spellUuid);
      expect(f.save).toBe(row.save);
    }
  });
  it.skipIf(!PACK)("the routine row stays pinned to the pack's routine TEXT (a hash of the text, not of the faces), so it is unchanged: 0ed8c9c67e97cc", () => {
    expect(ROUTINE.descriptionHash).toBe("0ed8c9c67e97cc");
    const pack = JSON.parse(readFileSync(`${resolvePf2eDataDir().packsDir}/hazards/wheel-of-misery.json`, "utf8"));
    expect(descriptionHash(pack.system.details.routine)).toBe("0ed8c9c67e97cc");
    expect(routineFor({ type: "hazard", name: pack.name, system: { details: { routine: pack.system.details.routine } } }, [ROUTINE])).toBe(ROUTINE);
  });
  it("the reviewer line no longer says the four faces are left to the GM", () => {
    expect(ROUTINE.reviewer).toMatch(/spell-degree-rows\.json/);
    expect(ROUTINE.reviewer).not.toMatch(/leave the cast to the GM/);
  });
});

describe("validateCastStep with a degreeSpell face (#3685)", () => {
  const withFace = (i, patch) => ({ ...STEP, faces: STEP.faces.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  it("requires a known save, accepts an optional positive areaFeet, rejects the rest", () => {
    expect(validateCastStep(withFace(0, { save: undefined })).join("|")).toMatch(/faces\[0\]\.save/);
    expect(validateCastStep(withFace(0, { save: "luck" })).join("|")).toMatch(/faces\[0\]\.save/);
    expect(validateCastStep(withFace(1, { areaFeet: 5 }))).toEqual([]);
    expect(validateCastStep(withFace(0, { areaFeet: 0 })).join("|")).toMatch(/faces\[0\]\.areaFeet/);
    expect(validateCastStep(withFace(0, { areaFeet: 2.5 })).join("|")).toMatch(/faces\[0\]\.areaFeet/);
    expect(validateCastStep(withFace(0, { kind: "degreeSpel" })).join("|")).toMatch(/kind/);
  });
});

describe("castStepsUnwired with a degreeSpell face (#3685)", () => {
  const row = { steps: [STEP] };
  const wired = { castCore: { castAreaSpellAndApplySaves() {} }, rollD6() {}, spellDegreeCore: { castSpellEntry() {}, rollSaveWithReactions() {}, applyDegree() {}, getImmunityUntil() {} } };
  it("is unwired without the spell-degree core or with one missing a member", () => {
    expect(castStepsUnwired(row, wired)).toBe(false);
    expect(castStepsUnwired(row, { ...wired, spellDegreeCore: undefined })).toBe(true);
    for (const k of ["castSpellEntry", "rollSaveWithReactions", "applyDegree", "getImmunityUntil"]) expect(castStepsUnwired(row, { ...wired, spellDegreeCore: { ...wired.spellDegreeCore, [k]: undefined } }), k).toBe(true);
    expect(castStepsUnwired(row, { ...wired, rollD6: undefined })).toBe(true);
  });
  it("a row with no degreeSpell face does not need the core", () => {
    const only = { steps: [{ ...STEP, faces: STEP.faces.map((f) => (f.kind === "degreeSpell" ? { ...f, kind: "area", areaFeet: 5, save: "reflex" } : f)) }] };
    expect(castStepsUnwired(only, { ...wired, spellDegreeCore: undefined })).toBe(false);
  });
});

describe.skipIf(!PACK)("runCastStep on the degree faces (#3685)", () => {
  const near = mkCreature("near", 3);
  const beside = mkCreature("beside", 4); // adjacent to near (an ally of the nearest creature)
  const two = mkCreature("two", 5); // one square clear of near: outside a 5-foot burst
  const far = mkCreature("far", 9);
  for (const [face, [name, save]] of Object.entries(FACES)) {
    it(`face ${face} (${name}) casts at rank 3, DC 24, attack +14 and applies the nearest creature's degree row, resolving 1`, async () => {
      const r = await run(Number(face), [far, near], { outcomes: { near: "failure" } });
      expect(r.res).toBe(1);
      expect(r.core.castSpellEntry).toHaveBeenCalledTimes(1);
      const [who, entry, spell, opts] = r.log.cast[0];
      expect(who.actor.name).toBe("Wheel Of Misery");
      expect(who.token).toBe(r.hz.token);
      expect(who.combat).toBe(r.combat);
      expect(entry.statistic.dc.value).toBe(24);
      expect(entry.statistic.check.mod).toBe(14);
      expect(spell).toMatchObject({ name, rank: 3 });
      expect(opts).toEqual({ createMessage: true });
      expect(r.log.saves).toEqual([{ id: "near", save, dc: 24 }]);
      const row = TABLE().find((x) => x.name === name);
      expect(r.log.applied).toHaveLength(1);
      expect(r.log.applied[0].who).toBe(r.hz); // the real hazard combatant, not the proxy view
      expect(r.log.applied[0].item.name).toBe(name);
      expect(r.log.applied[0].degree.conditions.map((c) => c.slug)).toEqual(row.degrees.failure.conditions.map((c) => c.slug));
      expect(r.p.created).toHaveLength(1);
      expect(r.p.onDiscard).toHaveBeenCalledTimes(1);
    });
  }
  it("each degree the save rolls applies that degree's row (critical failure Paralyze is 4 rounds)", async () => {
    for (const [degree, seconds] of [["failure", 6], ["criticalFailure", 24]]) {
      const r = await run(2, [near], { outcomes: { near: degree } });
      expect(r.log.applied[0].degree.conditions).toEqual([{ slug: "paralyzed", value: null, durationSeconds: seconds }]);
    }
  });
  it("Sleep's 5-foot burst catches an ally beside the nearest creature, each rolls its own save and gets its own degree, and a creature one square clear is not hit", async () => {
    const r = await run(1, [far, near, beside, two], { outcomes: { near: "failure", beside: "success" } });
    expect(r.res).toBe(1);
    expect(r.log.saves.map((s) => s.id).sort()).toEqual(["beside", "near"]);
    expect(r.core.castSpellEntry).toHaveBeenCalledTimes(1);
    const byId = Object.fromEntries(r.log.applied.map((a) => [a.id, a.degree]));
    expect(byId.near.conditions.map((c) => c.slug)).toEqual(["unconscious"]);
    expect(byId.beside.penalties.map((p) => p.selectors)).toEqual([["perception"]]);
  });
  for (const face of [2, 4, 6]) {
    it(`face ${face} is a single-creature spell: only the nearest creature saves, even with an ally beside it`, async () => {
      const r = await run(face, [far, near, beside], {});
      expect(r.log.saves.map((s) => s.id)).toEqual(["near"]);
    });
  }
  it("a plain-shaped spell and table (a synthetic row hashed from the spell's own text) runs the same path", async () => {
    const text = "<p>Plain test spell. <strong>Critical Success</strong> nothing.</p>";
    const doc = { _id: "J7Y7tl0bbdz7TcCc", name: "Enfeeble", type: "spell", system: { level: { value: 1 }, location: { value: null }, description: { value: text }, traits: { value: [] } }, flags: {} };
    const row = { ...TABLE().find((x) => x.name === "Enfeeble"), descriptionHash: descriptionHash(text), fixture: { name: "Enfeeble", descriptionHash: descriptionHash(text) } };
    const r = await run(6, [near], { docs: { Enfeeble: doc }, table: [row] });
    expect(r.res).toBe(1);
    expect(r.log.applied).toHaveLength(1);
  });
  it("the card posts the roll with its segment before the cast and the table's rows never reach faces 3 and 5", async () => {
    const r = await run(6, [near]);
    expect(posted(r)).toMatch(/segment <strong>6<\/strong>/);
    expect(posted(r)).toMatch(/Enfeeble/);
  });
});

describe.skipIf(!PACK)("a degree face the table cannot resolve stays a GM card with the reason (#3685, #3705)", () => {
  const near = mkCreature("near", 3);
  it("no row for the spell: null, the plain-words reason, the GM line, no cast, the proxy discarded", async () => {
    const r = await run(1, [near], { table: TABLE().filter((x) => x.name !== "Sleep") });
    expect(r.res).toBeNull();
    expect(r.reasons.join("|")).toMatch(/Sleep.*no reviewed row/);
    expect(r.core.castSpellEntry).not.toHaveBeenCalled();
    expect(r.p.onDiscard).toHaveBeenCalledTimes(1);
    expect(posted(r)).toMatch(/GM applies the spell/);
  });
  it("a changed spell text (the hash no longer matches): null, 'changed since it was reviewed', no cast; the other faces still run", async () => {
    const docs = docsFromPack();
    docs.Sleep.system.description.value = docs.Sleep.system.description.value.replace("1 minute", "5 minutes");
    const sleep = await run(1, [near], { docs });
    expect(sleep.res).toBeNull();
    expect(sleep.reasons.join("|")).toMatch(/Sleep.*changed since it was reviewed/);
    expect(sleep.core.castSpellEntry).not.toHaveBeenCalled();
    for (const face of [2, 4, 6]) expect((await run(face, [near], { docs })).res, `face ${face}`).toBe(1);
  });
  it("an empty or unloaded table leaves every degree face a card", async () => {
    for (const face of [1, 2, 4, 6]) expect((await run(face, [near], { table: [] })).res, `face ${face}`).toBeNull();
  });
  it("a face whose save disagrees with its row's is refused with a reason (never cast with the wrong save)", async () => {
    const hz = mkHazard();
    const combat = mkCombat([hz, near]);
    const d = mkDeps(2, { docs: docsFromPack() });
    const step = { ...STEP, faces: STEP.faces.map((f) => (f.face === 2 ? { ...f, save: "fortitude" } : f)) };
    expect(await runCastStep(combat, hz, step, { ...d.deps, creatures: [near] })).toBeNull();
    expect(d.reasons.join("|")).toMatch(/Paralyze.*save/);
    expect(d.core.castSpellEntry).not.toHaveBeenCalled();
  });
  it("a face whose area disagrees with its row's (Sleep as a 10-foot burst, Paralyze given a burst) is refused with a reason", async () => {
    const hz = mkHazard();
    const combat = mkCombat([hz, near]);
    for (const [face, areaFeet, name] of [[1, 10, "Sleep"], [2, 5, "Paralyze"]]) {
      const d = mkDeps(face, { docs: docsFromPack() });
      const step = { ...STEP, faces: STEP.faces.map((f) => (f.face === face ? { ...f, areaFeet } : f)) };
      expect(await runCastStep(combat, hz, step, { ...d.deps, creatures: [near] }), name).toBeNull();
      expect(d.reasons.join("|"), name).toMatch(new RegExp(`${name}.*area`));
      expect(d.core.castSpellEntry, name).not.toHaveBeenCalled();
    }
  });
  it("an unwired face (no spell-degree core): null with the resolver-not-wired reason", async () => {
    const r = await run(1, [near], { depsOver: { spellDegreeCore: undefined } });
    expect(r.res).toBeNull();
    expect(r.reasons.join("|")).toMatch(/not wired/);
  });
  it("a cast that throws is null with the reason and the proxy is discarded; a throwing save for one creature is that creature's note, the cast still counts", async () => {
    const boom = await run(1, [near], { coreOver: { castSpellEntry: vi.fn(async () => { throw new Error("boom"); }) } });
    expect(boom.res).toBeNull();
    expect(boom.reasons.join("|")).toMatch(/boom/);
    expect(boom.p.onDiscard).toHaveBeenCalledTimes(1);
    const beside = mkCreature("beside", 4);
    const part = await run(1, [near, beside], { coreOver: { rollSaveWithReactions: vi.fn(async (_c, _x, t) => { if (t.id === "near") throw new Error("no roll"); return "failure"; }) } });
    expect(part.res).toBe(1);
    expect(part.log.applied.map((a) => a.id)).toEqual(["beside"]);
  });
  it("a proxy that does not read DC 24 / attack +14 casts nothing", async () => {
    const hz = mkHazard();
    const combat = mkCombat([hz, near]);
    const d = mkDeps(2, { docs: docsFromPack() });
    const base = d.p.proxyDeps.createActor;
    d.p.proxyDeps.createActor = (data) => { const a = base(data); a.spellcasting.contents[0].statistic.dc.value = 20; return a; };
    expect(await runCastStep(combat, hz, STEP, { ...d.deps, creatures: [near] })).toBeNull();
    expect(d.core.castSpellEntry).not.toHaveBeenCalled();
  });
});

describe.skipIf(!PACK)("faces 3 and 5 are unchanged (#3685)", () => {
  const near = mkCreature("near", 3);
  it("Lightning Bolt and Caustic Blast still go through the area resolver and never touch the spell-degree core", async () => {
    for (const face of [3, 5]) {
      const r = await run(face, [near]);
      expect(r.res, `face ${face}`).toBe(1);
      expect(r.area, `face ${face}`).toHaveBeenCalledTimes(1);
      expect(r.core.castSpellEntry, `face ${face}`).not.toHaveBeenCalled();
    }
  });
});

describe("a gmCard face's card text (#3685)", () => {
  it("still says the GM applies the spell, and now names the table the row would live in", async () => {
    const hz = mkHazard();
    const near = mkCreature("near", 3);
    const combat = mkCombat([hz, near]);
    const d = mkDeps(2, {});
    const step = { ...STEP, faces: STEP.faces.map((f) => (f.face === 2 ? { face: 2, name: "Paralyze", spellUuid: f.spellUuid, kind: "gmCard" } : f)) };
    expect(await runCastStep(combat, hz, step, { ...d.deps, creatures: [near] })).toBeNull();
    expect(d.reasons).toEqual(["that face is a GM-cast spell"]);
    const html = posted(d);
    expect(html).toMatch(/GM applies the spell/);
    expect(html).toMatch(/data\/spell-degree-rows\.json/);
    expect(html).toMatch(new RegExp(`#${GM_SPELL_TICKET}`));
    expect(GM_SPELL_TICKET).toBe(3685);
  });
});

describe.skipIf(!PACK)("through the real hazardTurn path (#3685)", () => {
  function setup(roll, over = {}) {
    const hz = mkHazard();
    const near = mkCreature("near", 3);
    const combat = mkCombat([hz, near, mkCreature("far", 9)]);
    hz.combat = combat;
    const d = mkDeps(roll, { docs: docsFromPack(), ...over });
    return { hz, combat, ...d };
  }
  it("a degree face runs the cast, posts the card and ends the turn with no GM whisper", async () => {
    const { hz, combat, deps, core } = setup(4);
    const out = await hazardTurn(combat, hz, { ...deps, table: [{ ...ROUTINE, descriptionHash: descriptionHash(hz.actor.system.details.routine) }] });
    expect(out).toEqual({ ran: true });
    expect(core.castSpellEntry).toHaveBeenCalledTimes(1);
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
    expect(deps.whisper).not.toHaveBeenCalled();
  });
  it("a changed spell text leaves face 1 a GM card whose reason names the spell; the turn is left to the GM", async () => {
    const docs = docsFromPack();
    docs.Sleep.system.description.value += "<p>changed</p>";
    const { hz, combat, deps, core } = setup(1, { docs });
    const out = await hazardTurn(combat, hz, { ...deps, table: [{ ...ROUTINE, descriptionHash: descriptionHash(hz.actor.system.details.routine) }] });
    expect(out).toEqual({ ran: false, reason: "castRefused" });
    expect(core.castSpellEntry).not.toHaveBeenCalled();
    expect(deps.whisper.mock.calls[0][0]).toMatch(/Sleep.*changed since it was reviewed/);
    expect(deps.endTurn).not.toHaveBeenCalled();
  });
  it("with no spell-degree core wired the whole row stays a GM card with no roll", async () => {
    const { hz, combat, deps } = setup(1, { depsOver: { spellDegreeCore: null } });
    const out = await hazardTurn(combat, hz, { ...deps, table: [{ ...ROUTINE, descriptionHash: descriptionHash(hz.actor.system.details.routine) }] });
    expect(out.ran).toBe(false);
    expect(deps.rollD6).not.toHaveBeenCalled();
  });
});

// #2728 PR 5: the ONE predicate that skips a line, a single-line `import { ... } from "./combat-..."` or `export { ... } from "./combat-..."` statement.
const MODULE_LIST_STATEMENT = /^(import|export) \{[^}]*\} from "\.\/combat-/;
describe("the SPELL_DEGREE_CORE line filter skips only module list statements (#2728 PR 5)", () => {
  it("skips an import-back and a re-export statement", () => {
    expect(MODULE_LIST_STATEMENT.test('import { SPELL_DEGREE_CORE } from "./combat-spell-executors.mjs";')).toBe(true);
    expect(MODULE_LIST_STATEMENT.test('export { WALL_OF_FIRE_CORE, SPELL_DEGREE_CORE } from "./combat-spell-executors.mjs";')).toBe(true);
  });
  it("still sees the same words anywhere else (a call, a declaration, an indented line, a non-combat module)", () => {
    for (const l of [
      "  const routed = await castDebuffViaDegreeRow(SPELL_DEGREE_CORE, combatant, target);",
      "export const SPELL_DEGREE_CORE = Object.freeze({ castSpellEntry });",
      '  import { SPELL_DEGREE_CORE } from "./combat-x.mjs";',
      'import { SPELL_DEGREE_CORE } from "./other.mjs";',
      "const x = { SPELL_DEGREE_CORE }; // export { SPELL_DEGREE_CORE } from \"./combat-x.mjs\"",
    ]) expect(MODULE_LIST_STATEMENT.test(l), l).toBe(false);
  });
});

describe("the core and its wiring (#3685)", () => {
  const src = (f) => readScriptText(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("SPELL_DEGREE_CORE is one frozen object of the members the cast needs (#3988: with markHeld and heldMarker), and the combat core holds no logic for it", () => {
    expect(Object.isFrozen(SPELL_DEGREE_CORE)).toBe(true);
    expect(Object.keys(SPELL_DEGREE_CORE).sort()).toEqual(["applyDegree", "castSpellEntry", "getImmunityUntil", "heldMarker", "markHeld", "rollSaveWithReactions"]);
    for (const v of Object.values(SPELL_DEGREE_CORE)) expect(typeof v).toBe("function");
    const lines = src("dungeon-combat.mjs").split("\n").filter((l) => /SPELL_DEGREE_CORE/.test(l) && !MODULE_LIST_STATEMENT.test(l)); // #2728 PR 5: not the core's import-back / re-export statements
    expect(lines).toEqual([
      // #2728 PR 6: the declaration (combat-spell-executors.mjs) now precedes the one call (combat-strike-reactions.mjs) in the concatenated series text
      "export const SPELL_DEGREE_CORE = Object.freeze({ castSpellEntry, rollSaveWithReactions, applyDegree: applyNpcAbilityDegree, getImmunityUntil: getNpcAbilityImmunityUntil, markHeld: (victim, marker) => (victim.token?.document ?? victim.token)?.setFlag?.(MODULE_ID, SOLIDIFY_MARKER, marker), heldMarker: (victim) => (victim.token?.document ?? victim.token)?.getFlag?.(MODULE_ID, SOLIDIFY_MARKER) ?? null }); // #3988: the Escape marker of a row\'s hold; #3685: the core collaborators spell-degree-cast.mjs gets (it never imports this file, #2388)",
      "  const routed = await castDebuffViaDegreeRow(SPELL_DEGREE_CORE, combatant, target, spellId, entryId, { save }); // #3900: a spell with a reviewed row casts through it", // #3900: the one place an NPC caster's debuff cast hands the core over
    ]);
    expect(src("dungeon-combat.mjs")).not.toMatch(/^import .*spell-degree-(cast|rows)/m);
  });
  it("module.mjs hands the core over beside the area resolver and loads the table at ready; the runtime passes it to hazardTurn", () => {
    const m = src("module.mjs");
    expect(m).toMatch(/SPELL_DEGREE_CORE, \/\/ #3685/);
    expect(m).toMatch(/setHazardCastCore\(\{ castAreaSpellAndApplySaves, spellDegreeCore: SPELL_DEGREE_CORE \}\)/);
    expect(m).toMatch(/import \{ loadSpellDegreeTable \} from "\.\/spell-degree-cast\.mjs";/);
    expect(m).toMatch(/Hooks\.once\("ready", \(\) => loadSpellDegreeTable\(\)\);/);
    const r = src("hazard-turn-runtime.mjs");
    expect(r).toMatch(/castCore,[^\n]*\n\s*rollD6: rollD6Roll,/);
    expect(r).toMatch(/spellDegreeCore: castCore\?\.spellDegreeCore,/);
  });
  it("hazard-routine-cast.mjs imports the cast module and never the combat core", () => {
    expect(src("hazard-routine-cast.mjs")).toMatch(/from "\.\/spell-degree-cast\.mjs";/);
    expect(src("hazard-routine-cast.mjs")).not.toMatch(/^import .*dungeon-combat/m);
  });
});
