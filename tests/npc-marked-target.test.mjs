import { describe, it, expect, afterEach, vi } from "vitest";
import {
  validateMarkedTable, markedEntryFor, loadMarkedTable, getMarkedTable, setMarkedTable,
  legalFoes, allyAudience, markEffectsToRemove, MARKED_BY_FLAG, MARK_CASTER_FLAG,
} from "../scripts/npc-marked-target.mjs";

// #1760 Task 1: the pure rules of the NPC marked-target family (legal foes per constraint, the allies who
// receive the shared mark, which effects a re-designation removes) and the table plumbing. The real-text
// matching and the completeness checks are in npc-marked-target-table.test.mjs.
const MODULE_ID = "pf2e-dungeon-crawl";
const HASH = "0a76193ab204bf";
const entry = (over = {}) => ({
  key: "marked-target|test", name: "Test Mark", abilitySlug: "test-mark", descriptionHash: HASH, cost: 1, markSlug: "test-mark",
  target: { requires: "any" },
  casterEffectUuid: "Compendium.pf2e.bestiary-effects.Item.AAAAAAAAAAAAAAAA",
  reviewer: "a reviewer note that is long enough",
  fixture: { name: "Test Mark", cost: 1, descriptionHash: HASH },
  ...over,
});
const foe = (id, over = {}) => ({ id, hasLineOfSight: true, canHear: true, distanceFeet: 20, willMod: 5, living: true, ...over });
const ids = (list) => list.map((f) => f.id);
afterEach(() => { setMarkedTable(null); vi.unstubAllGlobals(); });

describe("legalFoes", () => {
  it("any: every standing foe, in input order; a defeated foe and the foe already marked by this ability are never offered", () => {
    const e = entry();
    const foes = [foe("c"), foe("a", { hasLineOfSight: false, canHear: false }), foe("b", { defeated: true }), foe("d")];
    expect(ids(legalFoes(e, foes, {}))).toEqual(["c", "a", "d"]);
    expect(ids(legalFoes(e, foes, { currentFoeId: "c" }))).toEqual(["a", "d"]);
  });
  it("range: a foe farther than rangeFeet (or at an unreadable distance) is out; one exactly at range is in", () => {
    const e = entry({ target: { requires: "any", rangeFeet: 30 } });
    const foes = [foe("in", { distanceFeet: 30 }), foe("out", { distanceFeet: 35 }), foe("nan", { distanceFeet: undefined })];
    expect(ids(legalFoes(e, foes, {}))).toEqual(["in"]);
  });
  it("see: needs line of sight and nothing else", () => {
    const e = entry({ target: { requires: "see" } });
    const foes = [foe("seen", { canHear: false }), foe("hidden", { hasLineOfSight: false }), foe("unknown", { hasLineOfSight: undefined })];
    expect(ids(legalFoes(e, foes, {}))).toEqual(["seen"]);
  });
  it("seeAndHear needs both; seeOrHear needs either", () => {
    const foes = [foe("both"), foe("seeOnly", { canHear: false }), foe("hearOnly", { hasLineOfSight: false }), foe("neither", { hasLineOfSight: false, canHear: false })];
    expect(ids(legalFoes(entry({ target: { requires: "seeAndHear" } }), foes, {}))).toEqual(["both"]);
    expect(ids(legalFoes(entry({ target: { requires: "seeOrHear" } }), foes, {}))).toEqual(["both", "seeOnly", "hearOnly"]);
  });
  it("range and sight both apply", () => {
    const e = entry({ target: { requires: "see", rangeFeet: 30 } });
    const foes = [foe("ok"), foe("far", { distanceFeet: 60 }), foe("blind", { hasLineOfSight: false })];
    expect(ids(legalFoes(e, foes, {}))).toEqual(["ok"]);
  });
  describe("highestWill (Hunt Will's 'living creature with the highest Will modifier')", () => {
    const e = entry({ target: { requires: "any", rangeFeet: 120, pick: "highestWill" } });
    it("offers only the single living foe in range with the highest Will modifier", () => {
      const foes = [foe("a", { willMod: 6 }), foe("b", { willMod: 11 }), foe("c", { willMod: 9 }), foe("far", { willMod: 20, distanceFeet: 125 }), foe("dead", { willMod: 30, living: false })];
      expect(ids(legalFoes(e, foes, {}))).toEqual(["b"]);
    });
    it("a tie goes to the lowest id, whatever the input order", () => {
      const foes = [foe("m", { willMod: 8 }), foe("b", { willMod: 8 }), foe("z", { willMod: 8 })];
      expect(ids(legalFoes(e, foes, {}))).toEqual(["b"]);
      expect(ids(legalFoes(e, [...foes].reverse(), {}))).toEqual(["b"]);
    });
    it("no living foe in range: nothing is offered; an unreadable Will modifier or liveness never wins", () => {
      expect(legalFoes(e, [foe("u", { living: false }), foe("far", { distanceFeet: 500 })], {})).toEqual([]);
      expect(legalFoes(e, [], {})).toEqual([]);
      expect(ids(legalFoes(e, [foe("x", { willMod: undefined }), foe("y", { willMod: 3, living: undefined }), foe("ok", { willMod: -1 })], {}))).toEqual(["ok"]);
    });
    it("the foe this ability already marks is not picked again (the pick is then the next-highest)", () => {
      const foes = [foe("a", { willMod: 6 }), foe("b", { willMod: 11 })];
      expect(ids(legalFoes(e, foes, { currentFoeId: "b" }))).toEqual(["a"]);
    });
  });
  it("never mutates its inputs and tolerates missing arguments", () => {
    const foes = Object.freeze([Object.freeze(foe("a"))]);
    expect(ids(legalFoes(Object.freeze(entry()), foes, Object.freeze({})))).toEqual(["a"]);
    expect(legalFoes(entry(), undefined, undefined)).toEqual([]);
    expect(legalFoes(null, foes, {})).toEqual([]);
  });
});

describe("allyAudience", () => {
  const ally = (id, over = {}) => ({ id, canHear: true, understands: true, canSee: true, unconscious: false, ...over });
  const withAllies = (audience, understand = false) => entry({ allyEffect: { uuid: "Compendium.pf2e.bestiary-effects.Item.BBBBBBBBBBBBBBBB", audience, understand } });
  it("an entry without an ally effect shares with no one", () => {
    expect(allyAudience(entry(), [ally("a")])).toEqual([]);
  });
  it("hear: a deaf ally is out even when it sees the caster", () => {
    const e = withAllies("hear");
    expect(ids(allyAudience(e, [ally("ok"), ally("deaf", { canHear: false }), ally("unknown", { canHear: undefined })]))).toEqual(["ok"]);
  });
  it("hear with understand: an ally who hears but shares no language is out", () => {
    const e = withAllies("hear", true);
    expect(ids(allyAudience(e, [ally("ok"), ally("foreign", { understands: false })]))).toEqual(["ok"]);
    expect(ids(allyAudience(withAllies("hear", false), [ally("foreign", { understands: false })]))).toEqual(["foreign"]);
  });
  it("see: an ally with no line of sight to the caster is out", () => {
    expect(ids(allyAudience(withAllies("see"), [ally("ok"), ally("unseen", { canSee: false }), ally("deafButSees", { canHear: false })]))).toEqual(["ok", "deafButSees"]);
  });
  it("hearOrSee: either suffices; neither excludes; understanding applies only to the hearing path", () => {
    const e = withAllies("hearOrSee", true);
    const allies = [ally("both"), ally("deaf", { canHear: false }), ally("unseen", { canSee: false }), ally("foreignUnseen", { canSee: false, understands: false }), ally("neither", { canHear: false, canSee: false })];
    expect(ids(allyAudience(e, allies))).toEqual(["both", "deaf", "unseen"]);
  });
  it("an unconscious, dying or defeated ally gets no mark, whatever it hears", () => {
    const e = withAllies("hearOrSee");
    expect(ids(allyAudience(e, [ally("ok"), ally("out", { unconscious: true }), ally("dying", { dying: true }), ally("dead", { defeated: true })]))).toEqual(["ok"]);
  });
  it("an ally already marked with this foe is not given the effect twice", () => {
    expect(ids(allyAudience(withAllies("hearOrSee"), [ally("ok"), ally("has", { alreadyMarked: true })]))).toEqual(["ok"]);
  });
});

describe("markEffectsToRemove", () => {
  const effect = (id, flags) => ({ id, flags: flags === undefined ? {} : { [MODULE_ID]: flags } });
  it("returns only the effects this ability's family created (by the markedBy flag)", () => {
    expect(MARKED_BY_FLAG).toBe("markedBy");
    const effects = [
      effect("mine", { [MARKED_BY_FLAG]: "guiding-words", agentSelfEffect: true }),
      effect("other", { [MARKED_BY_FLAG]: "denounce" }),
      effect("featHuntPrey", { agentSelfEffect: true, markTargetTokenUuid: "Scene.s.Token.t" }),
      effect("plain", undefined),
      { id: "noFlags" },
      null,
    ];
    expect(effects.length).toBe(6);
    expect(markEffectsToRemove(effects, "guiding-words").map((e) => e.id)).toEqual(["mine"]);
    expect(markEffectsToRemove(effects, "denounce").map((e) => e.id)).toEqual(["other"]);
    expect(markEffectsToRemove(effects, "hunt-prey")).toEqual([]);
  });
  it("with a caster id it also requires that caster, so one caster's re-designation never ends another's allied marks", () => {
    expect(MARK_CASTER_FLAG).toBe("markCasterId");
    const effects = [
      effect("a1", { [MARKED_BY_FLAG]: "guiding-words", [MARK_CASTER_FLAG]: "casterA" }),
      effect("b1", { [MARKED_BY_FLAG]: "guiding-words", [MARK_CASTER_FLAG]: "casterB" }),
      effect("legacy", { [MARKED_BY_FLAG]: "guiding-words" }),
    ];
    expect(markEffectsToRemove(effects, "guiding-words", "casterA").map((e) => e.id)).toEqual(["a1"]);
    expect(markEffectsToRemove(effects, "guiding-words").map((e) => e.id)).toEqual(["a1", "b1", "legacy"]);
  });
  it("an empty slug or a non-list removes nothing", () => {
    expect(markEffectsToRemove([effect("x", { [MARKED_BY_FLAG]: "" })], "")).toEqual([]);
    expect(markEffectsToRemove(undefined, "x")).toEqual([]);
  });
});

describe("validateMarkedTable", () => {
  const good = () => entry({ allyEffect: { uuid: "Compendium.pf2e.bestiary-effects.Item.BBBBBBBBBBBBBBBB", audience: "hearOrSee", understand: false }, riders: ["demoralize"] });
  const table = (...entries) => ({ version: 1, entries });
  const problemsOf = (e, opts) => validateMarkedTable(table(e), opts).problems.join(" | ");
  it("accepts a well-formed entry, with and without an ally effect", () => {
    const r = validateMarkedTable(table(good(), entry({ key: "marked-target|other", name: "Other", descriptionHash: "1111111111111a", fixture: { name: "Other", cost: 1, descriptionHash: "1111111111111a" } })));
    expect(r.problems).toEqual([]);
    expect(r.entries).toHaveLength(2);
  });
  it("rejects a table that is not an object with an entries list", () => {
    expect(validateMarkedTable(null).problems.length).toBe(1);
    expect(validateMarkedTable({ entries: "x" }).entries).toEqual([]);
  });
  it("rejects a bad key, hash, cost, slug, constraint, rider, audience, effect link, fixture and an unknown field", () => {
    const bad = {
      "key must be": { key: "nope" },
      "descriptionHash": { descriptionHash: "xyz" },
      "cost": { cost: 4 },
      "abilitySlug": { abilitySlug: "Not A Slug" },
      "markSlug": { markSlug: "" },
      "requires": { target: { requires: "smell" } },
      "rangeFeet": { target: { requires: "any", rangeFeet: 0 } },
      "pick": { target: { requires: "any", pick: "lowestWill" } },
      "casterEffectUuid": { casterEffectUuid: "Compendium.pf2e.bestiary-effects.Item.Effect: Name Form" },
      "rider": { riders: ["fly"] },
      "audience": { allyEffect: { uuid: "Compendium.pf2e.bestiary-effects.Item.BBBBBBBBBBBBBBBB", audience: "smell", understand: false } },
      "allyEffect: understand": { allyEffect: { uuid: "Compendium.pf2e.bestiary-effects.Item.BBBBBBBBBBBBBBBB", audience: "hear" } },
      "allyEffect: uuid": { allyEffect: { uuid: "nope", audience: "hear", understand: false } },
      "selfGains": { selfGains: "no" },
      "reviewer": { reviewer: "" },
      "fixture": { fixture: { name: "Test Mark", cost: 1, descriptionHash: "ffffffffffffff" } },
      "unknown field": { surprise: true },
    };
    for (const [needle, over] of Object.entries(bad)) {
      const r = validateMarkedTable(table({ ...good(), ...over }));
      expect(r.entries, needle).toEqual([]);
      expect(r.problems.join(" | "), needle).toContain(needle);
    }
  });
  it("rejects duplicate keys and duplicate name+hash pins; the rest still load", () => {
    const a = good();
    const dupKey = { ...good(), name: "B", descriptionHash: "2222222222222b", fixture: { name: "B", cost: 1, descriptionHash: "2222222222222b" } };
    const dupPin = { ...good(), key: "marked-target|c" };
    const r = validateMarkedTable(table(a, dupKey, dupPin));
    expect(r.entries).toEqual([a]);
    expect(r.problems.join(" | ")).toContain("duplicate key");
    expect(r.problems.join(" | ")).toContain("duplicate name and descriptionHash");
  });
  describe("with the linked effects' rules (the completeness check)", () => {
    const rulesOf = (map) => (uuid) => map[uuid.split(".").at(-1)] ?? null;
    const mark = (slug) => ({ key: "TokenMark", slug });
    const ok = { AAAAAAAAAAAAAAAA: [mark("test-mark"), { key: "FlatModifier" }], BBBBBBBBBBBBBBBB: [mark("test-mark")] };
    it("accepts effects that carry exactly one TokenMark with the entry's slug", () => {
      expect(problemsOf(good(), { effectRules: rulesOf(ok) })).toBe("");
    });
    it("rejects an effect with no TokenMark rule, or several, or a different slug, or one that cannot be read", () => {
      for (const [label, rules, needle] of [
        ["none", [{ key: "FlatModifier" }], "no TokenMark"],
        ["several", [mark("test-mark"), mark("test-mark")], "2 TokenMark"],
        ["slugless", [{ key: "TokenMark" }], "slug"],
        ["other slug", [mark("someone-elses")], "slug"],
        ["unreadable", null, "unreadable"],
      ]) {
        const r = validateMarkedTable(table(good()), { effectRules: rulesOf({ ...ok, AAAAAAAAAAAAAAAA: rules }) });
        expect(r.entries, label).toEqual([]);
        expect(r.problems.join(" | "), label).toContain(needle);
      }
    });
    it("the ally effect is checked the same way", () => {
      const r = validateMarkedTable(table(good()), { effectRules: rulesOf({ ...ok, BBBBBBBBBBBBBBBB: [{ key: "FlatModifier" }] }) });
      expect(r.entries).toEqual([]);
      expect(r.problems.join(" | ")).toContain("allyEffect");
    });
  });
});

describe("the loaded table", () => {
  it("is empty and inert until loaded; setMarkedTable is the test seam", () => {
    expect(getMarkedTable()).toEqual([]);
    expect(markedEntryFor({ name: "x", system: { description: { value: "<p>x</p>" } } })).toBeNull();
    const e = entry();
    setMarkedTable([e]);
    expect(getMarkedTable()).toEqual([e]);
    setMarkedTable(null);
    expect(getMarkedTable()).toEqual([]);
  });
  it("loadMarkedTable validates, caches, and never rejects (a failure yields no entries and is not cached)", async () => {
    const e = entry();
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ version: 1, entries: [e, { key: "bad" }] }) }));
    vi.stubGlobal("fetch", fetchMock);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadMarkedTable()).toEqual([e]);
    expect(fetchMock).toHaveBeenCalledWith(`modules/${MODULE_ID}/data/npc-marked-target-abilities.json`);
    expect(await loadMarkedTable()).toEqual([e]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalled();
    setMarkedTable(null);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 })));
    expect(await loadMarkedTable()).toEqual([]);
    expect(getMarkedTable()).toEqual([]);
    errors.mockRestore();
  });
});
