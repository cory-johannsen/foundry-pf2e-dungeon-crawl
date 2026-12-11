import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { PREDICATE_TYPES } from "../scripts/creature-events.mjs";
import {
  validateChooseOneTable, matchChooseOneEntry, expandOptions, outcomeFor, LEFT_OUT, PASSIVE_ROWS_LEFT_OUT, EXCLUDED_OPTION_REASONS,
} from "../scripts/npc-choose-one.mjs";

// #1701 Task 2: the reviewed choose-one table, pinned per item by descriptionHash, against the real pf2e items
// (tests/fixtures/npc-choose-one-slice.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-choose-one-slice.json");
const raw = load("data/npc-choose-one-abilities.json");
const schema = load("data/schema/npc-choose-one-abilities.schema.json");
const { entries, problems } = validateChooseOneTable(raw);

const textOf = (f) => f.item.system.description.value;
const itemOf = (f, desc = textOf(f)) => ({ name: f.name, system: { description: { value: desc } } });
const rowOf = (actor) => slice.entries.find((f) => f.actor === actor);
const entryOf = (actor) => matchChooseOneEntry(entries, itemOf(rowOf(actor)));
const optionOf = (e, key) => e.options.find((o) => o.key === key);
const checks = (text) => [...text.matchAll(/@Check\[fortitude\|dc:(\d+)/g)].map((m) => Number(m[1]));
const healings = (text) => [...text.matchAll(/@Damage\[(\d+)\[healing\]\]/g)].map((m) => Number(m[1]));
const WICKED = ["Khurfel", "Urdefhan Blood Mage", "Urdefhan Death Scout", "Urdefhan Lasher", "Vischari", "Kharostan", "Urdefhan Dominator", "Urdefhan High Tormentor", "Urdefhan Hunter", "Urdefhan High Tormentor (PFS 4-11)"];
const DEBIL = ["Nai Yan Fei", "Thrune Agent", "Scarlet Triad Agent", "Drandle Dreng (9-10)", "Sizkmi"];

describe("the slice of real pf2e items", () => {
  it("holds the 13 slice creatures plus Drandle Dreng and Sizkmi, each hash true to its text", () => {
    expect(slice.entries).toHaveLength(15);
    expect(slice.entries.map((f) => f.actor).sort()).toEqual([...WICKED, ...DEBIL].sort());
    for (const f of [...slice.entries, ...slice.leftOut]) expect(descriptionHash(textOf(f)), f.actor).toBe(f.descriptionHash);
    expect(slice.entries.filter((f) => f.name === "Wicked Bite")).toHaveLength(10);
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(raw.entries.length);
  });
  it("has unique keys, a reviewer and its fixture on each entry", () => {
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) {
      expect(e.reviewer.length, e.key).toBeGreaterThan(40);
      expect(e.fixture).toEqual({ name: e.name, cost: e.cost, descriptionHash: e.descriptionHash });
    }
  });
  it("every real text matches exactly its own entry; a one-word change matches none", () => {
    for (const f of slice.entries) {
      const hits = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f)));
      expect(hits, f.actor).toHaveLength(1);
      expect(matchChooseOneEntry(entries, itemOf(f))).toBe(hits[0]);
      const changed = textOf(f).replace(/\b(last|Strike|jaws|off-guard|Off-Guard|debilitations?|chooses?|regains?|next)\b/i, "XXX");
      expect(changed).not.toBe(textOf(f));
      expect(matchChooseOneEntry(entries, itemOf(f, changed)), f.actor).toBeNull();
      expect(matchChooseOneEntry(entries, { ...itemOf(f), name: `${f.name}!` })).toBeNull();
    }
  });
  it("has one entry per distinct text (10 Wicked Bite, 5 free-action debilitations) and none the slice lacks", () => {
    expect(entries.filter((e) => e.kind === "wickedBite")).toHaveLength(10);
    expect(entries.filter((e) => e.kind === "debilitation")).toHaveLength(5);
    for (const e of entries) expect(slice.entries.some((f) => f.name === e.name && f.descriptionHash === e.descriptionHash), e.key).toBe(true);
  });
  it("uses only predicate kinds of creature-events.mjs", () => {
    for (const e of entries.filter((x) => x.requirements)) for (const p of e.requirements) expect(PREDICATE_TYPES, e.key).toContain(p.type);
  });
});

describe("Wicked Bite: DCs, heal amounts and conditions equal the item's own text", () => {
  const wicked = WICKED.map((actor) => ({ actor, e: entryOf(actor), text: textOf(rowOf(actor)) }));
  it("every Wicked Bite text has an entry of kind wickedBite with exactly two options", () => {
    for (const { actor, e } of wicked) {
      expect(e, actor).toBeTruthy();
      expect(e.kind).toBe("wickedBite");
      expect(e.options.map((o) => o.key)).toEqual(["drainBlood", "drainVitality"]);
    }
  });
  it("the save DC is the item's @Check (and every @Check in the text agrees)", () => {
    const want = { Khurfel: 28, "Urdefhan Blood Mage": 26, "Urdefhan Death Scout": 24, "Urdefhan Lasher": 25, Vischari: 25, Kharostan: 37, "Urdefhan Dominator": 33, "Urdefhan High Tormentor": 29, "Urdefhan Hunter": 32, "Urdefhan High Tormentor (PFS 4-11)": 29 };
    for (const { actor, e, text } of wicked) {
      expect(e.save, actor).toEqual({ stat: "fortitude", dc: want[actor] });
      expect([...new Set(checks(text))], actor).toEqual([want[actor]]);
    }
  });
  it("the Drain Blood heals are the item's @Damage healing amounts (5/10 or 10/20; Kharostan 20/40)", () => {
    const want = { Khurfel: [10, 20], "Urdefhan Blood Mage": [10, 20], "Urdefhan Death Scout": [5, 10], "Urdefhan Lasher": [10, 20], Vischari: [10, 20], Kharostan: [20, 40], "Urdefhan Dominator": [5, 10], "Urdefhan High Tormentor": [5, 10], "Urdefhan Hunter": [5, 10], "Urdefhan High Tormentor (PFS 4-11)": [10, 20] };
    for (const { actor, e, text } of wicked) {
      const blood = optionOf(e, "drainBlood");
      expect([blood.outcomes.failure.heal, blood.outcomes.criticalFailure.heal], actor).toEqual(want[actor]);
      expect(healings(text), actor).toEqual(want[actor]);
    }
  });
  it("Drain Blood is Drained 1 / 2 (Kharostan adds Doomed 1 / 2) and Drain Vitality Enfeebled 1 / 2 for an hour (Kharostan 2 / 3)", () => {
    for (const { actor, e, text } of wicked) {
      const k = actor === "Kharostan";
      expect(outcomeFor(optionOf(e, "drainBlood"), "failure").conditions, actor).toEqual(k ? [{ slug: "doomed", value: 1 }, { slug: "drained", value: 1 }] : [{ slug: "drained", value: 1 }]);
      expect(outcomeFor(optionOf(e, "drainBlood"), "criticalFailure").conditions, actor).toEqual(k ? [{ slug: "doomed", value: 2 }, { slug: "drained", value: 2 }] : [{ slug: "drained", value: 2 }]);
      expect(outcomeFor(optionOf(e, "drainVitality"), "failure").conditions, actor).toEqual([{ slug: "enfeebled", value: k ? 2 : 1, durationSeconds: 3600 }]);
      expect(outcomeFor(optionOf(e, "drainVitality"), "criticalFailure").conditions, actor).toEqual([{ slug: "enfeebled", value: k ? 3 : 2, durationSeconds: 3600 }]);
      expect(text, actor).toMatch(/for 1 hour/);
      expect(outcomeFor(optionOf(e, "drainBlood"), "success"), actor).toEqual({ conditions: [], heal: 0 });
    }
  });
  it("only the texts that mark Drain Vitality (necromancy) carry the trait: Khurfel's and Vischari's do not", () => {
    for (const { actor, e, text } of wicked) {
      const marked = /Drain Vitality<\/strong> \(necromancy\)|Drain Vitality \(necromancy\)/.test(text) || (actor === "Kharostan");
      expect(optionOf(e, "drainVitality").traits ?? [], actor).toEqual(marked ? ["necromancy"] : []);
      expect(optionOf(e, "drainBlood").traits, actor).toBeUndefined();
    }
    expect(entryOf("Khurfel").options[1].traits).toBeUndefined();
    expect(entryOf("Vischari").options[1].traits).toBeUndefined();
  });
  it("a requirement text asks for a damaging jaws Strike on the last action, one action; Kharostan is a trigger, free, once per round", () => {
    for (const { actor, e } of wicked) {
      if (actor === "Kharostan") {
        expect(e.trigger).toBe("ownStrikeHit");
        expect(e.requirements).toBeUndefined();
        expect(e.cost).toBe(0);
        expect(e.frequency).toBe("item");
        expect(rowOf(actor).item.system.frequency).toMatchObject({ max: 1, per: "round" });
        expect(rowOf(actor).item.system.actionType.value).toBe("free");
        expect(textOf(rowOf(actor))).toContain("<strong>Trigger</strong> Kharostan damages a creature with a jaws Strike");
      } else {
        expect(e.requirements, actor).toEqual([{ type: "lastActionWas", kind: "strike", limb: "jaws", damaged: true }]);
        expect(e.cost).toBe(1);
        expect(e.trigger).toBeUndefined();
        expect(rowOf(actor).item.system.actions.value).toBe(1);
      }
    }
  });
  it("a critical hit offers both (one save) and no non-critical hit does", () => {
    const e = entryOf("Urdefhan Hunter");
    expect(expandOptions(e, { critical: true }).map((o) => o.key)).toEqual(["drainBlood", "drainVitality", "both"]);
    expect(expandOptions(e).map((o) => o.key)).toEqual(["drainBlood", "drainVitality"]);
  });
});

describe("Debilitating Strike family: options are exactly what each item lists and the module can apply", () => {
  const keys = (actor) => entryOf(actor).options.map((o) => o.key);
  it("Nai Yan Fei, Drandle Dreng and Sizkmi offer Speed and Enfeebled; Thrune Agent likewise", () => {
    for (const a of ["Nai Yan Fei", "Drandle Dreng (9-10)", "Sizkmi", "Thrune Agent"]) expect(keys(a), a).toEqual(["speed", "enfeebled"]);
  });
  it("Scarlet Triad Agent offers Low Blow, Hamstring and Brow Gash, and not Deep Cut", () => {
    expect(keys("Scarlet Triad Agent")).toEqual(["enfeebled", "speed", "offGuard"]);
    expect(optionOf(entryOf("Scarlet Triad Agent"), "speed").effectUuid).toBe("Compendium.pf2e.bestiary-effects.Item.otUESSH8BDdPKHtb");
    expect(textOf(rowOf("Scarlet Triad Agent"))).toContain("otUESSH8BDdPKHtb");
  });
  it("the Speed effect UUID is the one the text links (Effect: Debilitating Strike) where it links one", () => {
    for (const a of ["Nai Yan Fei", "Thrune Agent"]) {
      expect(optionOf(entryOf(a), "speed").effectUuid, a).toBe("Compendium.pf2e.feat-effects.Item.yBTASi3FvnReAwHy");
      expect(textOf(rowOf(a)), a).toContain("yBTASi3FvnReAwHy");
    }
  });
  it("Enfeebled is Enfeebled 1 and Off-Guard has no value, as the text states", () => {
    for (const a of DEBIL) expect(optionOf(entryOf(a), "enfeebled").condition, a).toEqual({ slug: "enfeebled", value: 1 });
    expect(optionOf(entryOf("Scarlet Triad Agent"), "offGuard").condition).toEqual({ slug: "off-guard" });
    for (const a of DEBIL) expect(textOf(rowOf(a)), a).toMatch(/Enfeebled 1/);
  });
  it("the options the module cannot apply are listed as excluded with a reason and absent from the offered options", () => {
    const ex = (a) => (entryOf(a).excluded ?? []).map((x) => x.reason);
    expect(ex("Nai Yan Fei")).toEqual([EXCLUDED_OPTION_REASONS.noFlank, EXCLUDED_OPTION_REASONS.noCover]);
    expect(ex("Scarlet Triad Agent")).toEqual([EXCLUDED_OPTION_REASONS.deepCut]);
    expect(ex("Drandle Dreng (9-10)")).toEqual([EXCLUDED_OPTION_REASONS.noFlank]);
    expect(ex("Thrune Agent")).toEqual([]);
    expect(ex("Sizkmi")).toEqual([]);
    for (const a of DEBIL) for (const o of entryOf(a).options) expect(["speed", "enfeebled", "offGuard"]).toContain(o.key);
  });
  it("a trigger text is a free action on ownStrikeHit; Thrune Agent's requirement text reads the log", () => {
    for (const a of ["Nai Yan Fei", "Scarlet Triad Agent", "Drandle Dreng (9-10)", "Sizkmi"]) {
      expect(entryOf(a).trigger, a).toBe("ownStrikeHit");
      expect(textOf(rowOf(a)), a).toContain("<strong>Trigger</strong>");
    }
    const thrune = entryOf("Thrune Agent");
    expect(thrune.trigger).toBeUndefined();
    expect(thrune.requirements).toEqual([{ type: "lastActionWas", kind: "strike", success: true, target: { offGuardAtHit: true } }]);
    expect(thrune.cost).toBe(0);
    expect(textOf(rowOf("Thrune Agent"))).toContain("<strong>Requirements</strong>");
    for (const a of DEBIL) expect(rowOf(a).item.system.actionType.value, a).toBe("free");
  });
});

describe("what is left out", () => {
  it("Read the Cards, Warning Hoot, Unleash Psyche and the Sizkmi passive rows have no entry and are listed with reasons", () => {
    expect(LEFT_OUT.map((x) => x.name)).toEqual(["Read the Cards", "Warning Hoot", "Unleash Psyche"]);
    expect(PASSIVE_ROWS_LEFT_OUT.map((x) => `${x.creature}: ${x.name}`)).toEqual(["Sizkmi: Debilitating Strike", "Sizkmi: Precise Debilitations"]);
    for (const x of [...LEFT_OUT, ...PASSIVE_ROWS_LEFT_OUT]) expect(x.reason.length).toBeGreaterThan(20);
    expect(slice.leftOut).toHaveLength(5);
    for (const f of slice.leftOut) expect(matchChooseOneEntry(entries, itemOf(f)), `${f.actor}: ${f.name}`).toBeNull();
    expect(slice.leftOut.filter((f) => f.item.system.actionType.value === "passive").map((f) => f.actor)).toEqual(["Sizkmi", "Sizkmi"]);
  });
});
