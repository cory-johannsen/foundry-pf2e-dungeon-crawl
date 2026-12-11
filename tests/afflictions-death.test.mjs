import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadAfflictionTable, applyExposure, enterStage, findAfflictions, MODULE_ID } from "../scripts/afflictions.mjs";

// #1666: Black Apoxia's stage conditions (Drained and Fatigued) and its stage 4 death, driven through
// the real table entry.
const raw = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const table = loadAfflictionTable(raw, { hashOf: descriptionHash });

function fakeEffect(data) {
  const e = {
    id: `e${Math.random().toString(36).slice(2, 8)}`, name: data.name, type: "effect", flags: structuredClone(data.flags ?? {}), system: structuredClone(data.system ?? {}),
    update: vi.fn(async (u) => {
      for (const [k, v] of Object.entries(u)) {
        if (k === "name") e.name = v;
        else if (k.startsWith("flags.")) { const [, mod, key] = k.split("."); e.flags[mod] ??= {}; e.flags[mod][key] = structuredClone(v); }
        else if (k === "system.description.value") e.system.description = { value: v };
      }
    }),
  };
  return e;
}
function makeActor() {
  const actor = {
    name: "Victim", uuid: "Actor.v", items: [], system: { attributes: { immunities: [] } },
    get itemTypes() { return { effect: actor.items.filter((i) => i.type === "effect") }; },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { const made = docs.map(fakeEffect); actor.items.push(...made); return made; }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.items = actor.items.filter((i) => !ids.includes(i.id)); }),
  };
  return actor;
}
function setup({ killResult = "defeated", killThrows = false } = {}) {
  const actor = makeActor();
  const target = { name: "Victim", actor, token: { id: "t1" } };
  const calls = { applied: [], removed: [], posts: [], whispers: [] };
  const deps = {
    table, hashOf: descriptionHash, worldTime: () => 1000, round: () => 2,
    rollSave: vi.fn(async () => "criticalFailure"),
    applyCondition: vi.fn(async (_t, c) => { calls.applied.push(`${c.slug}${c.value ?? ""}`); return true; }),
    removeCondition: vi.fn(async (_t, s) => { calls.removed.push(s); }),
    applyDamage: vi.fn(async () => {}),
    post: vi.fn(async (h) => { calls.posts.push(h); }),
    whisper: vi.fn(async (h) => { calls.whispers.push(h); }),
    killTarget: vi.fn(async () => { if (killThrows) throw new Error("boom"); return killResult; }),
  };
  const ctx = { combatant: { name: "Kurobozu", token: { id: "src" }, actor: { items: [] } }, item: { name: "Steal Breath" }, target, afflictions: deps };
  return { actor, target, deps, calls, ctx };
}
const expose = { kind: "expose", affliction: "black apoxia", source: "sourceItem", saveOnExposure: true };
const marker = (actor) => findAfflictions(actor)[0];
const rec = (actor) => marker(actor).flags[MODULE_ID].affliction;

afterEach(() => vi.restoreAllMocks());

describe("Black Apoxia walks its stages (#1666)", () => {
  it("a critical failure on the first save enters stage 2: Drained 1 and Fatigued, and no \"apply by hand\"", async () => {
    const { actor, ctx, calls } = setup();
    await applyExposure(ctx, expose);
    expect(rec(actor).stage).toBe(2);
    expect(calls.applied).toEqual(["drained1", "fatigued"]);
    expect(calls.posts.join()).not.toMatch(/apply by hand/);
    expect(calls.posts.join()).toMatch(/Stage 2: Drained 1 and Fatigued/);
  });

  it("stage 3 replaces stage 2's conditions: Drained 2 and Fatigued once; stage 4 applies none", async () => {
    const { actor, target, deps, ctx, calls } = setup();
    await applyExposure(ctx, expose);
    calls.applied.length = 0;
    await enterStage(target, marker(actor), 3, deps);
    expect(calls.removed).toEqual(["drained", "fatigued"]);
    expect(calls.applied).toEqual(["drained2", "fatigued"]);
    expect(rec(actor).appliedConditions).toEqual([{ slug: "drained", value: 2 }, { slug: "fatigued", value: null }]);
    calls.applied.length = 0;
    await enterStage(target, marker(actor), 4, deps);
    expect(calls.applied).toEqual([]);
    expect(rec(actor).appliedConditions).toEqual([]);
  });
});

describe("stage 4 is death (#1666)", () => {
  it("calls killTarget once with the target, posts the stage text, and says nothing more for a defeated NPC", async () => {
    const { actor, target, deps, ctx, calls } = setup({ killResult: "defeated" });
    await applyExposure(ctx, expose);
    expect(deps.killTarget).not.toHaveBeenCalled(); // stages 1-3 never kill
    await enterStage(target, marker(actor), 4, deps);
    expect(deps.killTarget).toHaveBeenCalledTimes(1);
    expect(deps.killTarget).toHaveBeenCalledWith(target);
    expect(rec(actor).stage).toBe(4);
    expect(calls.posts.join()).toMatch(/Stage 4: dead/);
    expect(calls.whispers).toEqual([]);
  });

  it("a player character result ('dying') whispers the GM that the GM decides", async () => {
    const { actor, target, deps, ctx, calls } = setup({ killResult: "dying" });
    await applyExposure(ctx, expose);
    await enterStage(target, marker(actor), 4, deps);
    expect(calls.whispers).toHaveLength(1);
    expect(calls.whispers[0]).toMatch(/Victim has died of Black Apoxia: Dying applied; the GM decides whether it stands/);
  });

  it("an already dead target (null) is not whispered about", async () => {
    const { actor, target, deps, ctx, calls } = setup({ killResult: null });
    await applyExposure(ctx, expose);
    await enterStage(target, marker(actor), 4, deps);
    expect(deps.killTarget).toHaveBeenCalledTimes(1);
    expect(calls.whispers).toEqual([]);
  });

  it("a throwing killTarget warns and leaves the stage entered", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { actor, target, deps, ctx } = setup({ killThrows: true });
    await applyExposure(ctx, expose);
    await expect(enterStage(target, marker(actor), 4, deps)).resolves.toBeDefined();
    expect(rec(actor).stage).toBe(4);
    expect(warn).toHaveBeenCalled();
  });

  it("an unknown outcome at runtime is ignored with a warning and kills nobody", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { actor, target, deps, ctx } = setup();
    await applyExposure(ctx, expose);
    const def = structuredClone(table.entries.get("black-apoxia"));
    def.stages[3].outcome = "petrify";
    deps.table = { entries: new Map([["black-apoxia", def]]), disabled: [] };
    await enterStage(target, marker(actor), 4, deps);
    expect(deps.killTarget).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/unknown stage outcome "petrify"/));
  });

  it("a deps table without killTarget (no wiring) enters the stage and kills nobody", async () => {
    const { actor, target, deps, ctx } = setup();
    delete deps.killTarget;
    await applyExposure(ctx, expose);
    await expect(enterStage(target, marker(actor), 4, deps)).resolves.toBeDefined();
    expect(rec(actor).stage).toBe(4);
  });
});
