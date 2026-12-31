import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { hazardTurn, routineFor, validateRoutineTable } from "../scripts/hazard-turn.mjs";
import { validateCastStep, castStepsUnwired, nearestCreature, runCastStep, rollD6Roll } from "../scripts/hazard-routine-cast.mjs";
import { proxyNumbers } from "../scripts/hazard-cast.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3449 capability F: the castSpell step (the Wheel of Misery). Live shapes: a hazard actor is `type: "hazard"` with `system.details.routine`
// HTML read by the module's own flags through getFlag; a combatant's token is a TokenDocument (numeric x/y in PIXELS, width/height in squares);
// combat.combatants and scene.tokens are Collections (`.contents`); a spell resolver reads `combatant.actor.spellcasting.contents[].id` and
// `.spells.contents[].id`. The proxy is the real buildProxyCaster over a fake unpersisted actor class (pf2e's own prepareData is live-only).
const ROUTINE = JSON.parse(readFileSync(new URL("../data/hazard-routines.json", import.meta.url), "utf8")).entries.find((e) => e.name === "Wheel Of Misery");
const STEP = ROUTINE?.steps?.[0];
const GRID = 100;

const hazardActor = () => ({ id: "a-wheel", name: "Wheel Of Misery", type: "hazard", system: { details: { isComplex: true, routine: PACK_ROUTINE() } }, getFlag: () => undefined });
function PACK_ROUTINE() {
  const { packsDir } = resolvePf2eDataDir();
  return checkPf2eDataDir().ok ? JSON.parse(readFileSync(`${packsDir}/hazards/wheel-of-misery.json`, "utf8")).system.details.routine : "<p>pack text unavailable</p>";
}
const mkToken = (id, x, y, w = 1, h = 1) => ({ id, x, y, width: w, height: h, update: vi.fn() });
const mkHazard = () => ({ id: "hz", name: "Wheel Of Misery", actor: hazardActor(), token: mkToken("tok-hz", 0, 0), isDefeated: false, getFlag: (s, k) => (s === "pf2e-dungeon-crawl" && k === "hazardCombatant" ? true : undefined) });
const mkCreature = (id, sq, sqY = 0) => ({ id, name: id, actor: { id: `a-${id}`, type: "npc" }, token: mkToken(`tok-${id}`, sq * GRID, sqY * GRID), isDefeated: false, getFlag: () => undefined });
const mkCombat = (list) => ({ id: "cb", scene: { id: "sc", grid: { size: GRID, distance: 5 } }, combatants: { contents: list } });

/** The fake unpersisted npc pf2e prepares: entry statistic from the stored spelldc, the spell by id. */
function fakeActor(created) {
  return (data) => {
    const entries = data.items.filter((i) => i.type === "spellcastingEntry").map((e) => ({
      id: e._id,
      spells: { contents: data.items.filter((i) => i.type === "spell" && i.system.location.value === e._id).map((s) => ({ id: s._id, name: s.name, rank: s.system.location.heightenedLevel })) },
      statistic: { dc: { value: e.system.spelldc.dc }, check: { mod: e.system.spelldc.value } },
    }));
    const a = { type: data.type, name: data.name, spellcasting: { contents: entries } };
    created.push(a);
    return a;
  };
}
const SPELLS = { o4lRVTwSxnOOn5vl: "Sleep", DCQHaLrYXMI37dvW: "Paralyze", "9AAkVUCwF6WVNNY2": "Lightning Bolt", VosLNn2M8S7JH67D: "Blindness", thAHF1zxNplLCJPO: "Caustic Blast", J7Y7tl0bbdz7TcCc: "Enfeeble" };
function proxyDeps(over = {}) {
  const created = [];
  const onDiscard = vi.fn();
  let n = 0;
  return { created, onDiscard, proxyDeps: { getSpell: async (uuid) => { const name = SPELLS[uuid.split(".").pop()]; return name ? { _id: uuid.split(".").pop(), name, type: "spell", system: { level: { value: 1 }, location: { value: null } }, flags: {} } : null; }, createActor: fakeActor(created), randomID: () => `id${++n}`, onDiscard, ...over } };
}

function mkDeps(roll, over = {}) {
  const p = proxyDeps();
  const calls = [];
  const rec = (kind) => vi.fn(async (pc, ...rest) => { const e = pc.actor.spellcasting.contents[0]; calls.push({ kind, pc, rest, numbers: proxyNumbers({ actor: pc.actor, entryId: e.id }), spell: e.spells.contents[0] }); return [{ targetId: "x", outcome: "failure" }]; });
  const castCore = { castAreaSpellAndApplySaves: rec("area") };
  // #3685: the degree faces (1, 2, 4, 6) need the spell-degree core and a reviewed row; this file's table is empty, so they stay GM cards (tests/hazard-routine-cast-degree.test.mjs runs them).
  const spellDegreeCore = { castSpellEntry: vi.fn(async () => {}), rollSaveWithReactions: vi.fn(async () => "failure"), applyDegree: vi.fn(async () => "applied"), getImmunityUntil: vi.fn(() => 0) };
  return { calls, p, spellDegreeCore, deps: { castCore, spellDegreeCore, spellDegreeTable: [], rollD6: vi.fn(async () => roll), post: vi.fn(), whisper: vi.fn(), gmActive: () => true, endTurn: vi.fn(async () => {}), trigger: vi.fn(), proxyDeps: p.proxyDeps, ...over } };
}

describe("the shipped Wheel Of Misery row", () => {
  it("is a one-step castSpell row pinned to the pack's routine text", () => {
    expect(ROUTINE).toBeTruthy();
    expect(ROUTINE.steps).toHaveLength(1);
    expect(STEP).toMatchObject({ action: "castSpell", table: "d6", rank: 3, dc: 24, attack: 14, rangeFeet: 100, tradition: "arcane" });
    expect(STEP.faces.map((f) => f.face)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(validateCastStep(STEP)).toEqual([]);
    expect(validateRoutineTable({ entries: [ROUTINE] }).problems).toEqual([]);
  });
  it.skipIf(!checkPf2eDataDir().ok)("matches the live actor text by hash, and each face's spell is the one the pack text names for that face", () => {
    const actor = hazardActor();
    expect(routineFor(actor, [ROUTINE])).toBe(ROUTINE);
    expect(ROUTINE.descriptionHash).toBe(descriptionHash(actor.system.details.routine));
    const lines = [...actor.system.details.routine.matchAll(/<strong>(\d)<\/strong> @UUID\[Compendium\.pf2e\.spells-srd\.Item\.([^\]]+)\]/g)].map((m) => [Number(m[1]), m[2]]);
    expect(lines).toHaveLength(6);
    for (const [face, name] of lines) {
      const f = STEP.faces.find((x) => x.face === face);
      expect(f.name).toBe(name);
      expect(SPELLS[f.spellUuid.split(".").pop()]).toBe(name);
    }
    expect(actor.system.details.routine).toMatch(/Lightning Bolt\] \(100-foot line\)/);
  });
  it("a changed routine text matches no row", () => {
    const changed = { ...hazardActor(), system: { details: { routine: "<p>changed</p>" } } };
    expect(routineFor(changed, [ROUTINE])).toBeNull();
  });
});

describe("validateCastStep", () => {
  it("rejects a face table that is not six distinct faces 1-6", () => {
    const faces = STEP.faces;
    expect(validateCastStep({ ...STEP, faces: faces.slice(0, 5) }).join("|")).toMatch(/six/);
    expect(validateCastStep({ ...STEP, faces: [...faces.slice(0, 5), { ...faces[0] }] }).join("|")).toMatch(/distinct|1-6/);
    expect(validateCastStep({ ...STEP, faces: faces.map((f, i) => (i === 5 ? { ...f, face: 7 } : f)) }).join("|")).toMatch(/1-6/);
    expect(validateCastStep({ ...STEP, faces: "x" }).join("|")).toMatch(/faces/);
  });
  it("rejects a bad table, kind, save, uuid and number", () => {
    expect(validateCastStep({ ...STEP, table: "d8" }).join("|")).toMatch(/table/);
    expect(validateCastStep({ ...STEP, faces: STEP.faces.map((f, i) => (i === 2 ? { ...f, kind: "cone" } : f)) }).join("|")).toMatch(/kind/);
    expect(validateCastStep({ ...STEP, faces: STEP.faces.map((f, i) => (i === 2 ? { ...f, save: "luck" } : f)) }).join("|")).toMatch(/save/);
    expect(validateCastStep({ ...STEP, faces: STEP.faces.map((f, i) => (i === 2 ? { ...f, spellUuid: "x" } : f)) }).join("|")).toMatch(/spellUuid/);
    for (const k of ["rank", "dc", "attack", "rangeFeet"]) expect(validateCastStep({ ...STEP, [k]: 0 }).join("|"), k).toMatch(new RegExp(k));
    expect(validateCastStep(null)).not.toEqual([]);
  });
  it("a bad cast row is dropped by the routine table with the step index", () => {
    const bad = { ...ROUTINE, steps: [{ ...STEP, table: "d8" }] };
    const { entries, problems } = validateRoutineTable({ entries: [bad] });
    expect(entries).toEqual([]);
    expect(problems.join("|")).toMatch(/steps\[0\].*table/);
  });
});

describe("nearestCreature", () => {
  it("measures the gap between token footprints and keeps list order on a tie", () => {
    const hz = mkHazard();
    const big = { ...mkCreature("big", 3), token: mkToken("tb", 3 * GRID, 0, 2, 2) };
    expect(nearestCreature([mkCreature("far", 6), big, mkCreature("near", 2, 1)], hz.token, GRID)?.id).toBe("near");
    expect(nearestCreature([mkCreature("a", 3), mkCreature("b", 3, 0)], hz.token, GRID)?.id).toBe("a");
  });
  it("is null with no creature or an unreadable token", () => {
    expect(nearestCreature([], mkHazard().token, GRID)).toBeNull();
    expect(nearestCreature([mkCreature("a", 3)], { id: "t" }, GRID)).toBeNull();
  });
});

describe("runCastStep, one face at a time", () => {
  const near = mkCreature("near", 3);
  const far = mkCreature("far", 9);
  const beside = mkCreature("beside", 4); // adjacent to near
  const behind = mkCreature("behind", 8); // on the line through near, 8 squares out
  const off = mkCreature("off", 6, 3);
  async function run(face, creatures = [far, near], over = {}) {
    const hz = mkHazard();
    const combat = mkCombat([hz, ...creatures]);
    hz.combat = combat;
    const d = mkDeps(face, over);
    const res = await runCastStep(combat, hz, STEP, { ...d.deps, creatures });
    return { res, hz, combat, ...d };
  }
  it("face 3 (Lightning Bolt) casts a 100-foot line through the nearest creature at DC 24 attack 14 rank 3", async () => {
    const { res, calls, hz, combat } = await run(3, [far, near, behind, off, beside]);
    expect(res).toBe(1);
    expect(calls).toHaveLength(1);
    const c = calls[0];
    expect(c.kind).toBe("area");
    expect(c.pc.actor.name).toBe("Wheel Of Misery");
    expect(c.pc.token).toBe(hz.token);
    expect(c.pc.combat).toBe(combat);
    expect(c.pc.id).toBe(hz.id);
    expect(c.numbers).toEqual({ dc: 24, attack: 14 });
    expect(c.spell).toMatchObject({ name: "Lightning Bolt", rank: 3 });
    const [targets, spellId, entryId, save, areaCtx] = c.rest;
    expect(targets.map((t) => t.id).sort()).toEqual(["behind", "beside", "far", "near"]);
    expect(save).toBe("reflex");
    expect(areaCtx).toEqual({ centerType: "combatant", centerId: "near" });
    expect(spellId).toBe(c.spell.id);
    expect(entryId).toBeTruthy();
    expect(combat.combatants.contents.map((x) => x.id)).not.toContain(c.pc.actor.id);
  });
  it("face 3's line stops at 100 feet: a creature 21 squares out is not hit", async () => {
    const out = mkCreature("out", 21);
    const { calls } = await run(3, [near, out]);
    expect(calls[0].rest[0].map((t) => t.id)).toEqual(["near"]);
  });
  it("face 5 (Caustic Blast) bursts on the nearest creature and catches the creatures beside it, a reflex save at rank 3", async () => {
    const two = mkCreature("two", 5); // one square clear of the nearest creature: outside a 5-foot burst
    const { res, calls } = await run(5, [far, near, beside, off, two]);
    expect(res).toBe(1);
    expect(calls[0].numbers).toEqual({ dc: 24, attack: 14 });
    expect(calls[0].spell).toMatchObject({ name: "Caustic Blast", rank: 3 });
    expect(calls[0].rest[0].map((t) => t.id).sort()).toEqual(["beside", "near"]);
    expect(calls[0].rest[3]).toBe("reflex");
    expect(calls[0].rest[4]).toEqual({ centerType: "combatant", centerId: "near" });
  });
  for (const [face, name] of [[1, "Sleep"], [2, "Paralyze"], [4, "Blindness"], [6, "Enfeeble"]]) {
    it(`face ${face} (${name}) with no reviewed row for it: nothing is cast or applied, the roll is shown and the routine stays a GM card`, async () => {
      const { res, calls, spellDegreeCore } = await run(face);
      expect(res).toBeNull();
      expect(calls).toHaveLength(0);
      expect(spellDegreeCore.castSpellEntry).not.toHaveBeenCalled();
      expect(spellDegreeCore.applyDegree).not.toHaveBeenCalled();
    });
  }
  it("the card shows the roll and the segment", async () => {
    const { deps } = await run(3);
    const html = deps.post.mock.calls.map((c) => c[0]).join("");
    expect(html).toMatch(/1d6/);
    expect(html).toMatch(/\b3\b/);
    expect(html).toMatch(/Lightning Bolt/);
    expect(html).toMatch(/Wheel Of Misery/);
  });
  it("a gm face's card says the roll and the spell, and that the GM casts it", async () => {
    const { deps } = await run(2);
    const html = deps.post.mock.calls.map((c) => c[0]).join("");
    expect(html).toMatch(/Paralyze/);
    expect(html).toMatch(/GM applies the spell/);
    expect(html).toMatch(/#3685/);
  });
  it("the proxy is discarded after a success", async () => {
    const { p } = await run(5, [near]);
    expect(p.created).toHaveLength(1);
    expect(p.onDiscard).toHaveBeenCalledTimes(1);
  });
  it("the proxy is discarded when the resolver throws, and the step is null with nothing applied", async () => {
    const throwing = { castAreaSpellAndApplySaves: vi.fn(async () => { throw new Error("boom"); }) };
    const { res, p } = await run(5, [near], { castCore: throwing });
    expect(res).toBeNull();
    expect(p.onDiscard).toHaveBeenCalledTimes(1);
  });
  it("the proxy is discarded when the resolver refuses (null)", async () => {
    const refusing = { castAreaSpellAndApplySaves: vi.fn(async () => null) };
    const { res, p } = await run(5, [near], { castCore: refusing });
    expect(res).toBeNull();
    expect(p.onDiscard).toHaveBeenCalledTimes(1);
  });
  it("a proxy that exposes other numbers than DC 24 / attack 14 is refused before any resolver runs", async () => {
    const wrong = proxyDeps();
    const base = wrong.proxyDeps.createActor;
    wrong.proxyDeps.createActor = (data) => { const a = base(data); a.spellcasting.contents[0].statistic.dc.value = 20; return a; };
    const { res, calls } = await run(5, [near], { proxyDeps: wrong.proxyDeps });
    expect(res).toBeNull();
    expect(calls).toHaveLength(0);
    expect(wrong.onDiscard).toHaveBeenCalledTimes(1);
  });
  it("no creature, a creature out of 100 feet, a missing spell, a null proxy and a bad roll all return null with nothing applied", async () => {
    const out = mkCreature("out", 25);
    for (const [label, creatures, over, roll] of [
      ["no creature", [], {}, 5],
      ["out of range", [out], {}, 5],
      ["missing spell", [near], { proxyDeps: { ...proxyDeps().proxyDeps, getSpell: async () => null } }, 5],
      ["null proxy", [near], { proxyDeps: { ...proxyDeps().proxyDeps, createActor: () => null } }, 5],
      ["bad roll", [near], {}, 7],
    ]) {
      const { res, calls } = await run(roll, creatures, over);
      expect(res, label).toBeNull();
      expect(calls, label).toHaveLength(0);
    }
  });
  it("a throwing d6 roller returns null", async () => {
    const { res } = await run(5, [near], { rollD6: async () => { throw new Error("x"); } });
    expect(res).toBeNull();
  });
});

describe("castStepsUnwired", () => {
  const row = { steps: [STEP] };
  it("is unwired without the cast core, the roller or the proxy's Foundry classes", () => {
    const degree = { castSpellEntry() {}, rollSaveWithReactions() {}, applyDegree() {}, getImmunityUntil() {} }; // #3685: the Wheel's degree faces need it too
    expect(castStepsUnwired(row, { castCore: { castAreaSpellAndApplySaves() {} }, rollD6() {}, spellDegreeCore: degree })).toBe(false);
    expect(castStepsUnwired(row, { castCore: { castAreaSpellAndApplySaves() {} }, rollD6() {} })).toBe(true);
    expect(castStepsUnwired(row, { rollD6() {}, spellDegreeCore: degree })).toBe(true);
    expect(castStepsUnwired(row, { castCore: {}, rollD6() {}, spellDegreeCore: degree })).toBe(true);
    expect(castStepsUnwired(row, { castCore: { castAreaSpellAndApplySaves() {} }, spellDegreeCore: degree })).toBe(true);
    expect(castStepsUnwired({ steps: [{ action: "trigger", targets: "allCreatures" }] }, {})).toBe(false);
  });
});

describe.skipIf(!checkPf2eDataDir().ok)("through the real hazardTurn / runRoutine path (the pack text pins the row)", () => {
  function setup(roll, over = {}) {
    const hz = mkHazard();
    const near = mkCreature("near", 3);
    const combat = mkCombat([hz, near, mkCreature("far", 9)]);
    const d = mkDeps(roll, over);
    return { hz, combat, ...d };
  }
  it("a face the module resolves runs the cast, posts the card and ends the turn", async () => {
    const { hz, combat, deps, calls } = setup(5);
    const out = await hazardTurn(combat, hz, { ...deps, table: [ROUTINE] });
    expect(out).toEqual({ ran: true });
    expect(calls).toHaveLength(1);
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
    expect(deps.whisper).not.toHaveBeenCalled();
  });
  it("a gm face leaves a GM card with the routine text and nothing applied, the roll still shown", async () => {
    const { hz, combat, deps, calls } = setup(1);
    const out = await hazardTurn(combat, hz, { ...deps, table: [ROUTINE] });
    expect(out).toEqual({ ran: false, reason: "castRefused" });
    expect(calls).toHaveLength(0);
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(deps.whisper.mock.calls[0][0]).toMatch(/Routine/);
    expect(deps.post.mock.calls.map((c) => c[0]).join("")).toMatch(/Sleep/);
    expect(deps.endTurn).not.toHaveBeenCalled();
  });
  it("with no cast core wired the row stays a GM card without a roll", async () => {
    const { hz, combat, deps } = setup(5, { castCore: null });
    const out = await hazardTurn(combat, hz, { ...deps, table: [ROUTINE] });
    expect(out.ran).toBe(false);
    expect(deps.rollD6).not.toHaveBeenCalled();
    expect(deps.whisper).toHaveBeenCalledTimes(1);
  });
  it("no creature in the combat: a GM card, no roll, nothing applied", async () => {
    const hz = mkHazard();
    const combat = mkCombat([hz]);
    const d = mkDeps(5);
    const out = await hazardTurn(combat, hz, { ...d.deps, table: [ROUTINE] });
    expect(out.ran).toBe(false);
    expect(d.calls).toHaveLength(0);
    expect(d.deps.rollD6).not.toHaveBeenCalled();
  });
});

// #4431: a troop is ONE combatant on several segment tokens; the Wheel's burst catches each segment inside it and each saves by itself.
// Live shape (tests/troop-area-spell-per-segment.test.mjs): combatant.tokens = [lead, lead, other], `system.traits.value` an Array holding "troop".
function mkTroop(id, lead, other) {
  const seg = (suffix, [gx, gy]) => ({ ...mkToken(`tok-${id}-${suffix}`, gx * GRID, gy * GRID), actor: { id: `a-${id}-${suffix}`, type: "npc", system: { traits: { value: ["troop"] }, attributes: { hp: { value: 50, max: 50 } } } } });
  const t1 = seg("1", lead);
  const t2 = seg("2", other);
  const c = { id, name: id, actor: t1.actor, token: t1, isDefeated: false, getFlag: () => undefined };
  Object.defineProperty(c, "tokens", { get: () => [t1, t1, t2], configurable: true });
  return c;
}
describe.skipIf(!checkPf2eDataDir().ok)("the Wheel's burst catches each troop segment separately (#4431)", () => {
  const run = async (list) => {
    const hz = mkHazard();
    const combat = mkCombat([hz, ...list]);
    const d = mkDeps(5);
    await hazardTurn(combat, hz, { ...d.deps, table: [ROUTINE] });
    return d.calls;
  };
  it("two segments inside the 5-foot burst are two targets (each segment's own view), not the one combatant", async () => {
    const troop = mkTroop("troop", [3, 0], [3, 1]); // lead is the nearest; the other segment is beside it
    const calls = await run([troop, mkCreature("far", 9)]);
    expect(calls).toHaveLength(1);
    expect(calls[0].rest[0].map((t) => `${t.id}:${t.token.id}`).sort()).toEqual(["troop:tok-troop-1", "troop:tok-troop-2"]);
  });
  it("a segment alone is nearest: the burst is centred on it and the far lead is not hit", async () => {
    const troop = mkTroop("troop", [9, 9], [2, 0]);
    const calls = await run([troop]);
    expect(calls[0].rest[0].map((t) => t.token.id)).toEqual(["tok-troop-2"]);
  });
  it("a plain creature is still the plain combatant (no view)", async () => {
    const near = mkCreature("near", 3);
    const calls = await run([near]);
    expect(calls[0].rest[0]).toEqual([near]);
  });
});

describe("rollD6Roll", () => {
  it("rolls and posts a 1d6 and resolves to its total", async () => {
    const saved = globalThis.Roll;
    const toMessage = vi.fn();
    globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 4; } toMessage(m) { toMessage(m); } };
    try {
      expect(await rollD6Roll()).toBe(4);
      expect(toMessage).toHaveBeenCalledTimes(1);
    } finally { globalThis.Roll = saved; }
  });
});

// The cast core is handed over once at load, like the save core (dungeon-combat.mjs is frozen, #2388).
describe("hazard cast core wiring (#3449)", () => {
  const src = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  it("module.mjs hands the area resolver over once and the runtime passes it, with the d6 roller, to hazardTurn", () => {
    expect(src("module.mjs")).toMatch(/import \{ setHazardCastCore \} from "\.\/hazard-turn-runtime\.mjs";/);
    expect(src("module.mjs")).toMatch(/setHazardCastCore\(\{ castAreaSpellAndApplySaves, spellDegreeCore: SPELL_DEGREE_CORE \}\)/);
    expect(src("hazard-turn-runtime.mjs")).toMatch(/castCore,[^\n]*\n\s*rollD6: rollD6Roll,/);
  });
  it("no hazard cast file imports the combat core", () => {
    for (const f of ["hazard-routine-cast.mjs", "hazard-cast.mjs"]) expect(src(f)).not.toMatch(/^import .*dungeon-combat/m);
  });
});
