import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  loadAfflictionTable, applyExposure, enterStage, endAffliction, cleanupPendingExposures, findAfflictions,
  rollAfflictionSave, MODULE_ID,
} from "../scripts/afflictions.mjs";
import { applyOutcomeEffects } from "../scripts/save-outcome-effects.mjs";

const raw = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const table = loadAfflictionTable(raw, { hashOf: descriptionHash });

/** A fake effect item whose update() writes dotted flag paths and name. */
function fakeEffect(data, actor) {
  const e = {
    id: `e${Math.random().toString(36).slice(2, 8)}`, name: data.name, type: "effect", flags: structuredClone(data.flags ?? {}),
    system: structuredClone(data.system ?? {}),
    update: vi.fn(async (u) => {
      for (const [k, v] of Object.entries(u)) {
        if (k === "name") e.name = v;
        else if (k.startsWith("flags.")) {
          const [, mod, key] = k.split(".");
          e.flags[mod] ??= {};
          e.flags[mod][key] = structuredClone(v);
        } else if (k === "system.description.value") e.system.description = { value: v };
      }
    }),
  };
  return e;
}

function makeActor({ immunities = [], items = [] } = {}) {
  const actor = {
    name: "Victim", uuid: "Actor.v", items: [...items],
    system: { attributes: { immunities } },
    get itemTypes() { return { effect: actor.items.filter((i) => i.type === "effect") }; },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => {
      const made = docs.map((d) => fakeEffect(d, actor));
      actor.items.push(...made);
      return made;
    }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      actor.items = actor.items.filter((i) => !ids.includes(i.id));
    }),
  };
  return actor;
}

function makeDeps({ degree = "failure", actorConditions = [] } = {}) {
  let clock = 1000;
  const calls = { applied: [], removed: [], damage: [], posts: [], whispers: [] };
  const deps = {
    table, hashOf: descriptionHash,
    worldTime: () => clock, round: () => 2,
    rollSave: vi.fn(async () => degree),
    applyCondition: vi.fn(async (_t, c) => { calls.applied.push(c); return !actorConditions.includes(c.slug); }),
    removeCondition: vi.fn(async (_t, slug) => { calls.removed.push(slug); }),
    applyDamage: vi.fn(async (_t, d) => { calls.damage.push(d); }),
    post: vi.fn(async (h) => { calls.posts.push(h); }),
    whisper: vi.fn(async (h) => { calls.whispers.push(h); }),
  };
  return { deps, calls, setClock: (t) => { clock = t; } };
}

const setup = (opts = {}, actorOpts = {}) => {
  const actor = makeActor(actorOpts);
  const target = { name: "Victim", actor, token: { id: "t1" } };
  const { deps, calls, setClock } = makeDeps(opts);
  const ctx = { combatant: { name: "Drake", token: { id: "src" }, actor: { items: [] } }, item: { name: "Spit Venom" }, target, afflictions: deps };
  return { actor, target, deps, calls, ctx, setClock };
};
const expose = (name = "jungle drake venom") => ({ kind: "expose", affliction: name, source: "sourceItem", saveOnExposure: true });
const marker = (actor) => findAfflictions(actor)[0];

describe("applyExposure (#1103)", () => {
  it("an immune target gets no marker", async () => {
    const { actor, ctx, calls } = setup({}, { immunities: [{ type: "poison" }] });
    expect(await applyExposure(ctx, expose())).toMatch(/unaffected/);
    expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(calls.posts.join()).toMatch(/immune/);
  });

  it("a repeat exposure creates nothing and leaves the stage; worsensOnRepeat advances one", async () => {
    const { actor, ctx, deps } = setup({ degree: "failure" });
    await applyExposure(ctx, expose());
    expect(marker(actor).flags[MODULE_ID].affliction.stage).toBe(1);
    expect(await applyExposure(ctx, expose())).toMatch(/already affected/);
    expect(actor.items).toHaveLength(1);
    expect(marker(actor).flags[MODULE_ID].affliction.stage).toBe(1);
    const worse = structuredClone(raw).map((d) => (d.slug === "jungle-drake-venom" ? { ...d, worsensOnRepeat: true } : d));
    deps.table = loadAfflictionTable(worse, { hashOf: descriptionHash });
    await applyExposure(ctx, expose());
    expect(marker(actor).flags[MODULE_ID].affliction.stage).toBe(2);
    await applyExposure(ctx, expose());
    expect(marker(actor).flags[MODULE_ID].affliction.stage).toBe(2); // clamped at the last stage
  });

  it("creates the pending marker with the module flags and no agent tag", async () => {
    const { actor, ctx, deps } = setup();
    deps.rollSave.mockImplementation(async () => {
      const rec = marker(actor).flags[MODULE_ID].affliction;
      expect(rec).toMatchObject({ slug: "jungle-drake-venom", pending: true, stage: 0, sourceTokenId: "src", exposedAtRound: 2 });
      expect(marker(actor).flags[MODULE_ID].agentSelfEffect).toBeUndefined();
      expect(marker(actor).system.duration.unit).toBe("unlimited");
      return "failure";
    });
    await applyExposure(ctx, expose());
    expect(deps.rollSave).toHaveBeenCalledTimes(1);
  });

  it.each(["success", "criticalSuccess"])("a %s on the initial save leaves no marker and applies nothing", async (degree) => {
    const { actor, ctx, calls } = setup({ degree });
    expect(await applyExposure(ctx, expose())).toMatch(/resisted/);
    expect(actor.items).toHaveLength(0);
    expect(calls.applied).toEqual([]);
    expect(calls.damage).toEqual([]);
  });

  it("a failure starts stage 1: conditions and damage applied and recorded", async () => {
    const { actor, ctx, calls } = setup({ degree: "failure" });
    expect(await applyExposure(ctx, expose())).toBe("Jungle Drake Venom stage 1");
    expect(calls.applied).toEqual([{ slug: "enfeebled", value: 1, durationSeconds: null }]);
    expect(calls.damage).toEqual([{ formula: "1d6", type: "poison" }]);
    const m = marker(actor);
    expect(m.name).toBe("Jungle Drake Venom (Stage 1)");
    expect(m.flags[MODULE_ID].affliction).toMatchObject({ pending: false, stage: 1, appliedConditions: [{ slug: "enfeebled", value: 1 }], afflictedAt: 1000 });
    expect(calls.posts).toHaveLength(1);
  });

  it("a critical failure starts at stage 2 when it exists", async () => {
    const { actor, ctx } = setup({ degree: "criticalFailure" });
    await applyExposure(ctx, expose());
    expect(marker(actor).flags[MODULE_ID].affliction.stage).toBe(2);
  });

  it("an onset affliction waits at stage 0 with onsetUntil", async () => {
    const withOnset = structuredClone(raw).map((d) => (d.slug === "jungle-drake-venom" ? { ...d, onset: 60 } : d));
    const { actor, ctx, deps, calls } = setup({ degree: "failure" });
    deps.table = loadAfflictionTable(withOnset, { hashOf: descriptionHash });
    await applyExposure(ctx, expose());
    expect(marker(actor).flags[MODULE_ID].affliction).toMatchObject({ pending: false, stage: 0, onsetUntil: 1060, onsetStage: 1 });
    expect(calls.applied).toEqual([]);
  });

  it("a manualStages entry posts the stage text and applies nothing", async () => {
    // #1666: Black Apoxia no longer is manual, so the path keeps its coverage through a synthetic table.
    const { actor, ctx, calls } = setup({ degree: "criticalFailure" });
    const manual = { ...structuredClone(raw.find((e) => e.slug === "black-apoxia")), slug: "manual-test", name: "Manual Test", manualStages: true };
    ctx.afflictions.table = { entries: new Map([["manual-test", manual]]), disabled: [] };
    await applyExposure(ctx, expose("manual test"));
    expect(calls.applied).toEqual([]);
    expect(calls.damage).toEqual([]);
    expect(marker(actor).flags[MODULE_ID].affliction.stage).toBe(2);
    expect(calls.posts.join()).toMatch(/apply by hand/);
  });

  it("an unanswered save leaves the pending marker and says to roll again", async () => {
    const { actor, ctx, deps, calls } = setup();
    deps.rollSave.mockResolvedValue(null);
    expect(await applyExposure(ctx, expose())).toMatch(/roll again/);
    expect(marker(actor).flags[MODULE_ID].affliction.pending).toBe(true);
    expect(calls.posts.join()).toMatch(/Roll again/);
  });

  it("a thrown save leaves the marker and says to roll again", async () => {
    const { actor, ctx, deps, calls } = setup();
    deps.rollSave.mockRejectedValue(new Error("boom"));
    expect(await applyExposure(ctx, expose())).toMatch(/roll again/);
    expect(marker(actor).flags[MODULE_ID].affliction.pending).toBe(true);
    expect(calls.posts.join()).toMatch(/Roll again/);
  });

  it("an unknown affliction throws and whispers; a stale live item is refused", async () => {
    const { ctx, calls } = setup();
    await expect(applyExposure(ctx, expose("mystery goo"))).rejects.toThrow(/unknown affliction/);
    expect(calls.whispers.join()).toMatch(/mystery goo/);
    ctx.combatant.actor.items = [{ name: "Jungle Drake Venom", system: { description: { value: "<p>changed</p>" } } }];
    await expect(applyExposure(ctx, expose())).rejects.toThrow(/changed since review/);
  });
});

describe("enterStage / endAffliction", () => {
  it("removes the previous stage's conditions before applying the next, and end removes all", async () => {
    const { actor, target, deps, calls, ctx } = setup({ degree: "failure" });
    await applyExposure(ctx, expose("numbing toxin")); // stage 1: clumsy 1
    await enterStage(target, marker(actor), 3, deps);
    expect(calls.removed).toEqual(["clumsy"]);
    expect(calls.applied.map((c) => `${c.slug}${c.value}`)).toEqual(["clumsy1", "clumsy2", "slowed1"]);
    expect(marker(actor).flags[MODULE_ID].affliction.appliedConditions.map((c) => c.slug)).toEqual(["clumsy", "slowed"]);
    calls.removed.length = 0;
    await endAffliction(target, marker(actor), deps);
    expect(calls.removed.sort()).toEqual(["clumsy", "slowed"]);
    expect(actor.items).toHaveLength(0);
  });

  it("does not record a condition the target already had from elsewhere", async () => {
    const { actor, ctx } = setup({ degree: "failure", actorConditions: ["enfeebled"] });
    await applyExposure(ctx, expose());
    expect(marker(actor).flags[MODULE_ID].affliction.appliedConditions).toEqual([]);
  });
});

describe("cleanupPendingExposures", () => {
  it("removes pending markers only", async () => {
    const { actor, ctx, deps } = setup({ degree: "failure" });
    await applyExposure(ctx, expose("numbing toxin")); // started
    deps.rollSave.mockResolvedValue(null);
    const other = { ...ctx, target: { ...ctx.target } };
    actor.items.push(fakeEffect({ name: "Black Apoxia (exposed)", flags: { [MODULE_ID]: { affliction: { slug: "black-apoxia", pending: true, stage: 0 } } } }, actor));
    expect(findAfflictions(actor)).toHaveLength(2);
    expect(await cleanupPendingExposures(actor)).toBe(1);
    expect(findAfflictions(actor).map((m) => m.flags[MODULE_ID].affliction.slug)).toEqual(["numbing-toxin"]);
    expect(other).toBeTruthy();
  });
});

describe("rollAfflictionSave", () => {
  it("passes the nextSaveBonus and returns null on a throw", async () => {
    const { target, deps, ctx } = setup({ degree: "success" });
    const def = table.entries.get("jungle-drake-venom");
    expect(await rollAfflictionSave(ctx, target, def, { nextSaveBonus: 2 })).toEqual({ degree: "success" });
    expect(deps.rollSave).toHaveBeenCalledWith(target, def, { bonus: 2 });
    deps.rollSave.mockRejectedValue(new Error("x"));
    expect(await rollAfflictionSave(ctx, target, def, {})).toBeNull();
  });
});

describe("expose through applyOutcomeEffects", () => {
  it("returns the usage-line summary and reports an unresolved name as apply by hand", async () => {
    const { ctx } = setup({ degree: "failure" });
    const lines = await applyOutcomeEffects({ ...ctx, dc: 24 }, [expose(), expose("mystery goo")]);
    expect(lines[0]).toBe("Jungle Drake Venom stage 1");
    expect(lines[1]).toMatch(/FAILED -- apply by hand/);
  });
  it("abilities without expose are unchanged", async () => {
    const lines = await applyOutcomeEffects({ target: { actor: { name: "x" } } }, []);
    expect(lines).toEqual([]);
  });
});
