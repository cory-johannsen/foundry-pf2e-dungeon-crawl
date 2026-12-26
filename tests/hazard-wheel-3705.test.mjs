import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { hazardTurn } from "../scripts/hazard-turn.mjs";
import { runCastStep, rollD6Roll } from "../scripts/hazard-routine-cast.mjs";
import { buildProxyCaster } from "../scripts/hazard-cast.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3705: the Wheel Of Misery's rank-3 face (Lightning Bolt) never cast: pf2e's SpellcastingEntry#consume spends an innate spell's use with
// `await spell.update({"system.location.uses.value": n - 1})` unless the spell is at-will (a cantrip), and that embedded update throws on the
// UNPERSISTED proxy actor. Live shapes: a spell item's `system.location` is `{ value: <entry id>, heightenedLevel, uses: { value, max } }` (the
// compendium JSON has no `location` at all); a hazard token is a TokenDocument with pixel x/y and width/height in squares.
const ROUTINE = JSON.parse(readFileSync(new URL("../data/hazard-routines.json", import.meta.url), "utf8")).entries.find((e) => e.name === "Wheel Of Misery");
const STEP = ROUTINE.steps[0];
const GRID = 100;
const LIGHTNING = "9AAkVUCwF6WVNNY2";
const CAUSTIC = "thAHF1zxNplLCJPO";
const setProperty = (obj, path, value) => { const k = path.split("."); let o = obj; for (const p of k.slice(0, -1)) o = o[p] ??= {}; o[k.at(-1)] = value; };

const mkToken = (id, x, y, w = 1, h = 1) => ({ id, x, y, width: w, height: h });
const mkHazard = (w = 1, h = 1) => ({ id: "hz", name: "Wheel Of Misery", actor: { id: "a-hz", type: "hazard" }, token: mkToken("tok-hz", 0, 0, w, h), isDefeated: false });
const mkCreature = (id, sx, sy) => ({ id, name: id, actor: { id: `a-${id}`, type: "npc" }, token: mkToken(`tok-${id}`, sx * GRID, sy * GRID), isDefeated: false });
const mkCombat = (list) => ({ id: "cb", scene: { id: "sc", grid: { size: GRID, distance: 5 } }, combatants: { contents: list } });

const spellSource = (id, name, { cantrip = false, rank = 3 } = {}) => ({ _id: id, name, type: "spell", system: { level: { value: rank }, traits: { value: cantrip ? ["cantrip"] : [] } }, flags: {} });
const SOURCES = { [LIGHTNING]: spellSource(LIGHTNING, "Lightning Bolt"), [CAUSTIC]: spellSource(CAUSTIC, "Caustic Blast", { cantrip: true, rank: 1 }) };

/** An unpersisted npc as pf2e prepares it, whose embedded documents REJECT updates like a document with no database record. */
function hostFactory(log) {
  return (data) => {
    const items = new Map();
    for (const src of data.items) {
      const item = structuredClone(src);
      item.id = src._id;
      item.update = vi.fn(async () => { log.rejected += 1; throw new Error("the embedded document's parent is not persisted"); });
      items.set(item.id, item);
    }
    const entries = data.items.filter((i) => i.type === "spellcastingEntry").map((e) => ({
      id: e._id,
      update: items.get(e._id).update,
      spells: { contents: data.items.filter((i) => i.type === "spell").map((s) => items.get(s._id)) },
      statistic: { dc: { value: e.system.spelldc.dc }, check: { mod: e.system.spelldc.value } },
    }));
    const actor = { type: data.type, name: data.name, items: { get: (id) => items.get(id) }, spellcasting: { contents: entries }, update: vi.fn() };
    log.hosts.push({ actor, items });
    return actor;
  };
}

/** pf2e's `cast`/`consume` for an innate entry, as the resolvers reach it: a cantrip (at will) skips the spend, anything else updates the item. */
function castCoreLike(log) {
  return {
    castAreaSpellAndApplySaves: vi.fn(async (pc, targets, spellId, entryId, save, areaCtx) => {
      const entry = pc.actor.spellcasting.contents.find((e) => e.id === entryId);
      const spell = entry?.spells.contents.find((s) => s.id === spellId);
      if (!entry || !spell) return null;
      const atWill = spell.system.traits.value.includes("cantrip");
      if (!atWill) {
        const uses = spell.system.location.uses?.value || 0;
        if (uses <= 0) return null;
        await spell.update({ "system.location.uses.value": uses - 1 });
      }
      log.casts.push({ targets: targets.map((t) => t.id), areaCtx, spellId, uses: spell.system.location.uses?.value });
      return targets.map((t) => ({ targetId: t.id, outcome: "failure" }));
    }),
  };
}

function setup(roll, over = {}) {
  const log = { hosts: [], rejected: 0, casts: [], posts: [], reasons: [], discards: 0 };
  let n = 0;
  const proxyDeps = {
    getSpell: async (uuid) => SOURCES[uuid.split(".").pop()] ?? null,
    createActor: hostFactory(log),
    randomID: () => `id${++n}`,
    setProperty,
    onDiscard: () => { log.discards += 1; },
  };
  // #3685: the degree faces need the spell-degree core wired for the row to run at all; this file drives faces 3 and 5, so it is an inert spy set with an empty table
  const spellDegreeCore = { castSpellEntry: async () => {}, rollSaveWithReactions: async () => "failure", applyDegree: async () => "applied", getImmunityUntil: () => 0 };
  const deps = { castCore: castCoreLike(log), spellDegreeCore, spellDegreeTable: [], rollD6: async () => roll, post: async (h) => { log.posts.push(h); }, report: (r) => log.reasons.push(r), proxyDeps, ...over };
  return { log, deps };
}
async function run(roll, creatures, over = {}, hz = mkHazard()) {
  const combat = mkCombat([hz, ...creatures]);
  hz.combat = combat;
  const s = setup(roll, over);
  const res = await runCastStep(combat, hz, STEP, { ...s.deps, creatures });
  return { res, hz, combat, ...s };
}
const near = () => mkCreature("near", 3, 0);

describe("a rank-3 face casts although the proxy's embedded updates reject (#3705)", () => {
  it("Lightning Bolt (non-cantrip, location.uses 1) casts and the use is spent in memory only", async () => {
    const { res, log } = await run(3, [near()]);
    expect(res).toBe(1);
    expect(log.casts).toHaveLength(1);
    expect(log.casts[0].uses).toBe(0);
    expect(log.rejected).toBe(0);
    expect(log.discards).toBe(1);
  });
  it("Caustic Blast (a cantrip) still casts without spending anything", async () => {
    const { res, log } = await run(5, [near()]);
    expect(res).toBe(1);
    expect(log.casts[0].uses).toBe(1);
  });
  it("a second use is refused by pf2e's own check (uses 0), the stub does not make a spell infinite", async () => {
    const { log, deps } = setup(3);
    const proxy = await buildProxyCaster({ name: "W", dc: 24, attack: 14, spellUuid: `Compendium.pf2e.spells-srd.Item.${LIGHTNING}`, rank: 3 }, deps.proxyDeps);
    const spell = log.hosts[0].items.get(proxy.spellId);
    expect(await spell.update({ "system.location.uses.value": 0 })).toBe(spell); // resolves to the item, like a document update
    expect(spell.system.location.uses.value).toBe(0);
    expect(await spell.update({ system: { location: { uses: { value: 1 } } } })).toBe(spell); // a nested change applies too
    expect(spell.system.location.uses).toEqual({ value: 1, max: 1 });
    expect(log.rejected).toBe(0);
  });
  it("the stub is on the proxy's own spell item only: the entry and the compendium source are untouched, and nothing real is written", async () => {
    const world = { actors: { create: vi.fn(), get: vi.fn() }, combat: { update: vi.fn(), createEmbeddedDocuments: vi.fn() }, scene: { update: vi.fn(), createEmbeddedDocuments: vi.fn() } };
    const before = JSON.stringify(SOURCES[LIGHTNING]);
    const { res, log, combat } = await run(3, [near()]);
    expect(res).toBe(1);
    const host = log.hosts[0];
    const entry = host.actor.spellcasting.contents[0];
    await expect(entry.update({})).rejects.toThrow(); // the entry keeps its rejecting update
    expect(host.actor.update).not.toHaveBeenCalled();
    expect(JSON.stringify(SOURCES[LIGHTNING])).toBe(before); // the prototype never gained a location
    expect(combat.combatants.contents).toHaveLength(2);
    for (const fn of [world.actors.create, world.actors.get, world.combat.update, world.combat.createEmbeddedDocuments, world.scene.update, world.scene.createEmbeddedDocuments]) expect(fn).not.toHaveBeenCalled();
    expect(Object.keys(combat.scene).sort()).toEqual(["grid", "id"]);
  });
  it("whole or nothing: a throw after the cast started is the plain reason and the proxy is still discarded", async () => {
    const castCore = { castAreaSpellAndApplySaves: vi.fn(async () => { throw new Error("save roll failed halfway"); }) };
    const { res, log } = await run(3, [near()], { castCore });
    expect(res).toBeNull();
    expect(log.reasons).toEqual(["the cast threw: save roll failed halfway"]);
    expect(log.discards).toBe(1);
  });
});

describe("face 3's 100-foot line on a live-shaped layout (#3705)", () => {
  it("a 2x2 hazard: the nearest creature 4 squares east, one behind it on the line, one 5 squares south that the line misses", async () => {
    const hz = mkHazard(2, 2); // squares 0-1, centre (100, 100)
    const h1 = mkCreature("H1", 6, 0); // 4 squares of gap east
    const h2 = mkCreature("H2", 10, 0); // 8 squares of gap east, on the same line
    const h3 = mkCreature("H3", 0, 7); // 5 squares of gap south
    const { res, deps, log } = await run(3, [h3, h2, h1], {}, hz);
    expect(res).toBe(1);
    expect(deps.castCore.castAreaSpellAndApplySaves).toHaveBeenCalledTimes(1);
    const [, targets, , , save, areaCtx] = deps.castCore.castAreaSpellAndApplySaves.mock.calls[0];
    expect(targets.map((t) => t.id).sort()).toEqual(["H1", "H2"]);
    expect(save).toBe("reflex");
    expect(areaCtx).toEqual({ centerType: "combatant", centerId: "H1" });
    expect(log.casts[0].targets).not.toContain("H3");
  });
});

describe("the six faces of the d6 (#3705)", () => {
  const withRoll = async (totals, fn) => {
    const saved = globalThis.Roll;
    let i = 0;
    globalThis.Roll = class { async evaluate() { this.total = totals[i++ % totals.length]; } async toMessage() {} };
    try { return await fn(); } finally { globalThis.Roll = saved; }
  };
  for (const f of STEP.faces) {
    it(`a d6 total of ${f.face} maps to face ${f.face} (${f.name})`, async () => {
      await withRoll([f.face], async () => {
        const { log } = await run(null, [near()], { rollD6: rollD6Roll });
        expect(log.posts[0]).toContain(`segment <strong>${f.face}</strong>`);
        expect(log.posts[0]).toContain(f.name);
      });
    });
  }
  it("600 uniform draws reach every face 100 times", async () => {
    const seen = new Map();
    await withRoll([1, 2, 3, 4, 5, 6], async () => {
      for (let i = 0; i < 600; i++) {
        const { log } = await run(null, [near()], { rollD6: rollD6Roll });
        const m = /segment <strong>(\d)<\/strong>/.exec(log.posts[0]);
        seen.set(Number(m[1]), (seen.get(Number(m[1])) ?? 0) + 1);
      }
    });
    expect([...seen.keys()].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    for (const n of seen.values()) expect(n).toBe(100);
  });
  it("a total outside 1..6 is an unusable roll with its reason", async () => {
    for (const bad of [0, 7, 2.5, NaN, undefined]) {
      const { res, log } = await run(bad, [near()]);
      expect(res).toBeNull();
      expect(log.reasons).toEqual(["the d6 roll was unusable"]);
    }
  });
});

describe("each refusal names its reason (#3705)", () => {
  const reasonOf = async (...a) => (await run(...a)).log.reasons;
  it("no creature within 100 feet", async () => {
    expect(await reasonOf(3, [])).toEqual(["no creature within 100 feet"]);
    expect(await reasonOf(3, [mkCreature("out", 40, 0)])).toEqual(["no creature within 100 feet"]);
  });
  it("a degree face whose spell cannot be read at all (#3685)", async () => { expect(await reasonOf(1, [near()])).toEqual(["the proxy caster could not be built or its spell was not found"]); });
  it("a degree face with no spell-degree core wired (#3685)", async () => { expect(await reasonOf(1, [near()], { spellDegreeCore: undefined })).toEqual(["the spell resolver is not wired"]); });
  it("a proxy that could not be built", async () => {
    const s = setup(3).deps.proxyDeps;
    expect(await reasonOf(3, [near()], { proxyDeps: { ...s, createActor: () => null } })).toEqual(["the proxy caster could not be built"]);
    expect(await reasonOf(3, [near()], { proxyDeps: { ...s, getSpell: async () => null } })).toEqual(["the proxy caster could not be built"]);
  });
  it("a proxy that does not read DC 24 and attack +14", async () => {
    const s = setup(3).deps.proxyDeps;
    const base = s.createActor;
    const wrong = { ...s, createActor: (d) => { const a = base(d); a.spellcasting.contents[0].statistic.dc.value = 20; return a; } };
    expect(await reasonOf(3, [near()], { proxyDeps: wrong })).toEqual(["the proxy did not read DC 24 and attack +14"]);
  });
  it("a resolver that finds no entry or spell", async () => {
    expect(await reasonOf(3, [near()], { castCore: { castAreaSpellAndApplySaves: async () => null } })).toEqual(["the spell resolver found no caster entry or spell"]);
  });
  it("a throw", async () => {
    expect(await reasonOf(3, [near()], { castCore: { castAreaSpellAndApplySaves: async () => { throw new Error("boom"); } } })).toEqual(["the cast threw: boom"]);
  });
  it("no reason is reported when the cast runs", async () => { expect(await reasonOf(3, [near()])).toEqual([]); });
});

describe.skipIf(!checkPf2eDataDir().ok)("the GM card carries the reason (real pack text pins the row)", () => {
  const { packsDir } = resolvePf2eDataDir();
  const routine = () => JSON.parse(readFileSync(`${packsDir}/hazards/wheel-of-misery.json`, "utf8")).system.details.routine;
  const actor = () => ({ id: "a-wheel", name: "Wheel Of Misery", type: "hazard", system: { details: { isComplex: true, routine: routine() } }, getFlag: () => undefined });
  async function turn(over) {
    const hz = { ...mkHazard(), actor: actor(), getFlag: (s, k) => (s === "pf2e-dungeon-crawl" && k === "hazardCombatant" ? true : undefined) };
    const combat = mkCombat([hz, near()]);
    hz.combat = combat;
    const s = setup(3, over);
    const whisper = vi.fn();
    const out = await hazardTurn(combat, hz, { ...s.deps, report: undefined, whisper, gmActive: () => true, endTurn: vi.fn(), trigger: vi.fn(), table: [ROUTINE] });
    return { out, whisper };
  }
  it("a throw: castRefused and the whisper names it", async () => {
    const { out, whisper } = await turn({ castCore: { castAreaSpellAndApplySaves: async () => { throw new Error("boom <b>"); } } });
    expect(out).toEqual({ ran: false, reason: "castRefused" });
    const html = whisper.mock.calls[0][0];
    expect(html).toContain("The module did not cast its spell: the cast threw: boom &lt;b&gt;");
    expect(html).not.toContain("no creature in range, or the caster could not be proven");
  });
  it("a refused resolver names it, a clean cast posts no refusal", async () => {
    const { whisper } = await turn({ castCore: { castAreaSpellAndApplySaves: async () => null } });
    expect(whisper.mock.calls[0][0]).toContain("the spell resolver found no caster entry or spell");
    const ok = await turn({});
    expect(ok.out).toEqual({ ran: true });
    expect(ok.whisper).not.toHaveBeenCalled();
  });
});

describe.skipIf(!checkPf2eDataDir().ok)("the real pack JSON of the two spells builds the proxy's source (live shape)", () => {
  const { packsDir } = resolvePf2eDataDir();
  const load = (rel) => JSON.parse(readFileSync(`${packsDir}/${rel}`, "utf8"));
  for (const [label, rel, uuid, rank] of [["Lightning Bolt", "spells/spells/rank-3/lightning-bolt.json", LIGHTNING, 3], ["Caustic Blast", "spells/spells/cantrip/caustic-blast.json", CAUSTIC, 3]]) {
    it(`${label}: embedded with the entry id, the heightened rank and one innate use; the compendium source has no location`, async () => {
      const src = load(rel);
      expect(src.system.location).toBeUndefined();
      const log = { hosts: [], rejected: 0 };
      let n = 0;
      const proxy = await buildProxyCaster({ name: "W", dc: 24, attack: 14, spellUuid: `Compendium.pf2e.spells-srd.Item.${uuid}`, rank }, { getSpell: async () => src, createActor: hostFactory(log), randomID: () => `id${++n}`, setProperty });
      const item = log.hosts[0].items.get(proxy.spellId);
      expect(item.system.location).toEqual({ value: proxy.entryId, heightenedLevel: rank, uses: { value: 1, max: 1 } });
      await item.update({ "system.location.uses.value": 0 });
      expect(item.system.location.uses.value).toBe(0);
      expect(log.rejected).toBe(0);
      expect(src.system.location).toBeUndefined();
    });
  }
  it("Lightning Bolt is the non-cantrip, Caustic Blast the cantrip (the at-will difference)", () => {
    expect(load("spells/spells/rank-3/lightning-bolt.json").system.traits.value).not.toContain("cantrip");
    expect(load("spells/spells/cantrip/caustic-blast.json").system.traits.value).toContain("cantrip");
  });
});
