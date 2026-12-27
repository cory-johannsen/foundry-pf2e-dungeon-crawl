import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  formDropsCandidate, formRestrictionOf, formExecutionRefusal, formNote, dropFormRestricted,
  CANDIDATE_TYPE_CLASS, FEAT_KIND_CLASS, ITEM_ACTIVATION_ITEM_TYPES,
} from "../scripts/form-state.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

// #1554: the cast-spell / activate-item / manipulate-action form restrictions.

const src = (f) => readScriptText(new URL(`../scripts/${f}`, import.meta.url), "utf8");
const MODULE_ID = "pf2e-dungeon-crawl";
const actorIn = (restricts, items = {}, name = "Sand Form") => {
  const form = { slug: "sand-form", name, effectUuid: "Actor.a.Item.fx1", restricts };
  const map = new Map([["fx1", {}], ...Object.entries(items)]);
  return { items: map, getFlag: (ns, k) => (ns === MODULE_ID && k === "form" && restricts ? form : undefined), unsetFlag: async () => {} };
};
const itemOf = (actor) => (id) => actor.items.get(id) ?? null;
const item = (type, traits = []) => ({ type, system: { traits: { value: traits } } });

// One representative candidate per type/kind emitted anywhere.
const SPELL_TYPES = ["cast", "castArea", "castAreaTier", "castAttack", "castAutoHitAreaTier", "castBuff", "castChain", "castDebuff", "castDualArea", "castDualHarm", "castDualHeal", "castHeal", "castTargetCount"];
const FEAT = (kind, extra = {}) => ({ id: `feat:${kind}`, type: "feat", kind, itemId: `ft-${kind}`, traits: [], ...extra });

describe("candidate classification is exhaustive (#1554)", () => {
  // Types the candidate builders emit, found by scanning their source so a new one fails here.
  const scan = (file) => [...src(file).matchAll(/\btype: ['"]([A-Za-z]+)['"]/g)].map((m) => m[1]);
  // `type:` hits in these files that are not candidate types (rule elements, doc comments).
  const NOT_CANDIDATES = new Set(["action", "status", "fly"]);
  const emitted = new Set([
    ...["agent-candidates.mjs", "sustained-effects.mjs", "save-outcome-hooks.mjs", "area-move.mjs", "aura-linked-save.mjs", "npc-prose-abilities.mjs"].flatMap(scan),
    ...Object.keys(Object.fromEntries([...src("npc-summon-vocabulary.mjs").match(/TYPE_RANK = \{([^}]*)\}/)[1].matchAll(/(\w+):/g)].map((m) => [m[1], 1]))),
    // dungeon-combat.mjs builds the summon-vocabulary entries inline.
    ...[...src("dungeon-combat.mjs").matchAll(/\btype: "(npcSummon|dismissSummon|commandMinion|areaMove|solidifyMist)"/g)].map((m) => m[1]),
  ].filter((t) => !NOT_CANDIDATES.has(t)));

  it("scans a plausible set (guards the scan itself)", () => {
    for (const t of ["strike", "cast", "feat", "npcSelf", "sustain", "suppressCurse", "npcSummon", "escapeRune", "endTurn"]) expect(emitted.has(t), t).toBe(true);
  });

  it("every emitted candidate type is classified", () => {
    const missing = [...emitted].filter((t) => !Object.hasOwn(CANDIDATE_TYPE_CLASS, t));
    expect(missing).toEqual([]);
  });

  it("every feat kind is classified", () => {
    const text = src("agent-candidates.mjs");
    const kinds = new Set([
      ...[...text.matchAll(/\bkind: ['"]([A-Za-z]+)['"]/g)].map((m) => m[1]),
      ...text.match(/SPELLSTRIKE_KINDS = new Set\(\[([^\]]*)\]/)[1].split(",").map((s) => s.trim().replace(/['"]/g, "")),
    ]);
    expect(kinds.has("spellshape") && kinds.has("targetedAction") && kinds.has("cascadingRay")).toBe(true);
    expect([...kinds].filter((k) => !Object.hasOwn(FEAT_KIND_CLASS, k))).toEqual([]);
  });

  it("classes are only spell or other, and the spell cast types are spells", () => {
    expect(new Set(Object.values(CANDIDATE_TYPE_CLASS))).toEqual(new Set(["spell", "other"]));
    for (const t of SPELL_TYPES) expect(CANDIDATE_TYPE_CLASS[t], t).toBe("spell");
  });
});

describe("formRestrictionOf (#1554)", () => {
  it("cast-spell: every spell type and the spellshape/spellstrike feat kinds, plus any candidate sourced from a spell item", () => {
    for (const type of SPELL_TYPES) expect(formRestrictionOf({ id: type, type, spellId: "sp" }, () => null), type).toContain("cast-spell");
    for (const kind of ["spellshape", "spellstrike", "spellstrikeRecharge", "cascadingRay"]) expect(formRestrictionOf(FEAT(kind), () => null), kind).toContain("cast-spell");
    expect(formRestrictionOf({ id: "s", type: "npcSummon", itemId: "i1" }, () => item("spell"))).toContain("cast-spell");
    expect(formRestrictionOf({ id: "s", type: "npcSummon", itemId: "i1" }, () => item("action"))).not.toContain("cast-spell");
  });

  it("activate-item: a candidate sourced from an equipment or consumable item, not from an action or feat", () => {
    for (const t of ITEM_ACTIVATION_ITEM_TYPES) expect(formRestrictionOf({ id: "a", type: "npcAbility", itemId: "i1" }, () => item(t)), t).toContain("activate-item");
    for (const t of ["action", "feat", "melee", "spell"]) expect(formRestrictionOf({ id: "a", type: "npcAbility", itemId: "i1" }, () => item(t)), t).not.toContain("activate-item");
    expect(formRestrictionOf({ id: "a", type: "npcAbility", itemId: "gone" }, () => null)).toEqual([]);
  });

  it("manipulate-action: attack-trait candidates (Strikes included) and attack/manipulate traits from the candidate or its item", () => {
    for (const c of [{ type: "strike" }, { type: "multiStrike" }, { type: "npcStrike" }, { type: "castAttack" }, { type: "maneuver", slug: "trip" }, FEAT("composite"), FEAT("targetedAction", { attack: true }), { type: "npcMove", kind: "strike" }]) {
      expect(formRestrictionOf({ id: "x", ...c }, () => null), JSON.stringify(c)).toContain("manipulate-action");
    }
    expect(formRestrictionOf({ id: "x", type: "npcAbility", itemId: "i1" }, () => item("action", ["manipulate"]))).toContain("manipulate-action");
    expect(formRestrictionOf({ id: "x", type: "npcAbility", itemId: "i1" }, () => item("action", ["attack", "fire"]))).toContain("manipulate-action");
    expect(formRestrictionOf({ id: "x", type: "npcSelf", itemId: "i1", traits: ["manipulate"] }, () => null)).toContain("manipulate-action");
    // No attack/manipulate: stays. A missing item or missing trait list never drops.
    expect(formRestrictionOf({ id: "x", type: "npcAbility", itemId: "i1" }, () => item("action", ["concentrate"]))).toEqual([]);
    expect(formRestrictionOf({ id: "x", type: "npcAbility", itemId: "i1" }, () => null)).toEqual([]);
    expect(formRestrictionOf({ id: "x", type: "npcAbility", itemId: "i1" }, () => ({ type: "action", system: {} }))).toEqual([]);
    expect(formRestrictionOf({ id: "x", type: "maneuver", slug: "demoralize" }, () => null)).toEqual([]);
  });

  it("movement, seek, end turn and Dismiss are never restricted", () => {
    for (const c of [{ type: "stride" }, { type: "seek" }, { type: "endTurn" }, { type: "npcSelf", mode: "dismiss", itemId: "i1", traits: ["manipulate"] }]) {
      expect(formRestrictionOf({ id: "x", ...c }, () => item("action", ["manipulate", "attack"])), JSON.stringify(c)).toEqual([]);
    }
  });
});

describe("formDropsCandidate / dropFormRestricted (#1554)", () => {
  const spell = { id: "c1", type: "cast", spellId: "sp" };
  const strike = { id: "s1", type: "strike", actionSlug: "fist" };
  const move = { id: "m1", type: "stride" };
  const gesture = { id: "g1", type: "npcAbility", itemId: "i-man" };
  const calm = { id: "g2", type: "npcAbility", itemId: "i-calm" };
  const wand = { id: "w1", type: "npcAbility", itemId: "i-wand" };
  const items = { sp: item("spell"), "i-man": item("action", ["manipulate"]), "i-calm": item("action", ["concentrate"]), "i-wand": item("equipment") };
  const all = [spell, strike, move, gesture, calm, wand];
  const ids = (list) => list.map((c) => c.id);
  const run = (restricts) => { const a = actorIn(restricts, items); return ids(dropFormRestricted(all, a)); };

  it("cast-spell drops spells only", () => expect(run(["cast-spell"])).toEqual(["s1", "m1", "g1", "g2", "w1"]));
  it("activate-item drops item activations only, spells remain", () => expect(run(["activate-item"])).toEqual(["c1", "s1", "m1", "g1", "g2"]));
  it("manipulate-action drops the Strike and the manipulate ability; moves and others remain", () => expect(run(["manipulate-action"])).toEqual(["c1", "m1", "g2", "w1"]));
  it("all three together leave moves and the calm ability", () => expect(run(["cast-spell", "activate-item", "manipulate-action"])).toEqual(["m1", "g2"]));
  it("no form, or no restricts, returns the list itself", () => {
    expect(dropFormRestricted(all, actorIn(undefined, items))).toBe(all);
    expect(dropFormRestricted(all, actorIn([], items))).toBe(all);
  });

  it("Crystalline Dust Form and Vapor Form (melee/ranged only) keep every candidate, same objects in the same order", () => {
    const data = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
    const restrictSets = data.flatMap((e) => e.steps.filter((s) => s.op === "assumeForm" && s.restricts).map((s) => s.restricts))
      .filter((r) => r.every((x) => x === "melee-attack" || x === "ranged-attack")); // Sand Form (#1554) restricts more, covered above
    expect(restrictSets.length).toBeGreaterThan(0);
    for (const restricts of restrictSets) {
      const a = actorIn(restricts, items);
      const out = dropFormRestricted(all, a);
      expect(out.length).toBe(all.length);
      out.forEach((c, i) => expect(c).toBe(all[i]));
      for (const c of all) expect(formDropsCandidate(a, c, itemOf(a))).toBe(false);
    }
  });
});

describe("formExecutionRefusal (#1554)", () => {
  it("refuses a candidate chosen before the form began, naming what the form cannot do", () => {
    const a = actorIn(["cast-spell", "activate-item", "manipulate-action"], { sp: item("spell"), w: item("equipment"), m: item("action", ["manipulate"]) });
    expect(formExecutionRefusal(a, { type: "cast", spellId: "sp" }, itemOf(a))).toBe("in a form that cannot cast spells");
    expect(formExecutionRefusal(a, { type: "npcAbility", itemId: "w" }, itemOf(a))).toBe("in a form that cannot activate items");
    expect(formExecutionRefusal(a, { type: "npcAbility", itemId: "m" }, itemOf(a))).toBe("in a form that cannot use attack or manipulate actions");
    expect(formExecutionRefusal(a, { type: "stride" }, itemOf(a))).toBeNull();
    expect(formExecutionRefusal(actorIn(undefined), { type: "cast", spellId: "sp" }, itemOf(a))).toBeNull();
  });
});

describe("formNote (#1554)", () => {
  it("is unchanged for the melee/ranged restrictions", () => {
    expect(formNote(actorIn(["melee-attack", "ranged-attack"], {}, "Crystalline Dust Form"))).toBe("in Crystalline Dust Form: cannot Strike");
    expect(formNote(actorIn(["ranged-attack"], {}, "X"))).toBe("in X: cannot make ranged Strikes");
  });
  it("names every new restriction", () => {
    expect(formNote(actorIn(["cast-spell", "activate-item", "manipulate-action"]))).toBe("in Sand Form: cannot cast spells, cannot activate items, cannot use attack or manipulate actions");
    expect(formNote(actorIn(["melee-attack", "ranged-attack", "cast-spell"]))).toBe("in Sand Form: cannot Strike, cannot cast spells");
  });
});
