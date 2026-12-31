import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateAuraSaveTable, loadAuraSaveTable, getAuraSaveTable, setAuraSaveTable, matchAuraSaveEntry,
  creatureAllowed, auraOn, inAura, shouldRun, recordStamp,
} from "../scripts/npc-aura-save.mjs";
import { DEATH_GAZE_FAMILY, PARALYZING_GAZE_FAMILY } from "../scripts/npc-aura-linked-abilities.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2145: the reviewed aura-own-save table and its pure rules.
const raw = JSON.parse(readFileSync(new URL("../data/npc-aura-save-table.json", import.meta.url), "utf8"));
const { entries } = validateAuraSaveTable(raw);
const byKey = (k) => entries.find((e) => e.key === k);
const data = checkPf2eDataDir();
const REAL = [
  ["solar-flare|anguished-flame", "Solar Flare", "anguished-flame", "01d3b9052e1f21"],
  ["death-stealing-gaze|vrolikai", "Death-Stealing Gaze", "vrolikai", "0480112c188577"],
  ["paralyzing-gaze|hatched-shemhazian", "Paralyzing Gaze", "hatched-shemhazian", "0776a3cc9f95ce"],
];
const PACK_OF = {
  "anguished-flame": "pathfinder-monster-core-2", vrolikai: "pathfinder-monster-core", shemhazian: "pathfinder-monster-core", nabasu: "pathfinder-bestiary-2",
  "anguished-hellfire": "hells-destiny-bestiary", "hatched-shemhazian": "pfs-season-6-bestiary/6-19", "the-inkmaster": "agents-of-edgewatch-bestiary/book-5-belly-of-the-black-whale",
};
const realItem = (slug, name) => JSON.parse(readFileSync(`${data.packsDir}/${PACK_OF[slug]}/${slug}.json`, "utf8")).items.find((i) => i.name === name);
const item = (name, html) => ({ name, type: "action", system: { description: { value: html } } });

describe("the shipped table", () => {
  it("validates with no problems and holds the three reviewed rows", () => {
    expect(validateAuraSaveTable(raw).problems).toEqual([]);
    expect(entries.map((e) => e.key)).toEqual(REAL.map((r) => r[0]));
  });
  it("each row's own fixture pins its name and hash", () => {
    for (const e of entries) expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
  });
  it("carries the reviewed numbers", () => {
    expect(byKey("solar-flare|anguished-flame")).toMatchObject({ radiusFeet: 30, save: { stat: "fortitude", dc: 33, basic: true }, damage: { formula: "2d6", type: "fire" }, toggle: { domain: "all", option: "solar-flare" }, creatureFilter: null });
    expect(byKey("death-stealing-gaze|vrolikai")).toMatchObject({ save: { dc: 38, basic: false }, damage: null, toggle: null, creatureFilter: { excludeTrait: "demon" } });
    expect(byKey("paralyzing-gaze|hatched-shemhazian")).toMatchObject({ save: { dc: 31, basic: false }, creatureFilter: { excludeTrait: "demon" } });
    expect(byKey("paralyzing-gaze|hatched-shemhazian").degrees.criticalFailure.map((c) => c.slug)).toEqual(["slowed", "paralyzed"]);
    expect(byKey("paralyzing-gaze|hatched-shemhazian").degrees.failure.map((c) => c.slug)).toEqual(["slowed"]);
  });
  it("every sourceFamily is the one Focused Gaze and the gaze entries read, or the new solarFlare", () => {
    const fam = new Set(entries.flatMap((e) => Object.values(e.degrees).flat().map((c) => c.sourceFamily)));
    expect([...fam].sort()).toEqual([DEATH_GAZE_FAMILY, PARALYZING_GAZE_FAMILY, "solarFlare"].sort());
  });
  it.skipIf(data.missing)("each row matches exactly its own real compendium text, and none of the left-out variants", () => {
    for (const [key, name, slug, hash] of REAL) {
      const real = realItem(slug, name);
      expect(real, slug).toBeTruthy();
      expect(descriptionHash(real.system.description.value), slug).toBe(hash);
      expect(matchAuraSaveEntry(entries, real)?.key, slug).toBe(key);
    }
    for (const [slug, name] of [["anguished-hellfire", "Solar Flare"], ["nabasu", "Death-Stealing Gaze"], ["shemhazian", "Paralyzing Gaze"], ["the-inkmaster", "Paralyzing Gaze"]]) {
      const real = realItem(slug, name);
      if (real) expect(matchAuraSaveEntry(entries, real), slug).toBeNull();
    }
  });
});

describe("validateAuraSaveTable", () => {
  const good = () => structuredClone(entries[0]);
  it("drops a bad row with a problem and keeps the rest", () => {
    const bad = { ...good(), key: "bad", save: { stat: "dexterity", dc: 10, basic: true } };
    const r = validateAuraSaveTable({ entries: [bad, good()] });
    expect(r.entries).toHaveLength(1);
    expect(r.problems[0]).toMatch(/save/);
  });
  it.each([
    ["a radius of zero", (e) => { e.radiusFeet = 0; }],
    ["no reviewer", (e) => { delete e.reviewer; }],
    ["a malformed hash", (e) => { e.descriptionHash = "zz"; }],
    ["a condition without a slug", (e) => { e.degrees.failure = [{ value: 1 }]; }],
    ["an unknown condition", (e) => { e.degrees.failure = [{ slug: "bogus", value: null, sourceFamily: "x" }]; }],
    ["a condition without a sourceFamily", (e) => { e.degrees.failure = [{ slug: "dazzled", value: null, until: "endOfNextTurn" }]; }],
    ["an unknown until", (e) => { e.degrees.failure = [{ slug: "dazzled", value: null, until: "never", sourceFamily: "x" }]; }],
    ["damage without a formula", (e) => { e.damage = { type: "fire" }; }],
    ["a fixture that disagrees with the row", (e) => { e.fixture.descriptionHash = "00000000000000"; }],
    ["a timing other than endTurn", (e) => { e.timing = "enter"; }],
  ])("rejects a row with %s", (_why, mutate) => {
    const e = good();
    mutate(e);
    expect(validateAuraSaveTable({ entries: [e] }).entries).toEqual([]);
  });
  it("rejects a duplicate and a non-table", () => {
    expect(validateAuraSaveTable({ entries: [good(), good()] }).entries).toHaveLength(1);
    expect(validateAuraSaveTable(null).entries).toEqual([]);
    expect(validateAuraSaveTable({}).problems).toHaveLength(1);
  });
});

describe("matchAuraSaveEntry", () => {
  const html = "<p>text</p>";
  const row = { ...structuredClone(entries[0]), descriptionHash: descriptionHash(html) };
  it("matches by name and hash, and by nothing else", () => {
    expect(matchAuraSaveEntry([row], item("Solar Flare", html))).toBe(row);
    expect(matchAuraSaveEntry([row], item("Solar Flare", "<p>changed</p>"))).toBeNull();
    expect(matchAuraSaveEntry([row], item("Other", html))).toBeNull();
    expect(matchAuraSaveEntry([row], null)).toBeNull();
    expect(matchAuraSaveEntry(null, item("Solar Flare", html))).toBeNull();
  });
});

describe("creatureAllowed", () => {
  const gaze = byKey("death-stealing-gaze|vrolikai");
  const flare = byKey("solar-flare|anguished-flame");
  const setTraits = (...t) => ({ traits: new Set(t), system: { traits: { value: t } } });
  const arrayOnly = (...t) => ({ system: { traits: { value: t } } });
  it("a demon is skipped by the gazes, in both live shapes (a Set, and only system.traits.value)", () => {
    expect(creatureAllowed(gaze, setTraits("demon", "fiend"))).toBe(false);
    expect(creatureAllowed(gaze, arrayOnly("demon"))).toBe(false);
    expect(creatureAllowed(gaze, setTraits("humanoid"))).toBe(true);
    expect(creatureAllowed(gaze, arrayOnly("humanoid"))).toBe(true);
  });
  it("Solar Flare has no filter and affects a demon", () => {
    expect(creatureAllowed(flare, setTraits("demon"))).toBe(true);
  });
  it("an actor with no readable traits is allowed by an exclude filter", () => {
    expect(creatureAllowed(gaze, {})).toBe(true);
    expect(creatureAllowed(gaze, null)).toBe(false);
  });
});

describe("auraOn", () => {
  const flare = byKey("solar-flare|anguished-flame");
  it("reads the live roll option: on, off, and a row with no toggle is always on", () => {
    expect(auraOn(flare, { rollOptions: { all: { "solar-flare": true } } })).toBe(true);
    expect(auraOn(flare, { rollOptions: { all: { "solar-flare": false } } })).toBe(false);
    expect(auraOn(byKey("death-stealing-gaze|vrolikai"), { rollOptions: {} })).toBe(true);
  });
  it("falls back to the rule's own value, and an unreadable toggle counts as off", () => {
    expect(auraOn(flare, { rollOptions: {}, rules: [{ key: "RollOption", option: "solar-flare", value: true }] })).toBe(true);
    expect(auraOn(flare, { rollOptions: {}, rules: [{ key: "RollOption", option: "solar-flare", value: false }] })).toBe(false);
    expect(auraOn(flare, {})).toBe(false);
    expect(auraOn(flare, null)).toBe(false);
  });
});

describe("inAura", () => {
  const e = byKey("solar-flare|anguished-flame");
  it("is inclusive at the radius and false one square beyond", () => {
    expect(inAura(30, e)).toBe(true);
    expect(inAura(25, e)).toBe(true);
    expect(inAura(35, e)).toBe(false);
    expect(inAura(NaN, e)).toBe(false);
  });
});

describe("once per bearer, creature and turn end", () => {
  const key = { round: 2, turn: 3, creatureId: "c1", bearerId: "b1" };
  it("the same stamp blocks, a new turn, creature or bearer does not", () => {
    const stamps = recordStamp([], key);
    expect(shouldRun({ stamps, ...key })).toBe(false);
    expect(shouldRun({ stamps, ...key, turn: 4 })).toBe(true);
    expect(shouldRun({ stamps, ...key, creatureId: "c2" })).toBe(true);
    expect(shouldRun({ stamps, ...key, bearerId: "b2" })).toBe(true);
    expect(shouldRun({ stamps: undefined, ...key })).toBe(true);
  });
  it("recording drops the stamps of older rounds and keeps this round's", () => {
    let stamps = recordStamp([], { ...key, round: 1 });
    stamps = recordStamp(stamps, key);
    stamps = recordStamp(stamps, { ...key, bearerId: "b2" });
    expect(stamps).toHaveLength(2);
    expect(stamps.every((s) => s.startsWith("2:"))).toBe(true);
    expect(recordStamp(stamps, key)).toHaveLength(2);
  });
});

describe("loadAuraSaveTable", () => {
  afterEach(() => { vi.unstubAllGlobals(); setAuraSaveTable(null); });
  it("loads and validates the shipped file, and is empty before", async () => {
    expect(getAuraSaveTable()).toEqual([]);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => raw })));
    expect(await loadAuraSaveTable()).toHaveLength(3);
    expect(getAuraSaveTable()).toHaveLength(3);
  });
  it("never rejects: a failed load leaves the table empty and is logged", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await loadAuraSaveTable()).toEqual([]);
    expect(console.error).toHaveBeenCalled();
  });
});

// ---- Task 2: the executor ------------------------------------------------------------------------------------------
import { runAuraEndTurnSaves } from "../scripts/npc-aura-save.mjs";

describe("runAuraEndTurnSaves (#2145)", () => {
  const HTML = { "Solar Flare": "<p>flare</p>", "Death-Stealing Gaze": "<p>death</p>", "Paralyzing Gaze": "<p>para</p>" };
  const KEYS = { "Solar Flare": "solar-flare|anguished-flame", "Death-Stealing Gaze": "death-stealing-gaze|vrolikai", "Paralyzing Gaze": "paralyzing-gaze|hatched-shemhazian" };
  // The table rows re-pinned to the fixture texts (the matcher is the real one).
  const table = Object.entries(KEYS).map(([name, key]) => ({ ...structuredClone(byKey(key)), descriptionHash: descriptionHash(HTML[name]), fixture: { name, descriptionHash: descriptionHash(HTML[name]) } }));
  const actionItem = (name, html = HTML[name]) => ({ id: `i-${name}`, name, type: "action", system: { description: { value: html }, traits: { value: ["aura", "divine", "visual"] } } });
  // Live shapes: itemTypes.action an Array, traits a Set plus system.traits.value an Array, rollOptions.all.
  const actorOf = ({ name, items = [], traits = [], solar = true }) => ({
    id: `a-${name}`, name, itemTypes: { action: items }, traits: new Set(traits), system: { traits: { value: traits } }, rollOptions: { all: { "solar-flare": solar } },
  });
  const combatantOf = (id, actor, { gx = 0, defeated = false, token = true } = {}) => ({ id, name: actor.name, actor, isDefeated: defeated, token: token ? { id: `t-${id}`, x: gx, y: 0, width: 1, height: 1 } : null });

  function setup({ aura = "Solar Flare", creatureTraits = ["humanoid"], gx = 6, outcome = "failure", bearerOpts = {}, creatureOpts = {}, solar = true, extraCombatants = [], round = 2, turn = 3, flareHtml = null } = {}) {
    const bearer = combatantOf("b1", actorOf({ name: "Bearer", items: [actionItem(aura, aura === "Solar Flare" && flareHtml ? flareHtml : HTML[aura])], traits: ["demon"], solar }), bearerOpts);
    const creature = combatantOf("c1", actorOf({ name: "Hero", traits: creatureTraits }), { gx, ...creatureOpts });
    const flags = {};
    const combat = {
      id: "cmb", round, turn, combatants: [bearer, creature, ...extraCombatants],
      getFlag: vi.fn((_m, k) => flags[k]), setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
    };
    const calls = { saves: [], damage: [], conditions: [], expiry: [], removals: [], chat: [], whispers: [] };
    const deps = {
      table: flareHtml ? table.map((e) => (e.name === "Solar Flare" ? { ...e, descriptionHash: descriptionHash(flareHtml), fixture: { name: e.name, descriptionHash: descriptionHash(flareHtml) } } : e)) : table, isActiveGm: () => true, isModuleCombat: () => true,
      auraCenterOf: (c) => c.token,
      distanceFeet: (center, token) => Math.abs(center.x - token.x) * 5,
      rollNpcAbilitySave: vi.fn(async (b, c, item, d) => { calls.saves.push(d); return typeof outcome === "function" ? outcome() : outcome; }),
      rollDamage: vi.fn(async (formula) => ({ formula, total: 7 })),
      applyBasicSaveDamage: vi.fn(async (roll, out, target, source, options) => { calls.damage.push({ roll, out, target, source, options }); }),
      applyCondition: vi.fn(async (_combat, target, cond, { source }) => { calls.conditions.push({ target, cond, source }); return true; }),
      recordExpiry: vi.fn(async (_combat, entry) => { calls.expiry.push(entry); }),
      scheduleRemoval: vi.fn(async (_combat, target, slug, opts) => { calls.removals.push({ target, slug, ...opts }); }),
      chatLine: vi.fn(async (data) => { calls.chat.push(data); }),
      whisperGm: vi.fn(async (html) => { calls.whispers.push(html); }),
    };
    return { bearer, creature, combat, deps, calls, flags };
  }
  const run = (s) => runAuraEndTurnSaves(s.combat, s.creature, s.deps);
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

  describe("Solar Flare", () => {
    it("a creature 30 ft away that fails: 2d6 fire applied as a basic save, Dazzled flagged and timed to the end of its next turn", async () => {
      const s = setup();
      await run(s);
      expect(s.calls.saves).toEqual([{ save: "fortitude", dc: 33, traits: ["aura", "divine", "visual"], rollOptions: [] }]);
      expect(s.deps.rollDamage).toHaveBeenCalledWith("2d6[fire]");
      expect(s.calls.damage).toHaveLength(1);
      expect(s.calls.damage[0]).toMatchObject({ out: "failure", target: s.creature, source: s.bearer });
      expect(s.calls.conditions).toEqual([{ target: s.creature, cond: { slug: "dazzled", value: null, sourceFamily: "solarFlare" }, source: s.bearer }]);
      expect(s.calls.removals).toEqual([expect.objectContaining({ target: s.creature, slug: "dazzled", until: "endOfNextTurn" })]);
    });
    it("#4383: a troop's segments save one by one: the segment in the aura rolls and is stamped by itself, the far segment rolls nothing, and a second end of turn does not repeat it", async () => {
      const s = setup({ gx: 6 });
      const c = s.creature;
      c.actor.type = "npc";
      c.actor.system.traits = { value: ["humanoid", "troop"] };
      c.flags = { pf2e: { troop: "tr" } };
      const own = c.token; // 30 ft from the bearer: in the aura
      const far = { id: "t-c1-far", x: 20, y: 0, width: 1, height: 1 }; // 100 ft: out
      const near2 = { id: "t-c1-near2", x: 5, y: 0, width: 1, height: 1 }; // 25 ft: in
      c.tokens = [own, own, far, near2];
      await run(s);
      expect(s.calls.saves).toHaveLength(2);
      expect(s.calls.damage.map((d) => d.target.segmentTokenId)).toEqual(["t-c1", "t-c1-near2"]);
      expect(s.calls.chat.map((l) => l.creature)).toEqual(["segment 1 of 3: Hero", "segment 3 of 3: Hero"]);
      await run(s);
      expect(s.calls.saves).toHaveLength(2);
    });
    it("#3385: the aura's damage is area damage only when its own text says so: options:area-damage passes the option, the same text without it passes none", async () => {
      const withOption = setup({ flareHtml: "<p>flare @Damage[2d6[fire]|options:area-damage]</p>" });
      await run(withOption);
      expect(withOption.calls.damage[0].options).toEqual({ rollOptions: ["area-damage"] });
      const without = setup({ flareHtml: "<p>flare @Damage[4d6[fire]]</p>" });
      await run(without);
      expect(without.calls.damage[0].options).toEqual({ rollOptions: [] });
    });
    it("a success applies the damage as a basic save and no condition", async () => {
      const s = setup({ outcome: "success" });
      await run(s);
      expect(s.calls.damage).toHaveLength(1);
      expect(s.calls.damage[0].out).toBe("success");
      expect(s.calls.conditions).toEqual([]);
    });
    it("a critical failure also applies Dazzled", async () => {
      const s = setup({ outcome: "criticalFailure" });
      await run(s);
      expect(s.calls.conditions.map((c) => c.cond.slug)).toEqual(["dazzled"]);
    });
    it("a creature 35 ft away, the toggled-off aura, and a demon-free filter-less row: only the first two roll nothing; a demon is still affected", async () => {
      const far = setup({ gx: 7 });
      await run(far);
      expect(far.deps.rollNpcAbilitySave).not.toHaveBeenCalled();
      const off = setup({ solar: false });
      await run(off);
      expect(off.deps.rollNpcAbilitySave).not.toHaveBeenCalled();
      const demon = setup({ creatureTraits: ["demon"] });
      await run(demon);
      expect(demon.deps.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
    });
  });

  describe("Death-Stealing Gaze", () => {
    it.each(["failure", "criticalFailure"])("a %s applies Drained 1 flagged deathStealingGaze, with no damage", async (outcome) => {
      const s = setup({ aura: "Death-Stealing Gaze", outcome });
      await run(s);
      expect(s.calls.conditions).toEqual([{ target: s.creature, cond: { slug: "drained", value: 1, sourceFamily: "deathStealingGaze" }, source: s.bearer }]);
      expect(s.deps.rollDamage).not.toHaveBeenCalled();
      expect(s.calls.damage).toEqual([]);
      expect(s.calls.removals).toEqual([]);
      expect(s.calls.expiry).toEqual([]);
    });
    it("a success applies nothing, and a demon is skipped without a roll", async () => {
      const ok = setup({ aura: "Death-Stealing Gaze", outcome: "success" });
      await run(ok);
      expect(ok.calls.conditions).toEqual([]);
      const demon = setup({ aura: "Death-Stealing Gaze", creatureTraits: ["demon"] });
      await run(demon);
      expect(demon.deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    });
  });

  describe("Paralyzing Gaze", () => {
    it("#4431 (segmentStamp, added late): a troop segment view's round-long Slowed expiry names its segment token", async () => {
      const s = setup({ aura: "Paralyzing Gaze", outcome: "failure" });
      const c = s.creature;
      c.actor.type = "npc";
      c.actor.system.traits = { value: ["humanoid", "troop"] };
      c.flags = { pf2e: { troop: "tr" } };
      const own = c.token;
      const near2 = { id: "t-c1-near2", x: own.x + 1, y: own.y, width: 1, height: 1 };
      c.tokens = [own, own, near2];
      await run(s);
      expect(s.calls.expiry.map((e) => e.segmentTokenId)).toContain("t-c1");
      expect(s.calls.expiry.every((e) => e.targetId === "c1")).toBe(true);
    });
    it("a failure applies Slowed 1 for one round, flagged paralyzingGaze", async () => {
      const s = setup({ aura: "Paralyzing Gaze", outcome: "failure" });
      await run(s);
      expect(s.calls.conditions.map((c) => c.cond)).toEqual([{ slug: "slowed", value: 1, sourceFamily: "paralyzingGaze" }]);
      expect(s.calls.expiry).toEqual([{ targetId: "c1", conditionSlug: "slowed", expiry: { untilRoundTurn: { round: 3, turn: 3 } }, expiresAtWorldTime: null, source: "Paralyzing Gaze" }]);
    });
    it("a critical failure applies Slowed 1 and Paralyzed, each flagged and each timed one round", async () => {
      const s = setup({ aura: "Paralyzing Gaze", outcome: "criticalFailure" });
      await run(s);
      expect(s.calls.conditions.map((c) => [c.cond.slug, c.cond.value, c.cond.sourceFamily])).toEqual([["slowed", 1, "paralyzingGaze"], ["paralyzed", null, "paralyzingGaze"]]);
      expect(s.calls.expiry.map((e) => e.conditionSlug)).toEqual(["slowed", "paralyzed"]);
    });
    it("a condition a reaction negated, or that the creature already had, is not timed", async () => {
      const s = setup({ aura: "Paralyzing Gaze", outcome: "failure" });
      s.deps.applyCondition = vi.fn(async () => "negated");
      await run(s);
      expect(s.calls.expiry).toEqual([]);
      const had = setup({ aura: "Paralyzing Gaze", outcome: "failure" });
      had.deps.applyCondition = vi.fn(async () => false);
      await run(had);
      expect(had.calls.expiry).toEqual([]);
    });
  });

  describe("who rolls", () => {
    it("the bearer never rolls against itself, and a defeated or tokenless bearer or creature rolls nothing", async () => {
      const self = setup();
      await runAuraEndTurnSaves(self.combat, self.bearer, self.deps);
      expect(self.deps.rollNpcAbilitySave).not.toHaveBeenCalled();
      for (const opts of [{ bearerOpts: { defeated: true } }, { bearerOpts: { token: false } }, { creatureOpts: { defeated: true } }, { creatureOpts: { token: false } }]) {
        const s = setup(opts);
        await run(s);
        expect(s.deps.rollNpcAbilitySave, JSON.stringify(opts)).not.toHaveBeenCalled();
      }
    });
    it("a displaced halo bearer measures from the halo point, not its token", async () => {
      const near = setup({ gx: 20 });
      near.deps.auraCenterOf = () => ({ x: 20, y: 0, width: 1, height: 1 });
      await run(near);
      expect(near.deps.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
      const far = setup({ gx: 6 });
      far.deps.auraCenterOf = () => ({ x: 40, y: 0, width: 1, height: 1 });
      await run(far);
      expect(far.deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    });
    it("two bearers each roll once for the same creature", async () => {
      const b2 = combatantOf("b2", actorOf({ name: "Second", items: [actionItem("Death-Stealing Gaze")], traits: ["demon"] }), { gx: 1 });
      const s = setup({ aura: "Death-Stealing Gaze", extraCombatants: [b2] });
      await run(s);
      expect(s.deps.rollNpcAbilitySave).toHaveBeenCalledTimes(2);
    });
    it("an action whose text does not match the table, and a bearer with no aura item, roll nothing", async () => {
      const s = setup();
      s.bearer.actor.itemTypes.action[0].system.description.value = "<p>edited</p>";
      await run(s);
      expect(s.deps.rollNpcAbilitySave).not.toHaveBeenCalled();
    });
    it("a non-GM client, a non-module combat and no combat do nothing", async () => {
      const a = setup(); a.deps.isActiveGm = () => false; await run(a);
      const b = setup(); b.deps.isModuleCombat = () => false; await run(b);
      expect(a.deps.rollNpcAbilitySave).not.toHaveBeenCalled();
      expect(b.deps.rollNpcAbilitySave).not.toHaveBeenCalled();
      await expect(runAuraEndTurnSaves(null, null, a.deps)).resolves.toBeUndefined();
    });
  });

  describe("once per turn end", () => {
    it("a second pass over the same turn end rolls nothing; the stamp is recorded before the roll", async () => {
      const s = setup();
      let stampAtRoll;
      s.deps.rollNpcAbilitySave = vi.fn(async () => { stampAtRoll = s.flags.auraOwnSaveLast; return "failure"; });
      await run(s);
      expect(stampAtRoll).toEqual(["2:3:c1:b1"]);
      await run(s);
      expect(s.deps.rollNpcAbilitySave).toHaveBeenCalledTimes(1);
    });
    it("the next turn's end rolls again", async () => {
      const s = setup();
      await run(s);
      s.combat.turn = 4;
      await run(s);
      expect(s.deps.rollNpcAbilitySave).toHaveBeenCalledTimes(2);
    });
  });

  describe("the report", () => {
    it("posts one chat line naming the bearer, the aura, the creature and the degree", async () => {
      const s = setup();
      await run(s);
      expect(s.calls.chat).toEqual([expect.objectContaining({ bearer: "Bearer", aura: "Solar Flare", creature: "Hero", outcome: "failure", save: "fortitude", dc: 33 })]);
    });
    it("a missing save result whispers the GM and applies nothing", async () => {
      const s = setup({ outcome: () => null });
      await run(s);
      expect(s.calls.whispers).toHaveLength(1);
      expect(s.calls.whispers[0]).toMatch(/no save result/);
      expect(s.calls.damage).toEqual([]);
      expect(s.calls.conditions).toEqual([]);
    });
    it("a throw in one bearer is logged and does not stop the next, nor reject", async () => {
      const b2 = combatantOf("b2", actorOf({ name: "Second", items: [actionItem("Death-Stealing Gaze")], traits: ["demon"] }), { gx: 1 });
      const s = setup({ aura: "Death-Stealing Gaze", extraCombatants: [b2] });
      s.deps.rollNpcAbilitySave = vi.fn()
        .mockRejectedValueOnce(new Error("boom"))
        .mockResolvedValueOnce("failure");
      await expect(run(s)).resolves.toBeUndefined();
      expect(s.deps.applyCondition).toHaveBeenCalledTimes(1);
      expect(console.error).toHaveBeenCalled();
    });
  });
});
