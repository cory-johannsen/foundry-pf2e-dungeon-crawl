import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { castSpellDegreeRow } from "../scripts/spell-degree-cast.mjs";
import { ENDED_BY_CORE } from "../scripts/dungeon-combat.mjs";
import { getNpcAbilityImmunityUntil, mistMarkerOf, freeFromMist } from "../scripts/combat-leaves.mjs";
import { escapeMistCandidates, executeEscapeMist, SOLIDIFY_MARKER } from "../scripts/area-move.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #3988: a degree row's `hold` ({ condition, subject }) writes the Escape marker (Solidify Mist's token flag, no zone Region) for a target that REALLY
// gained the condition, so the existing Escape (escapeMistCandidates / executeEscapeMist / freeFromMist) is offered with the cast's own spell DC.
// Live shapes: an NPC caster with a spellcasting entry; an UNLINKED NPC target whose combatant.token is a TokenDocument (flags on the document); a
// condition is an item with a numeric `value`; the marker is read back by the real mistMarkerOf and freed by the real freeFromMist.
const ROW = () => JSON.parse(readFileSync(new URL("../data/spell-degree-rows.json", import.meta.url), "utf8")).entries.find((e) => e.name === "Ranage's Circle");
const MODULE_ID = "pf2e-dungeon-crawl";
const DC = 31;
const quiet = () => { vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); };

function creature(id, { conditions = [], marker = null, increaseThrows = false } = {}) {
  const items = conditions.map((c, i) => ({ id: `${id}-c${i}`, type: "condition", slug: c.slug, value: c.value ?? null, system: { slug: c.slug, value: { value: c.value ?? null } } }));
  const flags = marker ? { [SOLIDIFY_MARKER]: marker } : {};
  const doc = {
    id: `tok-${id}`, isToken: true,
    getFlag: vi.fn((scope, key) => (scope === MODULE_ID ? flags[key] : undefined)),
    setFlag: vi.fn(async (scope, key, value) => { flags[key] = value; }),
    unsetFlag: vi.fn(async (scope, key) => { delete flags[key]; }),
  };
  const actor = {
    id: `a-${id}`, name: id, type: "npc", uuid: `Actor.a-${id}`, itemTypes: { condition: items, effect: [] },
    skills: { athletics: { mod: 5 }, acrobatics: { mod: 3 } },
    getCondition: (slug) => items.find((i) => i.slug === slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value } = {}) => {
      if (increaseThrows) throw new Error("immune");
      const had = items.find((i) => i.slug === slug);
      if (had) { had.value = (had.value ?? 0) + (value ?? 1); return had; }
      const made = { id: `${id}-${slug}`, type: "condition", slug, value: value ?? null, system: { slug, value: { value: value ?? null } } };
      items.push(made);
      return made;
    }),
    decreaseCondition: vi.fn(async (slug) => { const i = items.findIndex((c) => c.slug === slug); if (i >= 0) items.splice(i, 1); }),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => ({ id: `${id}-fx${i}`, ...d }))),
    saves: { fortitude: { slug: "fortitude" } },
  };
  return { id, name: id, actor, token: doc, flags, isDefeated: false, getFlag: () => undefined };
}

function board(targets, { outcome = "failure", withMarkHeld = true } = {}) {
  const caster = { id: "caster", name: "Mage", actor: { id: "a-caster", name: "Mage", type: "npc", uuid: "Actor.a-caster", img: "x.webp", spellcasting: { contents: [] } }, token: { id: "tok-caster" }, isDefeated: false, getFlag: () => undefined };
  const combat = { id: "cb", round: 3, turn: 1, scene: { id: "sc", grid: { size: 100, distance: 5 } }, combatants: [caster, ...targets], turns: [caster, ...targets], getFlag: () => undefined, setFlag: vi.fn(async () => {}) };
  caster.combat = combat;
  const entry = { id: "entry1", tradition: "arcane", statistic: { dc: { value: DC }, check: { mod: 22 } }, spells: { contents: [{ id: "spell1", name: "Ranage's Circle", rank: 4, system: { traits: { value: [] } } }] } };
  caster.actor.spellcasting.contents.push(entry);
  const core = {
    castSpellEntry: vi.fn(async () => {}),
    rollSaveWithReactions: vi.fn(async (_c, _caster, target) => (typeof outcome === "function" ? outcome(target) : outcome)),
    applyDegree: ENDED_BY_CORE.applyDegree,
    getImmunityUntil: getNpcAbilityImmunityUntil,
    ...(withMarkHeld ? { markHeld: (victim, marker) => (victim.token?.document ?? victim.token)?.setFlag?.(MODULE_ID, SOLIDIFY_MARKER, marker), heldMarker: (victim) => (victim.token?.document ?? victim.token)?.getFlag?.(MODULE_ID, SOLIDIFY_MARKER) ?? null } : {}),
  };
  const out = { caster, combat, core, post: vi.fn(), whisper: vi.fn(), handle: { entryId: "entry1", spellId: "spell1" } };
  out.cast = (row = ROW()) => castSpellDegreeRow(core, caster, targets, out.handle, row, { hazard: caster, post: out.post, whisper: out.whisper, castOptions: { target: targets[0] } });
  return out;
}

const escapeDeps = (combat, outcome) => ({ markerOf: mistMarkerOf, rollSkill: vi.fn(async () => outcome), free: (t) => freeFromMist(combat, t) });
const slugs = (c) => c.actor.itemTypes.condition.map((i) => i.slug).sort();

let savedGame;
beforeEach(() => { savedGame = globalThis.game; globalThis.game = { time: { worldTime: 1000 }, user: { isGM: true } }; quiet(); });
afterEach(() => { globalThis.game = savedGame; vi.restoreAllMocks(); });

describe("#3988: a degree row's hold records the Escape", () => {
  it("a failure writes the marker { escapeDC: the spell DC, sourceId, endsWhen: [escape], subject } (no zone Region) and the target is then offered Escape with that DC", async () => {
    const t = creature("goblin");
    const b = board([t]);
    await b.cast();
    expect(slugs(t)).toEqual(["clumsy", "immobilized"]);
    expect(t.flags[SOLIDIFY_MARKER]).toEqual({ escapeDC: DC, sourceId: "caster", endsWhen: ["escape"], subject: "the stone" });
    expect(typeof mistMarkerOf(t).escapeDC).toBe("number");
    expect(escapeMistCandidates(t, { markerOf: mistMarkerOf })).toEqual([expect.objectContaining({ type: "escapeMist", dc: DC, name: "Escape the stone" })]);
  });
  it("a critical failure writes restrained's marker (the basalt)", async () => {
    const t = creature("goblin");
    await board([t], { outcome: "criticalFailure" }).cast();
    expect(slugs(t)).toEqual(["clumsy", "restrained"]);
    expect(t.flags[SOLIDIFY_MARKER]).toMatchObject({ escapeDC: DC, sourceId: "caster", endsWhen: ["escape"], subject: "the basalt" });
    expect(escapeMistCandidates(t, { markerOf: mistMarkerOf })[0]).toMatchObject({ dc: DC, name: "Escape the basalt" });
  });
  it("a success (clumsy only) and a critical success write no marker", async () => {
    for (const outcome of ["success", "criticalSuccess"]) {
      const t = creature("goblin");
      await board([t], { outcome }).cast();
      expect(t.setFlagCalls ?? t.token.setFlag.mock.calls).toEqual([]);
      expect(escapeMistCandidates(t, { markerOf: mistMarkerOf })).toEqual([]);
    }
  });
  it("a target that did not gain the condition (immune: the condition throws) gets no marker", async () => {
    const t = creature("golem", { increaseThrows: true });
    const b = board([t]);
    await b.cast();
    expect(t.token.setFlag).not.toHaveBeenCalled();
  });
  it("a target already Immobilized (applier says already at least that) gets no marker", async () => {
    const t = creature("goblin", { conditions: [{ slug: "immobilized" }] });
    await board([t]).cast();
    expect(t.token.setFlag).not.toHaveBeenCalled();
  });
  it("a target already held by another marker (Solidify Mist) keeps it: no overwrite, and the GM is told", async () => {
    const mist = { zoneRegionId: "r1", escapeDC: 18, sourceId: "other", endsWhen: ["leavesZone", "escape"] };
    const t = creature("goblin", { marker: mist });
    const b = board([t], { outcome: "criticalFailure" });
    await b.cast();
    expect(t.token.setFlag).not.toHaveBeenCalled();
    expect(t.flags[SOLIDIFY_MARKER]).toEqual(mist);
    expect(b.whisper.mock.calls.flat().join(" ")).toMatch(/already held/i);
  });
  it("a markHeld that throws adds a 'remove by hand' GM note and the cast continues to the next target", async () => {
    const a = creature("a");
    const c = creature("c");
    const b = board([a, c]);
    b.core.markHeld = vi.fn(async (v) => { if (v.id === "a") throw new Error("flag write refused"); return (v.token).setFlag(MODULE_ID, SOLIDIFY_MARKER, { escapeDC: DC }); });
    const res = await b.cast();
    expect(res.results.map((r) => r.targetId)).toEqual(["a", "c"]);
    expect(res.notes.join(" ")).toMatch(/a: .*remove Immobilized by hand/);
    expect(c.flags[SOLIDIFY_MARKER]).toBeDefined();
    expect(console.error).toHaveBeenCalled();
  });
  it("a core without markHeld is the same failure: a note, never a crash", async () => {
    const t = creature("goblin");
    const res = await board([t], { withMarkHeld: false }).cast();
    expect(res.notes.join(" ")).toMatch(/remove Immobilized by hand/);
    expect(slugs(t)).toContain("immobilized");
  });
  it("the whispered gmNote still says it can Escape with the DC, once per target", async () => {
    const t = creature("goblin");
    const b = board([t]);
    await b.cast();
    expect(b.whisper.mock.calls.flat().join(" ")).toContain(`it can Escape from Immobilized with a check against DC ${DC}`);
  });
  it("end to end: an Escape success frees an Immobilized creature (condition removed, marker cleared); a failure keeps both", async () => {
    const t = creature("goblin");
    const b = board([t]);
    await b.cast();
    const kept = await executeEscapeMist(t, escapeDeps(b.combat, "failure"));
    expect(kept).toMatchObject({ performed: true, freed: false });
    expect(slugs(t)).toContain("immobilized");
    expect(t.flags[SOLIDIFY_MARKER]).toBeDefined();
    const deps = escapeDeps(b.combat, "success");
    const freed = await executeEscapeMist(t, deps);
    expect(deps.rollSkill).toHaveBeenCalledWith(t, "athletics", DC);
    expect(freed).toMatchObject({ freed: true, text: expect.stringContaining("the stone") });
    expect(slugs(t)).toEqual(["clumsy"]);
    expect(t.flags[SOLIDIFY_MARKER]).toBeUndefined();
  });
  it("end to end: an Escape success frees a RESTRAINED creature (restrained removed, not left behind); a failure keeps it", async () => {
    const t = creature("goblin");
    const b = board([t], { outcome: "criticalFailure" });
    await b.cast();
    await executeEscapeMist(t, escapeDeps(b.combat, "failure"));
    expect(slugs(t)).toContain("restrained");
    await executeEscapeMist(t, escapeDeps(b.combat, "criticalSuccess"));
    expect(slugs(t)).toEqual(["clumsy"]);
    expect(t.flags[SOLIDIFY_MARKER]).toBeUndefined();
  });
  it("a row without hold behaves as before: no marker, applyDegree gets no hold field", async () => {
    const row = ROW();
    delete row.degrees.failure.hold;
    const t = creature("goblin");
    const b = board([t]);
    const spy = vi.spyOn(b.core, "applyDegree");
    await b.cast(row);
    expect(t.token.setFlag).not.toHaveBeenCalled();
    expect(slugs(t)).toEqual(["clumsy", "immobilized"]);
    expect(spy.mock.calls[0][4]).not.toHaveProperty("hold");
  });
  it("applyDegree is never handed the hold field", async () => {
    const t = creature("goblin");
    const b = board([t]);
    const spy = vi.spyOn(b.core, "applyDegree");
    await b.cast();
    expect(spy.mock.calls[0][4]).not.toHaveProperty("hold");
  });
});

describe("#3988: SPELL_DEGREE_CORE carries markHeld, the same one-liner as BASIC_BURST_CORE, plus heldMarker (the cast-side file cannot import area-move: it would close a cycle)", () => {
  it("source pin", () => {
    const src = readCombatSource();
    const line = src.split("\n").find((l) => l.startsWith("export const SPELL_DEGREE_CORE"));
    expect(line).toContain("markHeld: (victim, marker) => (victim.token?.document ?? victim.token)?.setFlag?.(MODULE_ID, SOLIDIFY_MARKER, marker)");
    expect(line).toContain("heldMarker: (victim) => (victim.token?.document ?? victim.token)?.getFlag?.(MODULE_ID, SOLIDIFY_MARKER) ?? null");
  });
});
