// tests/willing-drain-readers.test.mjs
// #3244 Task 2: the abilities whose Requirements say "or willing" accept a creature the GM marked willing
// (flags.pf2e-dungeon-crawl.willing, read with actor.getFlag) as one more qualifying state, beside Grabbed, Paralyzed,
// Restrained and Unconscious. A creature without the flag behaves exactly as before.
//
// Rows that change: the drain family's `helpless` rule (Drink Blood, Drink Essence, Slurp Blood, Drain Blood: all real
// texts say "A Grabbed, Paralyzed, Restrained, Unconscious, or willing creature"), Extract Memory (Nymolus), Suck Innards
// (Rakkatak) and the Middenworm's Blood Drain. The five that had no row (Implant, Siphon Mind, Tissue Siphon,
// Vargouille's Kiss, Warding Shift) got theirs in #3377 (siphon-mind.test.mjs, tissue-siphon.test.mjs, willing-card-abilities.test.mjs); Bond with Host (already handles willing: an ally, or a GM-marked PC) are untouched.
//
// SHAPES. Live: the flag is read with actor.getFlag(scope, key) (a boolean). Compendium: a pack actor has no flag and no
// getFlag, so it is never willing. Unlinked-token shape: two synthetic actors of one base actor, only one flagged.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, beforeAll, vi } from "vitest";
import { drainCandidates, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { validateDrainTable, setDrainTable } from "../scripts/npc-drain.mjs";
import { validateGrabSaveTable, setGrabSaveTable, grabSaveTargets } from "../scripts/npc-grab-save.mjs";
import { variantTargets } from "../scripts/npc-drain-variants.mjs";
import { isHelplessTarget, helplessTargetsInReach } from "../scripts/npc-helpless-target.mjs";
import { validateEndedByTable, setEndedByTable } from "../scripts/npc-ended-by.mjs";
import { endedBoard } from "./helpers/ended-by-fixture.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

const MODULE = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const has = (actor, slug) => Array.from(actor?.conditions ?? []).some((c) => c.slug === slug);
const cond = (slug) => ({ slug, system: {} });
/** A live-shaped actor: conditions an Array of { slug }, getFlag answering the willing flag. */
const withFlag = (actor, willing) => ({ ...actor, getFlag: (scope, key) => (scope === MODULE && key === "willing" ? willing : undefined) });
const bare = (conditions = []) => ({ conditions, flags: {} });

describe("isHelplessTarget accepts a willing creature", () => {
  it("a willing creature with no qualifying condition qualifies; unflagged, false-flagged and pack-shaped do not", () => {
    expect(isHelplessTarget(withFlag(bare(), true), has)).toBe(true);
    expect(isHelplessTarget(withFlag(bare(), false), has)).toBe(false);
    expect(isHelplessTarget(withFlag(bare(), undefined), has)).toBe(false);
    expect(isHelplessTarget(bare(), has)).toBe(false); // compendium shape: no getFlag
    expect(isHelplessTarget({ ...bare(), flags: { [MODULE]: { willing: true } } }, has)).toBe(false); // a raw flags object is not the live reader
  });
  it("still false for a missing actor, and a willing + Grabbed creature is one creature (offered once)", () => {
    expect(isHelplessTarget(null, has)).toBe(false);
    const user = { id: "u", token: {} };
    const pool = [{ id: "w", actor: withFlag(bare([cond("grabbed")]), true), token: {}, isDefeated: false }];
    expect(helplessTargetsInReach(user, pool, { hasCondition: has, distanceFeet: () => 0, reachFeet: 5 })).toHaveLength(1);
  });
  it("unlinked tokens of one base actor: only the flagged synthetic actor is willing", () => {
    const base = bare();
    const a = withFlag(base, true);
    const b = withFlag(base, undefined);
    expect([isHelplessTarget(a, has), isHelplessTarget(b, has)]).toEqual([true, false]);
  });
});

describe("drainCandidates (Drink Blood, helpless rule)", () => {
  const SLICE = load("tests/fixtures/npc-drain-slice.json").entries;
  const TABLE = validateDrainTable(load("data/npc-drain-abilities.json")).entries;
  beforeEach(() => { setDrainTable(TABLE); globalThis.game = { time: { worldTime: 1000 } }; });
  afterEach(() => { setDrainTable(null); delete globalThis.game; });
  const victim = (conditions, willing) => withFlag({
    type: "character", conditions, itemTypes: { effect: [] }, flags: {}, items: [],
    saves: { fortitude: { dc: { value: 20 } } }, system: { attributes: { hp: { value: 30, max: 30 } }, traits: { value: [] } },
  }, willing);
  const item = (() => {
    const f = SLICE.find((e) => e.name === "Drink Blood" && e.actor === "Vampire Guardian");
    const it = structuredClone(f.item);
    return { ...it, id: "item0", uuid: "Actor.npc1.Item.item0", slug: null, system: { ...it.system } };
  })();
  function run(others) {
    const actor = { type: "npc", items: [item], flags: {}, itemTypes: { action: [item], effect: [], melee: [] }, conditions: [], system: { attributes: { hp: { value: 20, max: 20 } }, traits: { value: [] } } };
    const me = { id: "c1", actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 }, isDefeated: false };
    const tok = (c) => ({ id: c.id, actor: c.actor, name: c.id, isDefeated: false, token: { x: c.square * 100, y: 0, width: 1, height: 1, disposition: c.enemy === false ? -1 : 1 } });
    const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [me, ...others.map(tok)], getFlag: () => undefined };
    return drainCandidates(combat, me, item);
  }
  it("offers a willing party member with no condition; the same one without the flag is not offered", async () => {
    expect((await run([{ id: "w", square: 1, actor: victim([], true) }])).map((c) => c.target.id)).toEqual(["w"]);
    expect(await run([{ id: "w", square: 1, actor: victim([], undefined) }])).toEqual([]);
    expect(await run([{ id: "w", square: 1, actor: victim([], false) }])).toEqual([]);
  });
  it("a willing and Grabbed creature is offered once, with the Grabbed fact intact", async () => {
    const out = await run([{ id: "w", square: 1, actor: victim([cond("grabbed")], true) }]);
    expect(out).toHaveLength(1);
    expect(out[0].grabbed).toBe(true);
  });
  it("a willing creature out of reach, or an allied one (not an opponent), is not offered", async () => {
    expect(await run([{ id: "far", square: 4, actor: victim([], true) }])).toEqual([]);
    expect(await run([{ id: "ally", square: 1, actor: victim([], true), enemy: false }])).toEqual([]);
  });
  it("clearing the flag removes the offer", async () => {
    const a = victim([], true);
    expect(await run([{ id: "w", square: 1, actor: a }])).toHaveLength(1);
    a.getFlag = () => undefined;
    expect(await run([{ id: "w", square: 1, actor: a }])).toEqual([]);
  });
  it("every `helpless` row's real text names willing (the OR is the text's own, #3244)", () => {
    const rows = TABLE.filter((e) => e.targetRule === "helpless");
    expect(rows.length).toBeGreaterThan(0);
    const bySlug = new Map();
    for (const f of SLICE) bySlug.set(descriptionHash(f.item.system.description.value), f.item.system.description.value);
    for (const e of rows) {
      const text = bySlug.get(e.descriptionHash);
      expect(text, e.key).toBeTypeOf("string");
      expect(text, e.key).toMatch(/or willing creature is within/);
    }
  });
});

describe("Extract Memory (Nymolus, requires helplessTarget)", () => {
  beforeAll(() => {
    globalThis.fetch = vi.fn(async (url) => ({ ok: true, json: async () => (String(url).includes("npc-ended-by-abilities") ? load("data/npc-ended-by-abilities.json") : { version: 1, entries: [] }) }));
  });
  afterEach(() => { setEndedByTable(null); vi.restoreAllMocks(); });
  const ended = async (live, willing) => {
    const s = endedBoard({ ability: "extract", live, foes: [{ id: "foe", gx: 1 }] });
    const foe = s.byId("foe");
    if (willing !== undefined) foe.actor.getFlag = (scope, key) => (scope === MODULE && key === "willing" ? willing : undefined);
    const api = await import("../scripts/dungeon-combat.mjs");
    const p = await api.getPendingAgentTurn(s.combat);
    return p.npcSelfVocabulary.filter((e) => e.family === "endedBy");
  };
  describe.each([[false], [true]])("live shape %s", (live) => {
    it("is offered against a willing opponent with no qualifying condition", async () => {
      expect(await ended(live, true)).toHaveLength(1);
    });
    it("is not offered against the same opponent unflagged, or flagged false", async () => {
      expect(await ended(live, undefined)).toEqual([]);
      expect(await ended(live, false)).toEqual([]);
    });
  });
});

describe("Middenworm (variantTargets) and Suck Innards (grabSaveTargets)", () => {
  const TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
  const middenworm = TABLE.find((e) => e.ability === "middenwormDrain");
  const suck = TABLE.find((e) => e.requires === "grabbedParalyzedRestrainedUnconsciousOrWilling");
  const user = { id: "me", actor: {}, token: {} };
  const t = (id, conds = [], willing) => ({ id, isDefeated: false, actor: { conds, getFlag: (s, k) => (s === MODULE && k === "willing" ? willing : undefined) } });
  const deps = { heldIds: () => [], hasCondition: (a, s) => a.conds.includes(s), inReach: () => true, adjacent: () => true, isLiving: () => true };
  const ids = (entry, pool) => grabSaveTargets({ combatant: user, entry, pool, deps }).map((x) => x.id);
  it("found the real rows", () => { expect(middenworm).toBeTruthy(); expect(suck).toBeTruthy(); });
  it.each([["Middenworm", () => middenworm], ["Suck Innards", () => suck]])("%s: offers a willing creature, not an unflagged one, and a willing + Grabbed creature once", (_n, row) => {
    const pool = [t("w", [], true), t("plain", []), t("f", [], false), t("both", ["grabbed"], true), t("g", ["grabbed"])];
    expect(ids(row(), pool)).toEqual(["w", "both", "g"]);
  });
  it("variantTargets agrees for the Middenworm; out of reach still excludes a willing creature", () => {
    const pool = [t("w", [], true)];
    expect(variantTargets({ combatant: user, entry: middenworm, pool, deps }).map((x) => x.id)).toEqual(["w"]);
    expect(ids(middenworm, [t("w", [], true)].map((x) => x))).toEqual(["w"]);
    expect(grabSaveTargets({ combatant: user, entry: middenworm, pool, deps: { ...deps, inReach: () => false } })).toEqual([]);
  });
  it("a row that does NOT say willing (Take Root: held Grabbed/Restrained) is not widened", () => {
    const takeRoot = TABLE.find((e) => e.ability === "takeRoot");
    const d = { ...deps, heldIds: () => ["w"] };
    expect(grabSaveTargets({ combatant: user, entry: takeRoot, pool: [t("w", [], true)], deps: d })).toEqual([]);
  });
});
