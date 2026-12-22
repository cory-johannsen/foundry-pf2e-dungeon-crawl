import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadAfflictionTable, MODULE_ID } from "../scripts/afflictions.mjs";
import { runAfflictionClock, registerAfflictionClock } from "../scripts/affliction-clock.mjs";

// #3562: advancing world time rolls hour- and day-scale saves out of combat. Live shape: the marker effect is an `effect` item on the actor
// (`actor.itemTypes.effect`), its record under `flags[MODULE].affliction`; an actor in a started combat has a combatant with `actor`/`actorId`.
const raw = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const table = loadAfflictionTable(raw, { hashOf: descriptionHash });

function fakeMarker(record) {
  const m = {
    id: `m-${record.slug}`, type: "effect", name: "m", flags: { [MODULE_ID]: { affliction: structuredClone(record) } }, system: {},
    update: vi.fn(async (u) => {
      for (const [k, v] of Object.entries(u)) {
        if (k === "name") m.name = v;
        else if (k.startsWith("flags.")) m.flags[MODULE_ID].affliction = structuredClone(v);
      }
    }),
  };
  return m;
}
const record = (over = {}) => ({
  slug: "vargouilles-kiss", name: "Vargouille's Kiss", sourceTokenId: "s", exposedAtRound: 1, pending: false, stage: 2, stageStartedAt: 1000, lastSaveAt: 1000,
  afflictedAt: 1000, appliedConditions: [], nextSaveBonus: 0, ...over,
});
const actorOf = (name, records = [], id = name) => {
  const actor = { id, name, items: records.map(fakeMarker), get itemTypes() { return { effect: actor.items }; }, deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.items = actor.items.filter((i) => !ids.includes(i.id)); }) };
  return actor;
};
function depsAt(now, { degree = "failure", over = {} } = {}) {
  const base = {
    table, hashOf: descriptionHash, worldTime: () => now, round: () => 0, lightFacts: () => ({ sunlit: false, magicalRank: null }),
    rollSave: vi.fn(async () => degree), applyCondition: vi.fn(async () => true), removeCondition: vi.fn(async () => {}), applyDamage: vi.fn(async () => {}),
    post: vi.fn(async () => {}), whisper: vi.fn(async () => {}), killTarget: vi.fn(async () => "defeated"), ...over,
  };
  return { base, deps: { isGm: () => true, inCombat: () => false, afflictionDeps: vi.fn(async () => base) } };
}
const rec = (actor) => actor.items[0].flags[MODULE_ID].affliction;
afterEach(() => { delete globalThis.game; });

describe("runAfflictionClock (#3562)", () => {
  it("advancing 2 hours rolls a Vargouille's Kiss victim's due save out of combat; less than that rolls nothing", async () => {
    const victim = actorOf("Victim", [record()]);
    const early = depsAt(1000 + 7199);
    expect(await runAfflictionClock([victim], early.deps)).toEqual({ actors: 1, rolled: 0, ended: 0 });
    expect(early.base.rollSave).not.toHaveBeenCalled();
    const due = depsAt(1000 + 7200);
    expect(await runAfflictionClock([victim], due.deps)).toEqual({ actors: 1, rolled: 1, ended: 0 });
    expect(rec(victim)).toMatchObject({ stage: 3, lastSaveAt: 1000 + 7200 });
    expect(due.base.rollSave).toHaveBeenCalledTimes(1);
  });
  it("a day-scale filth fever stage saves after 86400 s and not before", async () => {
    const mk = () => actorOf("Victim", [record({ slug: "filth-fever-dc14", name: "Filth Fever" })]);
    const a = mk();
    const early = depsAt(1000 + 86399);
    await runAfflictionClock([a], early.deps);
    expect(early.base.rollSave).not.toHaveBeenCalled();
    const due = depsAt(1000 + 86400);
    await runAfflictionClock([a], due.deps);
    expect(due.base.rollSave).toHaveBeenCalledTimes(1);
    expect(rec(a).stage).toBe(3);
  });
  it("a save already handled at this world time is not rolled twice", async () => {
    const victim = actorOf("Victim", [record()]);
    const d = depsAt(1000 + 7200);
    await runAfflictionClock([victim], d.deps);
    await runAfflictionClock([victim], d.deps);
    expect(d.base.rollSave).toHaveBeenCalledTimes(1);
  });
  it("an actor with no markers is skipped without building the afflictions deps; the same actor listed twice is read once", async () => {
    const plain = actorOf("Plain");
    const d = depsAt(1000 + 7200);
    expect(await runAfflictionClock([plain, null, undefined], d.deps)).toEqual({ actors: 0, rolled: 0, ended: 0 });
    expect(d.deps.afflictionDeps).not.toHaveBeenCalled();
    const victim = actorOf("Victim", [record()]);
    await runAfflictionClock([victim, victim], d.deps);
    expect(d.base.rollSave).toHaveBeenCalledTimes(1);
  });
  it("an actor in a started combat is left to its turn seam", async () => {
    const victim = actorOf("Victim", [record()], "a1");
    globalThis.game = { combats: [{ started: true, combatants: [{ actorId: "a1", actor: null }] }] };
    const d = depsAt(1000 + 7200);
    delete d.deps.inCombat;
    expect(await runAfflictionClock([victim], d.deps)).toEqual({ actors: 0, rolled: 0, ended: 0 });
    globalThis.game = { combats: [{ started: false, combatants: [{ actorId: "a1" }] }] };
    expect((await runAfflictionClock([victim], d.deps)).rolled).toBe(1);
  });
  it("a pending exposure is not retried by the clock (no prompt per tick)", async () => {
    const victim = actorOf("Victim", [record({ pending: true, stage: 0 })]);
    const d = depsAt(1000 + 99999);
    await runAfflictionClock([victim], d.deps);
    expect(d.base.rollSave).not.toHaveBeenCalled();
  });
  it("a failure on one actor does not stop the next, and a non-GM client does nothing", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = actorOf("Bad", [record()]);
    Object.defineProperty(bad, "itemTypes", { get() { throw new Error("boom"); } });
    const good = actorOf("Good", [record()]);
    const d = depsAt(1000 + 7200);
    expect(await runAfflictionClock([bad, good], d.deps)).toMatchObject({ rolled: 1 });
    expect(d.base.rollSave).toHaveBeenCalledTimes(1);
    const p = depsAt(1000 + 7200);
    p.deps.isGm = () => false;
    expect(await runAfflictionClock([actorOf("V", [record()])], p.deps)).toEqual({ actors: 0, rolled: 0, ended: 0 });
    expect(p.base.rollSave).not.toHaveBeenCalled();
    err.mockRestore();
  });
  it("the clock passes the token position through to the halt rule: a halted victim stays at the stage", async () => {
    const victim = actorOf("Victim", [record()]);
    const d = depsAt(1000 + 7200, { over: { lightFacts: () => ({ sunlit: true, magicalRank: null }) } });
    await runAfflictionClock([victim], d.deps);
    expect(rec(victim)).toMatchObject({ stage: 2, lastSaveAt: 1000 + 7200 });
  });
});

describe("registerAfflictionClock (#3562)", () => {
  it("registers one updateWorldTime handler that scans the given actors and never throws", async () => {
    const handlers = {};
    const hooks = { on: vi.fn((name, fn) => { handlers[name] = fn; }) };
    const victim = actorOf("Victim", [record()]);
    const d = depsAt(1000 + 7200);
    registerAfflictionClock(hooks, { ...d.deps, actors: () => [victim] });
    expect(Object.keys(handlers)).toEqual(["updateWorldTime"]);
    await handlers.updateWorldTime(1000 + 7200);
    expect(d.base.rollSave).toHaveBeenCalledTimes(1);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    registerAfflictionClock(hooks, { actors: () => { throw new Error("x"); } });
    await expect(handlers.updateWorldTime(0)).resolves.toBeUndefined();
    err.mockRestore();
  });
  it("module.mjs registers it through safeRegister with the combat core's afflictions builder", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/safeRegister\("registerAfflictionClock", \(\) => registerAfflictionClock\(Hooks, \{ afflictionDeps: HAZARD_AFFLICTION_CORE\.afflictions \}\)\)/);
  });
});
