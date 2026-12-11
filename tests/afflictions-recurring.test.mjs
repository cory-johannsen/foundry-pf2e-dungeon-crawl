import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadAfflictionTable, onAfflictionTurn, findAfflictions, MODULE_ID } from "../scripts/afflictions.mjs";

const raw = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const table = loadAfflictionTable(raw, { hashOf: descriptionHash });

function fakeMarker(record, name = "m") {
  const m = {
    id: `id-${record.slug}`, type: "effect", name, flags: { [MODULE_ID]: { affliction: structuredClone(record) } }, system: {},
    update: vi.fn(async (u) => {
      for (const [k, v] of Object.entries(u)) {
        if (k === "name") m.name = v;
        else if (k.startsWith("flags.")) m.flags[MODULE_ID].affliction = structuredClone(v);
      }
    }),
  };
  return m;
}
const baseRecord = (over = {}) => ({
  slug: "numbing-toxin", name: "Numbing Toxin", sourceTokenId: "s", exposedAtRound: 1, pending: false, stage: 1,
  stageStartedAt: 1000, lastSaveAt: 1000, afflictedAt: 1000, appliedConditions: [{ slug: "clumsy", value: 1 }], nextSaveBonus: 0, ...over,
});

function setup(records, { degree = "failure", now = 1006 } = {}) {
  const markers = records.map((r) => fakeMarker(r));
  const actor = {
    name: "Victim", items: markers,
    get itemTypes() { return { effect: actor.items }; },
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.items = actor.items.filter((i) => !ids.includes(i.id)); }),
  };
  const combatant = { name: "Victim", actor, token: {} };
  const log = { applied: [], removed: [], damage: [] };
  const deps = {
    table, hashOf: descriptionHash, worldTime: () => now, round: () => 3,
    rollSave: vi.fn(async () => degree),
    applyCondition: vi.fn(async (_t, c) => { log.applied.push(`${c.slug}${c.value ?? ""}`); return true; }),
    removeCondition: vi.fn(async (_t, s) => { log.removed.push(s); }),
    applyDamage: vi.fn(async (_t, d) => { log.damage.push(d.formula); }),
    post: vi.fn(async () => {}), whisper: vi.fn(async () => {}),
  };
  return { actor, combatant, deps, log, markers };
}
const rec = (m) => m.flags[MODULE_ID].affliction;
const turn = (s) => onAfflictionTurn({ round: 3 }, s.combatant, s.deps);

describe("onAfflictionTurn (#1103)", () => {
  it("a due failure raises the stage by 1 and re-applies the conditions and damage", async () => {
    const s = setup([baseRecord()], { degree: "failure" });
    expect(await turn(s)).toEqual({ rolled: 1, ended: 0 });
    expect(rec(s.markers[0])).toMatchObject({ stage: 2, lastSaveAt: 1006 });
    expect(s.log.removed).toEqual(["clumsy"]);
    expect(s.log.applied).toEqual(["clumsy2"]);
    expect(s.log.damage).toEqual(["1d6"]);
  });

  it("a critical failure raises by 2, clamped at the last stage; a failure at the last stage stays and re-damages", async () => {
    const s = setup([baseRecord({ stage: 2 })], { degree: "criticalFailure" });
    await turn(s);
    expect(rec(s.markers[0]).stage).toBe(3);
    const t = setup([baseRecord({ stage: 3 })], { degree: "failure" });
    await turn(t);
    expect(rec(t.markers[0]).stage).toBe(3);
    expect(t.log.damage).toEqual(["1d8"]);
  });

  it("a success lowers by 1; a success from stage 1 ends it and removes the conditions", async () => {
    const s = setup([baseRecord({ stage: 2, appliedConditions: [{ slug: "clumsy", value: 2 }] })], { degree: "success" });
    await turn(s);
    expect(rec(s.markers[0]).stage).toBe(1);
    const e = setup([baseRecord()], { degree: "success" });
    expect(await turn(e)).toEqual({ rolled: 1, ended: 1 });
    expect(e.log.removed).toEqual(["clumsy"]);
    expect(e.actor.items).toHaveLength(0);
  });

  it("a critical success from stage 2 ends it", async () => {
    const s = setup([baseRecord({ stage: 2 })], { degree: "criticalSuccess" });
    expect(await turn(s)).toEqual({ rolled: 1, ended: 1 });
    expect(s.actor.items).toHaveLength(0);
  });

  it("skips markers that are not yet due, and pending markers for recurring saves", async () => {
    const early = setup([baseRecord()], { now: 1005 });
    expect(await turn(early)).toEqual({ rolled: 0, ended: 0 });
    expect(early.deps.rollSave).not.toHaveBeenCalled();
    const pending = setup([baseRecord({ pending: true, stage: 0 })], { degree: "success", now: 99999 });
    await turn(pending);
    // the initial save is retried, never a recurring-save stage change
    expect(pending.deps.rollSave).toHaveBeenCalledTimes(1);
    expect(pending.actor.items).toHaveLength(0);
  });

  it("an unanswered pending exposure stays pending", async () => {
    const s = setup([baseRecord({ pending: true, stage: 0 })]);
    s.deps.rollSave.mockResolvedValue(null);
    expect(await turn(s)).toEqual({ rolled: 0, ended: 0 });
    expect(rec(s.markers[0]).pending).toBe(true);
  });

  it("onset passing starts the affliction's first stage; before that it waits", async () => {
    const waiting = setup([baseRecord({ stage: 0, onsetUntil: 2000, onsetStage: 1, afflictedAt: null, appliedConditions: [] })], { now: 1500 });
    await turn(waiting);
    expect(rec(waiting.markers[0]).stage).toBe(0);
    const go = setup([baseRecord({ stage: 0, onsetUntil: 2000, onsetStage: 2, afflictedAt: null, appliedConditions: [] })], { now: 2000 });
    await turn(go);
    expect(rec(go.markers[0])).toMatchObject({ stage: 2, afflictedAt: 2000 });
    expect(go.deps.rollSave).not.toHaveBeenCalled();
  });

  it("maxDuration expiry ends it without a save", async () => {
    const s = setup([baseRecord()], { now: 1000 + 36 });
    expect(await turn(s)).toEqual({ rolled: 0, ended: 1 });
    expect(s.deps.rollSave).not.toHaveBeenCalled();
    expect(s.log.removed).toEqual(["clumsy"]);
  });

  it("nextSaveBonus is passed once, then cleared", async () => {
    const s = setup([baseRecord({ nextSaveBonus: 2 })], { degree: "failure" });
    await turn(s);
    expect(s.deps.rollSave).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ slug: "numbing-toxin" }), { bonus: 2 });
    expect(rec(s.markers[0]).nextSaveBonus).toBe(0);
  });

  it("an unanswered save leaves the stage and lastSaveAt unchanged", async () => {
    const s = setup([baseRecord({ nextSaveBonus: 2 })]);
    s.deps.rollSave.mockResolvedValue(null);
    expect(await turn(s)).toEqual({ rolled: 0, ended: 0 });
    expect(rec(s.markers[0])).toMatchObject({ stage: 1, lastSaveAt: 1000, nextSaveBonus: 2 });
  });

  it("a throwing roll is logged and does not stop the other afflictions", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = setup([baseRecord(), baseRecord({ slug: "jungle-drake-venom", name: "Jungle Drake Venom", appliedConditions: [{ slug: "enfeebled", value: 1 }] })]);
    let n = 0;
    s.deps.rollSave.mockImplementation(async () => { if (++n === 1) throw new Error("boom"); return "failure"; });
    expect(await turn(s)).toEqual({ rolled: 1, ended: 0 });
    expect(rec(s.markers[1]).stage).toBe(2);
    err.mockRestore();
  });

  it("skips an unreadable or unknown marker without deleting it, and never throws", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = setup([baseRecord({ slug: "mystery-goo" })]);
    expect(await turn(s)).toEqual({ rolled: 0, ended: 0 });
    expect(s.actor.items).toHaveLength(1);
    expect(await onAfflictionTurn({}, null, s.deps)).toEqual({ rolled: 0, ended: 0 });
    err.mockRestore();
  });

  it("a manualStages affliction advances its stage text without applying anything", async () => {
    // #1666: Black Apoxia no longer is manual, so the path keeps its coverage through a synthetic table.
    const manual = { ...structuredClone(raw.find((e) => e.slug === "black-apoxia")), slug: "manual-test", name: "Manual Test", manualStages: true };
    const s = setup([baseRecord({ slug: "manual-test", name: "Manual Test", stage: 1, appliedConditions: [] })], { degree: "failure", now: 1000 + 86400 });
    s.deps.table = { entries: new Map([["manual-test", manual]]), disabled: [] };
    await turn(s);
    expect(rec(s.markers[0]).stage).toBe(2);
    expect(s.log.applied).toEqual([]);
  });

  it("finds markers through findAfflictions", () => {
    const s = setup([baseRecord()]);
    expect(findAfflictions(s.actor)).toHaveLength(1);
  });
});
