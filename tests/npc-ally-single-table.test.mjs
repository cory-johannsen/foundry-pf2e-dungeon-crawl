import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateAllySingleTable, allySingleEntryFor, descriptorFromSingleEntry, getAllySingleTable, setAllySingleTable, LEFT_OUT,
} from "../scripts/npc-ally-single-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";

// #1759: the reviewed single-ally effect table (a buff, temp HP or a heal for one chosen ally), pinned per item by
// descriptionHash, against the real pf2e 8.7.2 items (tests/fixtures/npc-ally-single-slice.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-single-slice.json");
const raw = load("data/npc-ally-single-effects.json");
const schema = load("data/schema/npc-ally-single-effects.schema.json");
const { entries: allEntries, problems } = validateAllySingleTable(raw);
// #1673: the Interpose entries (bond-target) are checked in tests/npc-interpose-table.test.mjs against their own slice.
// #2271: the Theater Phantasm's Spotlight (a free action on its own bestiary) is checked in tests/dungeon-combat-spotlight.test.mjs against the real items.
const entries = allEntries.filter((e) => e.targetFilter !== "bond-target" && e.targetFilter !== "event-striker" && e.key !== "ally-single|spotlight-theater-phantasm");

const textOf = (f) => f.item.system.description.value;
const plain = (f) => textOf(f).replace(/<[^>]+>/g, " ").replace(/@Damage\[\(?([^\[\]]*?)\)?\[[^\]]*\]\]/g, "$1").replace(/\s+/g, " ");
const withText = (f, desc) => ({ ...f.item, system: { ...f.item.system, description: { value: desc } } });
const fixtureOf = (e) => slice.entries.find((f) => f.descriptionHash === e.descriptionHash);
const effectOf = (e) => slice.effects.find((x) => e.effectUuid?.endsWith(`.${x.id}`));
const entryNamed = (hash) => entries.find((e) => e.descriptionHash === hash);

afterEach(() => setAllySingleTable(null));

describe("the slice of real pf2e items", () => {
  it("holds the 22 built texts and the 27 left-out texts, each hashed as recorded", () => {
    expect(slice.entries).toHaveLength(22); // #1949: + Artificer's Command; #3042: + Bodyguard's Defense and the two Activate Defenses texts; #3224: + the Ninth Army Bodyguard's Defense
    const counts = {};
    for (const f of slice.entries) counts[f.name] = (counts[f.name] ?? 0) + 1;
    expect(counts).toEqual({
      "Activate Defenses": 2, "Artificer's Command": 1, "Bodyguard's Defense": 2, "Bosun's Command": 1, "Captain's Command": 1, "Damned Restoration": 1, "Inspiring Display": 2, "Leader's Command": 1, "Medic!": 1,
      "Plunderer's Command": 1, "Raise Defenses": 1, "Sting of the Lash": 1, "Word of Caution": 4, "Word of Heroism": 2, "Words of Encouragement": 1,
    });
    expect(slice.leftOut).toHaveLength(27); // #3042: Mend Soul moved to the grab-save table; + the never-offered texts of Living Shield, Fox's Wager, Gift of Hospitality, Pilgrim's Ward, Inspire Envoy, Inspiration and Bond in Light (#3224: the Ninth Army Bodyguard's Defense is an entry now, so it moved to slice.entries)
    for (const f of [...slice.entries, ...slice.leftOut]) expect(descriptionHash(textOf(f)), f.actors.join()).toBe(f.descriptionHash);
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(allEntries).toHaveLength(raw.entries.length);
  });
  it("has unique ally-single|<slug> keys, a reviewer and a matching fixture on each", () => {
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) {
      expect(e.reviewer.length).toBeGreaterThan(10);
      expect(e.fixture).toEqual({ name: e.name, cost: e.cost, descriptionHash: e.descriptionHash });
    }
  });
  it("every real text matches exactly its own entry; a one-word change or another name matches none", () => {
    expect(entries).toHaveLength(slice.entries.length);
    for (const f of slice.entries) {
      const hits = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f)));
      expect(hits, f.actors.join()).toHaveLength(1);
      expect(allySingleEntryFor(f.item, entries)).toBe(hits[0]);
      expect(hits[0].cost, f.actors.join()).toBe(f.item.system.actions.value ?? 0); // #1949: a free action has actions.value null
      const changed = textOf(f).replace(/\b(gains?|regains?|orders?|bandage|praises|inspire|within|until|for|an|a)\b/, "XXX");
      expect(changed, f.actors.join()).not.toBe(textOf(f));
      expect(allySingleEntryFor(withText(f, changed), entries), f.actors.join()).toBeNull();
      expect(allySingleEntryFor({ ...f.item, name: `${f.name}!` }, entries)).toBeNull();
    }
  });
  it("no left-out text has an entry", () => {
    for (const f of slice.leftOut) expect(allySingleEntryFor(f.item, entries), `${f.name} ${f.actors.join()}`).toBeNull();
  });
  it("is empty and inert until loaded", () => {
    expect(getAllySingleTable()).toEqual([]);
    expect(allySingleEntryFor(slice.entries[0].item)).toBeNull();
    setAllySingleTable(entries);
    expect(getAllySingleTable()).toBe(entries);
    expect(allySingleEntryFor(slice.entries[0].item)).toBeTruthy();
  });
});

describe("the validator", () => {
  const base = () => structuredClone(raw.entries.find((e) => e.key === "ally-single|medic"));
  const check = (mutate) => {
    const e = base();
    mutate(e);
    return validateAllySingleTable({ entries: [e] }).problems.join("\n");
  };
  it("rejects an entry with neither an effect nor a heal, an unknown targetFilter and an unknown field", () => {
    expect(check((e) => { delete e.heal; })).toMatch(/needs an effectUuid or a heal/);
    expect(check((e) => { e.targetFilter = "Not A Slug"; })).toMatch(/targetFilter/);
    expect(check((e) => { e.surprise = 1; })).toMatch(/unknown field "surprise"/);
  });
  it("rejects tempHp without its tracking effect, choices of fewer than two, and a bad window, range or requirement", () => {
    expect(check((e) => { e.tempHp = { amount: 5 }; })).toMatch(/tempHp needs the linked effect/);
    expect(check((e) => { e.effectUuid = "Compendium.pf2e.bestiary-effects.Item.WfiaKdXNSxC3POcs"; e.choices = [{ key: "a", label: "A", flag: "f", index: 0 }]; })).toMatch(/at least two options/);
    expect(check((e) => { e.immunityWindow = { seconds: 0, appliesTo: "benefited" }; })).toMatch(/seconds/);
    expect(check((e) => { e.immunityWindow = { seconds: 60, appliesTo: "self" }; })).toMatch(/appliesTo/);
    expect(check((e) => { e.rangeFeet = "far"; })).toMatch(/rangeFeet/);
    expect(check((e) => { e.requirements = [{ type: "lastActionWas", kind: "move" }]; })).toMatch(/reviewed requirement/);
    expect(check((e) => { e.heal.includeSelf = true; })).toMatch(/includeSelf/);
  });
  it("#2271: replacesPrevious and oncePerRound are booleans (true only), and replacesPrevious needs the linked effect it deletes", () => {
    const phantasm = () => structuredClone(raw.entries.find((e) => e.key === "ally-single|spotlight-theater-phantasm"));
    const problemsOf = (mutate) => { const e = phantasm(); mutate(e); return validateAllySingleTable({ entries: [e] }).problems.join("\n"); };
    expect(problemsOf(() => {})).toBe("");
    expect(problemsOf((e) => { e.replacesPrevious = "yes"; })).toMatch(/replacesPrevious must be true/);
    expect(problemsOf((e) => { e.replacesPrevious = false; })).toMatch(/replacesPrevious must be true/);
    expect(problemsOf((e) => { e.oncePerRound = 1; })).toMatch(/oncePerRound must be true/);
    expect(problemsOf((e) => { delete e.effectUuid; e.heal = { formula: "2d6", includeSelf: false, ignoreImmunity: true }; })).toMatch(/replacesPrevious needs a linked effect/);
    expect(check((e) => { e.replacesPrevious = true; })).toMatch(/replacesPrevious needs a linked effect/);
  });
  it("#2271: the JSON schema also accepts oncePerRound and replacesPrevious only as true", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const withField = (k, v) => { const t = structuredClone(raw); t.entries.find((e) => e.key === "ally-single|spotlight-theater-phantasm")[k] = v; return validate(t); };
    expect(withField("oncePerRound", true)).toBe(true);
    expect(withField("oncePerRound", false)).toBe(false);
    expect(withField("replacesPrevious", true)).toBe(true);
    expect(withField("replacesPrevious", "yes")).toBe(false);
  });
  it("drops a duplicate key or pin and keeps the rest", () => {
    const a = base();
    const dup = validateAllySingleTable({ entries: [a, structuredClone(a)] });
    expect(dup.entries).toHaveLength(1);
    expect(dup.problems.join()).toMatch(/duplicate key/);
    expect(validateAllySingleTable({}).problems).toHaveLength(1);
  });
});

describe("range, subject, effect and numbers equal the item's own text", () => {
  it("the radius is the number in the text, or 'reach' / 'adjacent' where the text says so", () => {
    for (const e of entries) {
      const t = plain(fixtureOf(e));
      if (e.rangeFeet === "reach") expect(t, e.key).toMatch(/within (?:its |their )?reach/);
      else if (e.rangeFeet === 5) expect(t, e.key).toMatch(/adjacent/);
      else if (/Word of|Display|Artificer|Bodyguard/.test(e.name)) expect(t, e.key).toMatch(new RegExp(`within ${e.rangeFeet} feet`));
      else expect(["Words of Encouragement", "Bosun's Command", "Leader's Command", "Plunderer's Command", "Captain's Command"], `${e.key}: a text with no range of its own`).toContain(e.name);
    }
  });
  it("the target filters follow the text: a kobold, a minion, an undead target, any creature otherwise", () => {
    const want = { "Inspiring Display": "kobold", "Sting of the Lash": "minion", "Damned Restoration": "undead", "Artificer's Command": "construct" }; // #1949
    for (const e of entries) expect(e.targetFilter, e.key).toBe(want[e.name] ?? "creature");
  });
  it("each effect is the one its text links, and its duration, bonus and temp HP match", () => {
    const want = {
      "Word of Heroism": { effect: "Effect: Word of Heroism", unit: "minutes", expiry: "turn-start" },
      "Word of Caution": { effect: "Effect: Word of Caution", unit: "rounds", expiry: "turn-start" },
      "Words of Encouragement": { effect: "Effect: Words of Encouragement", unit: "rounds", expiry: "turn-start" },
      "Bosun's Command": { effect: "Effect: Bosun's Command", unit: "rounds", expiry: "turn-end" },
      "Leader's Command": { effect: "Effect: Leader's Command", unit: "rounds", expiry: "turn-end" },
      "Plunderer's Command": { effect: "Effect: Bosun's Command", unit: "rounds", expiry: "turn-end" },
      "Captain's Command": { effect: "Effect: Bosun's Command", unit: "rounds", expiry: "turn-end" },
      "Sting of the Lash": { effect: "Effect: Sting of the Lash", unit: "hours", expiry: "turn-start", value: 24 },
      "Damned Restoration": { effect: "Effect: Damned Restoration", unit: "rounds", expiry: "turn-start" },
      "Inspiring Display": { effect: "Effect: Inspiring Display", unit: "rounds", expiry: "turn-start" },
      "Raise Defenses": { effect: "Effect: Raise Defenses", unit: "rounds", expiry: "turn-start" }, // #2270
      "Bodyguard's Defense": { effect: "Effect: Bodyguard's Defense", unit: "rounds", expiry: "turn-start" }, // #3042
      "Activate Defenses": { effect: "Effect: Activate Defenses", unit: "rounds", expiry: "turn-start" }, // #3042
      "Artificer's Command": { effect: "Effect: Artificer's Command", unit: "rounds", expiry: "turn-start" }, // #1949
    };
    for (const e of entries) {
      const w = want[e.name];
      if (!w) {
        expect(e.name, "heal-only").toBe("Medic!");
        expect(e.effectUuid).toBeUndefined();
        continue;
      }
      // #2270: the Clockwork Infantry's Raise Defenses links its effect by `system.selfEffect` (name), not by a link in the text
      if (e.name === "Raise Defenses") expect(fixtureOf(e).item.system.selfEffect, e.key).toMatchObject({ name: w.effect });
      else expect(textOf(fixtureOf(e)), e.key).toContain(`${w.effect}]`);
      const x = effectOf(e);
      expect(x, e.key).toBeTruthy();
      expect(x.name, e.key).toBe(w.effect);
      expect(x.system.duration.unit, e.key).toBe(w.unit);
      expect(x.system.duration.expiry, e.key).toBe(w.expiry);
      expect(x.system.duration.value, e.key).toBe(w.value ?? 1);
    }
  });
  it("a temp HP entry's amount is the text's and the effect's TempHP rule", () => {
    for (const e of entries.filter((x) => x.tempHp)) {
      expect(plain(fixtureOf(e)), e.key).toMatch(new RegExp(`gains ${e.tempHp.amount} temporary Hit Points`));
      expect(effectOf(e).system.rules.find((r) => r.key === "TempHP").value, e.key).toBe(e.tempHp.amount);
    }
  });
  it("a heal formula is the text's own enricher", () => {
    expect(entries.filter((x) => x.heal).map((e) => [e.name, e.heal.formula])).toEqual([["Medic!", "5d8+20"], ["Damned Restoration", "2d6"]]);
    expect(textOf(fixtureOf(entryNamed("18484f01ec6a75")))).toContain("(5d8+20)[healing]");
    expect(textOf(fixtureOf(entryNamed("065b4cdf441f74")))).toContain("2d6[healing]");
  });
  it("the immunity windows are the durations the text names", () => {
    const windows = Object.fromEntries(entries.filter((x) => x.immunityWindow).map((e) => [e.name, e.immunityWindow.seconds]));
    expect(windows).toEqual({ "Words of Encouragement": 600, "Sting of the Lash": 86400, "Medic!": 86400 });
    expect(plain(fixtureOf(entryNamed("0eeb68e2c1c760")))).toContain("immune to this ability for 10 minutes");
    expect(plain(fixtureOf(entryNamed("091cf07e6eef41")))).toContain("immune to Sting of the Lash for 24 hours");
    expect(plain(fixtureOf(entryNamed("18484f01ec6a75")))).toContain("immune to this ability for 1 day");
  });
  it("a bonus or resistance the effect reads from its origin item equals the number in the text", () => {
    const flagValue = (f, path) => f.item.system.rules.find((r) => r.path === path)?.value;
    for (const e of entries.filter((x) => /^Word of/.test(x.name))) {
      const f = fixtureOf(e);
      const text = plain(f);
      if (e.name === "Word of Heroism") expect(text, e.key).toContain(`+${flagValue(f, "flags.system.wordOfHeroismBonus")} status bonus`);
      else expect(text, e.key).toContain(`resistance ${flagValue(f, "flags.system.wordOfCautionResistance")} to all other damage`);
    }
  });
  it("each Command choice names the option of the effect's own ChoiceSet its label says", () => {
    const sel = (c, x) => {
      const set = x.system.rules.find((r) => r.key === "ChoiceSet" && r.flag === c.flag);
      return set.choices[c.index].value;
    };
    for (const e of entries.filter((x) => x.choices)) {
      const x = effectOf(e);
      const [attack, speed] = e.choices.map((c) => sel(c, x));
      expect([attack.selector, attack.modifier ?? attack.value]).toEqual([expect.stringMatching(/^attack/), 2]);
      expect([speed.selector, speed.modifier ?? speed.value]).toEqual(["all-speeds", 10]);
      expect(e.choices.map((c) => c.key)).toEqual(["attack", "speed"]);
      expect(plain(fixtureOf(e))).toMatch(/\+2 status bonus to attack rolls or a \+10-foot status bonus to their Speeds/);
    }
  });
  it("Inspiring Display requires the previous action to be a Cast a Spell, as its text does", () => {
    for (const e of entries.filter((x) => x.name === "Inspiring Display")) {
      expect(e.requirements).toEqual([{ type: "lastActionWas", kind: "cast" }]);
      expect(plain(fixtureOf(e))).toMatch(/previous action was to Cast a Spell/);
    }
    expect(entries.filter((x) => x.requirements).map((x) => x.name)).toEqual(["Inspiring Display", "Inspiring Display"]);
  });
});

// #3122: a reviewed `effectTraits` list makes the target path honour trait immunity; only Inspiring Display carries it (the other rows are #3130's).
describe("effectTraits (#3122)", () => {
  it("both Inspiring Display rows carry exactly the emotion and mental traits of the real item, and no other row carries the field", () => {
    for (const e of entries.filter((x) => x.name === "Inspiring Display")) {
      const itemTraits = fixtureOf(e).item.system.traits.value;
      expect(e.effectTraits).toEqual(["emotion", "mental"].filter((t) => itemTraits.includes(t)));
      expect(e.effectTraits).toEqual(["emotion", "mental"]);
    }
    expect(allEntries.filter((x) => x.effectTraits).map((x) => x.name)).toEqual(["Inspiring Display", "Inspiring Display"]);
  });
  it("the descriptor passes the list on as params.effectTraits, and nothing for a row without it", () => {
    const display = entries.find((x) => x.name === "Inspiring Display");
    expect(descriptorFromSingleEntry(display).params.effectTraits).toEqual(["emotion", "mental"]);
    expect(descriptorFromSingleEntry(entries.find((x) => !x.effectTraits)).params.effectTraits).toBeUndefined();
  });
  it("the validator and the schema reject a bad list", () => {
    const base = structuredClone(raw.entries.find((x) => x.name === "Inspiring Display"));
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    for (const bad of [[], "mental", ["fire"], ["mental", "mental"], [1], ["emotion", "mental", "fear"]]) {
      const doc = { ...raw, entries: [{ ...base, effectTraits: bad }] };
      expect(validateAllySingleTable(doc).entries, JSON.stringify(bad)).toEqual([]);
      expect(validate(doc), JSON.stringify(bad)).toBe(false);
    }
    const ok = { ...raw, entries: [{ ...base, effectTraits: ["mental"] }] };
    expect(validateAllySingleTable(ok).problems).toEqual([]);
    expect(validate(ok)).toBe(true);
  });
});

describe("the left-out texts", () => {
  it("every left-out name is a documented LEFT_OUT row with a reason, and every LEFT_OUT row has a real text", () => {
    const names = new Set(slice.leftOut.map((f) => f.name));
    expect([...names].sort()).toEqual(LEFT_OUT.map((l) => l.name).sort());
    for (const l of LEFT_OUT) expect(l.reason.length, l.name).toBeGreaterThan(30);
  });
  it("Serve Tea, Profane Gift and Restore My Masterpiece are not parsed as a buff by the regex parser either", () => {
    for (const f of slice.leftOut.filter((x) => ["Serve Tea", "Profane Gift", "Restore My Masterpiece"].includes(x.name))) { // #3042: Mend Soul is a grab-save heldHeal entry now
      const d = parseSelfAbility({ ...f.item, system: { ...f.item.system, actions: f.item.system.actions ?? { value: 1 } } });
      expect(d?.family === "allyEffectSingle" ? d.params.effectUuid : null, f.name).toBeNull();
    }
  });
});

describe("descriptorFromSingleEntry", () => {
  it("builds the allyEffectSingle descriptor shape the regex parser builds, plus the entry's extras", () => {
    const e = entryNamed("0e12d5bc429e4b");
    const d = descriptorFromSingleEntry(e, fixtureOf(e).item);
    expect(d).toMatchObject({
      family: "allyEffectSingle", cost: 1, frequency: null, conditions: [], rechargeFormula: null, crossRecharge: null, glowRider: false, corpse: null,
      requirements: [{ type: "lastActionWas", kind: "cast" }],
      params: { rangeFeet: 30, targetFilter: "kobold", effectUuid: e.effectUuid, filters: [{ type: "hears", understand: true }], tempHp: { amount: 4 } },
      allySingleEntryKey: e.key,
    });
    expect(Object.keys(d.params).sort()).toEqual(["effectTraits", "effectUuid", "filters", "rangeFeet", "targetFilter", "tempHp"]);
  });
  it("a per-round frequency is replaced by the one-round recharge (#2725); a per-day frequency with no remaining value counts as unspent, one with a value is kept", () => {
    const woh = entryNamed("098353c29d9496");
    expect(descriptorFromSingleEntry(woh, fixtureOf(woh).item)).toMatchObject({ frequency: null, rechargeFormula: "1" });
    const bosun = entryNamed("1028466d6d3999");
    expect(descriptorFromSingleEntry(bosun, { system: { frequency: { max: 1, per: "round", value: 0 } } })).toMatchObject({ frequency: null, rechargeFormula: "1" });
    expect(descriptorFromSingleEntry(bosun, { system: { frequency: { max: 2, per: "day" } } }).frequency).toEqual({ max: 2, per: "day", value: 2 });
    expect(descriptorFromSingleEntry(bosun, { system: { frequency: { max: 2, per: "day", value: 1 } } }).frequency).toEqual({ max: 2, per: "day", value: 1 });
  });
  it("carries choices, heal and window", () => {
    const d = descriptorFromSingleEntry(entryNamed("1028466d6d3999"));
    expect(d.params.choices.map((c) => c.key)).toEqual(["attack", "speed"]);
    const m = descriptorFromSingleEntry(entryNamed("18484f01ec6a75"));
    expect(m.params).toEqual({ rangeFeet: 5, targetFilter: "creature", heal: { formula: "5d8+20", includeSelf: false, ignoreImmunity: true }, immunityWindow: { seconds: 86400, appliesTo: "benefited" } });
  });
});

describe("#1949: the lowerLevelThanSelf and perceivesUser filters", () => {
  const artificer = () => structuredClone(raw.entries.find((e) => e.key === "ally-single|artificers-command"));
  const problemsOf = (mutate) => { const e = artificer(); expect(e, "the Artificer's Command entry exists").toBeTruthy(); mutate(e); return validateAllySingleTable({ entries: [e] }).problems.join("\n"); };
  it("the Artificer's Command entry validates (no extra keys on either filter) and against the JSON schema", () => {
    expect(artificer()).toBeTruthy();
    expect(problemsOf(() => {})).toBe("");
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
  });
  it("rejects an extra key on a new filter and any other filter type, and still accepts hears", () => {
    expect(problemsOf((e) => { e.filters[0].value = 1; })).toMatch(/lowerLevelThanSelf/);
    expect(problemsOf((e) => { e.filters[1].understand = true; })).toMatch(/perceivesUser/);
    expect(problemsOf((e) => { e.filters.push({ type: "living" }); })).toMatch(/reviewed filter/);
    expect(problemsOf((e) => { e.filters.push({ type: "hears", understand: false }); })).toBe("");
  });
  it("#3224: userSeesAndHearsTarget is a reviewed parameterless filter (an extra key is rejected, in the validator and the schema)", () => {
    expect(problemsOf((e) => { e.filters.push({ type: "userSeesAndHearsTarget" }); })).toBe("");
    expect(problemsOf((e) => { e.filters.push({ type: "userSeesAndHearsTarget", understand: true }); })).toMatch(/userSeesAndHearsTarget/);
    expect(problemsOf((e) => { e.filters.push({ type: "living" }); })).toMatch(/userSeesAndHearsTarget/); // the message names the filter
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const mutated = (mutate) => { const t = structuredClone(raw); const e = t.entries.find((x) => x.key === "ally-single|artificers-command"); mutate(e); return validate(t); };
    expect(mutated((e) => { e.filters.push({ type: "userSeesAndHearsTarget" }); })).toBe(true);
    expect(mutated((e) => { e.filters.push({ type: "userSeesAndHearsTarget", understand: true }); })).toBe(false);
  });
  it("the JSON schema rejects the same shapes", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const mutated = (mutate) => { const t = structuredClone(raw); const e = t.entries.find((x) => x.key === "ally-single|artificers-command"); expect(e, "the Artificer's Command entry exists").toBeTruthy(); mutate(e); return validate(t); };
    expect(mutated(() => {})).toBe(true);
    expect(mutated((e) => { e.filters[0].value = 1; })).toBe(false);
    expect(mutated((e) => { e.filters.push({ type: "living" }); })).toBe(false);
  });
  it("a changed text or name drops the entry; the real item matches it once", () => {
    const f = slice.entries.find((x) => x.name === "Artificer's Command");
    expect(allySingleEntryFor(f.item, entries)?.key).toBe("ally-single|artificers-command");
    expect(allySingleEntryFor(withText(f, textOf(f).replace("lower than hers", "lower than his")), entries)).toBeNull();
  });
});
