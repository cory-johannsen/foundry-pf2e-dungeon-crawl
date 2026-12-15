import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { renderPlain } from "../scripts/npc-self-parse.mjs";
import { validateDrainTable, drainEntryFor, LEFT_OUT, drainStep, drainCheckNeeded } from "../scripts/npc-drain.mjs";

// #1684: the reviewed drain table, pinned per item by descriptionHash, against the real
// pf2e 8.7.2 items (tests/fixtures/npc-drain-slice.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-drain-slice.json");
const raw = load("data/npc-drain-abilities.json");
const schema = load("data/schema/npc-drain-abilities.schema.json");
const { entries, problems } = validateDrainTable(raw);

const textOf = (f) => f.item.system.description.value;
const plain = (f) => renderPlain(textOf(f)).replace(/\s+/g, " ");
const hashOf = (f) => descriptionHash(textOf(f));
const itemOf = (f, desc = textOf(f)) => ({ name: f.name, system: { description: { value: desc } } });
const entryFor = (f) => drainEntryFor(itemOf(f), entries);
const DRINK = ["Drink Blood", "Drink Essence", "Slurp Blood"];
const isBloodHag = (f) => f.name === "Drain Blood" && /Blood Hag|Alisendra Arudora/.test(f.actor) && /hag/.test(plain(f));
const inScope = (f) => DRINK.includes(f.name) || isBloodHag(f);
// #2369: these five Drain Blood abilities are modeled by the grab-save table (data/npc-grab-save-abilities.json), not this one.
const grabSaveDrainBlood = (f) => f.name === "Drain Blood" && ["Anophilex", "Drainberry Bush", "Fulthrethu", "Sabosan", "Strangleroot"].includes(f.actor);
const leftOutRow = (f) => LEFT_OUT.find((l) => l.name === f.name && (!l.actors || l.actors.includes(f.actor)));
const fx = (actor, name) => slice.entries.find((f) => f.actor === actor && (!name || f.name === name));
const entryOf = (actor, name) => entryFor(fx(actor, name));
const distinct = (items) => new Set(items.map(hashOf)).size;
const byName = (n) => slice.entries.filter((f) => f.name === n);

describe("the slice of real pf2e 8.7.2 items", () => {
  it("holds every Drink Blood, Drink Essence and Slurp Blood action of the packs, and the left-out rows' items", () => {
    expect(byName("Drink Blood")).toHaveLength(44);
    expect(distinct(byName("Drink Blood"))).toBe(28);
    expect(byName("Drink Essence")).toHaveLength(9);
    expect(distinct(byName("Drink Essence"))).toBe(9);
    expect(byName("Slurp Blood")).toHaveLength(2);
    expect(byName("Drain Qi")).toHaveLength(4);
    expect(byName("Drain Thoughts")).toHaveLength(4);
    expect(byName("Suck Innards")).toHaveLength(1);
    expect(byName("Drain Blood")).toHaveLength(8);
    expect(byName("Blood Drain")).toHaveLength(24);
    expect(slice.entries.filter(isBloodHag)).toHaveLength(2);
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(raw.entries.length);
  });
  it("has one entry per distinct in-scope text: 26 Drink Blood (25 plus the Blood Hag's Drain Blood; #2847 adds Vikandian's), 9 Drink Essence, 2 Slurp Blood", () => {
    const hashes = new Set(slice.entries.filter(inScope).map(hashOf));
    const left = new Set(slice.entries.filter((f) => inScope(f) && leftOutRow(f)).map(hashOf));
    expect(entries.filter((e) => e.ability === "drinkBlood")).toHaveLength(26);
    expect(entries.filter((e) => e.ability === "drinkEssence")).toHaveLength(9);
    expect(entries.filter((e) => e.ability === "slurpBlood")).toHaveLength(2);
    expect(entries).toHaveLength(hashes.size - left.size);
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
  });
  it("every slice item matches exactly one entry or is on the left-out list with a reason, never both", () => {
    for (const f of slice.entries) {
      const hits = entries.filter((e) => e.name === f.name && e.descriptionHash === hashOf(f));
      const row = leftOutRow(f);
      // #2023: Suck Innards is modeled by the grab-save table (data/npc-grab-save-abilities.json), not this one.
      if (f.name === "Suck Innards" || grabSaveDrainBlood(f)) { expect(hits.length + (row ? 1 : 0), `${f.actor} / ${f.name}`).toBe(0); continue; }
      expect(hits.length + (row ? 1 : 0), `${f.actor} / ${f.name}`).toBe(1);
      if (hits.length) expect(entryFor(f)).toBe(hits[0]);
      else { expect(entryFor(f)).toBeNull(); expect(row.reason.length).toBeGreaterThan(20); }
    }
  });
  it("every LEFT_OUT row covers at least one slice item", () => {
    for (const l of LEFT_OUT) expect(slice.entries.some((f) => f.name === l.name && (!l.actors || l.actors.includes(f.actor))), l.name).toBe(true);
  });
  it("a one-word text change matches no entry; neither does another item name", () => {
    for (const e of entries) {
      const f = slice.entries.find((x) => x.name === e.name && hashOf(x) === e.descriptionHash);
      const changed = textOf(f).replace(/\b(Drained|Stupefied|regains|victim|creature|reach)\b/, "XXX");
      expect(changed, e.key).not.toBe(textOf(f));
      expect(drainEntryFor(itemOf(f, changed), entries), e.key).toBeNull();
      expect(drainEntryFor({ ...itemOf(f), name: `${f.name}!` }, entries)).toBeNull();
    }
  });
  it("a reviewer on each entry names every creature of the slice that carries that text", () => {
    for (const e of entries) {
      const fs = slice.entries.filter((x) => x.name === e.name && hashOf(x) === e.descriptionHash);
      expect(e.reviewer.length).toBeGreaterThan(40);
      for (const f of fs) expect(e.reviewer, e.key).toContain(f.actor);
      expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
    }
  });
});

describe("rules, amounts and values equal what each item's own text states", () => {
  const entryItems = () => entries.map((e) => [e, slice.entries.find((x) => x.name === e.name && hashOf(x) === e.descriptionHash)]);
  it("the target rule follows the requirement text", () => {
    for (const [e, f] of entryItems()) {
      const t = plain(f);
      const rule = /^Requirements? A bleeding creature/.test(t) ? "bleeding" : /last action was a successful fangs Strike/.test(t) ? "lastFangsStrike" : "helpless";
      expect(e.targetRule, e.key).toBe(rule);
      if (rule === "helpless") expect(t, e.key).toMatch(/A Grabbed, Paralyzed, Restrained, Unconscious, or willing creature is within/);
    }
  });
  it("the check rule follows the text: grabbed-only, always, or (Asanbosam) automatic when grabbed", () => {
    for (const [e, f] of entryItems()) {
      const t = plain(f);
      let rule;
      if (/If the victim is grabbed, this is automatic; otherwise/.test(t)) rule = "unlessGrabbed";
      else if (/if the (?:victim|creature) is grabbed and is automatic for any of the other conditions/.test(t)) rule = "grabbedOnly";
      else rule = "always";
      expect(e.checkRule, e.key).toBe(rule);
    }
  });
  it("the heal equals the item's @Damage healing, or its percent of maximum HP", () => {
    for (const [e, f] of entryItems()) {
      const heals = [...textOf(f).matchAll(/@Damage\[(\d+)\[healing\]\]/g)].map((m) => Number(m[1]));
      const pct = /regains HP equal to (\d+)% of its maximum HP/.exec(plain(f));
      if (pct) {
        expect(e.heal, e.key).toEqual({ shape: "percentMax", percent: Number(pct[1]) });
        expect(heals).toEqual([]);
      } else {
        expect(heals, e.key).toHaveLength(1);
        expect(e.heal, e.key).toEqual({ shape: "fixed", amount: heals[0] });
      }
    }
  });
  it("the excess over max HP is gained as temporary HP in every entry's text", () => {
    for (const [e, f] of entryItems()) expect(plain(f), e.key).toMatch(/excess (?:HP )?(?:Hit Points )?(?:beyond [^,]*? )?as temporary H|in excess of [^,]* as temporary H/);
  });
  it("the starting condition values equal the Drained / Stupefied values the text states", () => {
    for (const [e, f] of entryItems()) {
      const t = plain(f);
      if (e.kind === "damage") { expect(e.conditions).toEqual([]); continue; }
      const dr = /(?:Drained|drained) (\d)/.exec(t.slice(t.search(/becomes|is|are|victim/)))?.[1];
      if (e.ability === "drinkEssence") {
        const m = /becomes Drained (\d) and Stupefied (\d)/.exec(t);
        expect(e.conditions, e.key).toEqual([{ slug: "drained", start: Number(m[1]) }, { slug: "stupefied", start: Number(m[2]) }]);
        expect(m[1]).toBe(m[2]);
      } else {
        const m = /(?:is|becomes) Drained (\d)/.exec(t);
        expect(e.conditions, e.key).toEqual([{ slug: "drained", start: Number(m[1]) }]);
        expect(dr).toBeDefined();
      }
    }
  });
  it("kill at Drained 5 only where the text says it, a cap only where it says a maximum", () => {
    for (const [e, f] of entryItems()) {
      const t = plain(f);
      expect(e.killAt, e.key).toBe(/killing (?:the victim|them) when it reaches (?:drained|Drained) 5/.test(t) ? 5 : null);
      const cap = /to a maximum of drained (\d)/.exec(t);
      expect(e.maxDrained, e.key).toBe(cap ? Number(cap[1]) : null);
    }
  });
  it("Drink Essence: both conditions, the lesser raised, no kill clause", () => {
    for (const e of entries.filter((x) => x.ability === "drinkEssence")) {
      expect(e.conditions.map((c) => c.slug)).toEqual(["drained", "stupefied"]);
      expect(e.killAt).toBeNull();
      expect(drainStep(e, { drained: 2, stupefied: 1 }).set).toEqual({ stupefied: 2 });
    }
  });
  it("Slurp Blood: piercing damage as the text states, then the heal", () => {
    for (const [name, formula, heal] of [["Puddles Ghoul", "1d6+1", 3], ["Tough Puddles Ghoul", "1d8+3", 4]]) {
      const e = entryOf(name, "Slurp Blood");
      expect(textOf(fx(name, "Slurp Blood"))).toContain(`@Damage[(${formula})[piercing]]`);
      expect(e).toMatchObject({ kind: "damage", conditions: [], damage: { formula, type: "piercing" }, heal: { shape: "fixed", amount: heal }, targetRule: "helpless", checkRule: "grabbedOnly" });
    }
  });
});

describe("the entries with their own rules", () => {
  it("Asanbosam: automatic when Grabbed, a check otherwise; capped at Drained 3 with no kill", () => {
    const e = entryOf("Asanbosam");
    expect(e).toMatchObject({ targetRule: "helpless", checkRule: "unlessGrabbed", killAt: null, maxDrained: 3, heal: { shape: "fixed", amount: 10 } });
    expect(drainCheckNeeded(e, true)).toBe(false);
    expect(drainCheckNeeded(e, false)).toBe(true);
    expect(drainStep(e, { drained: 3 })).toEqual({ kind: "repeat", set: { drained: 3 }, heals: false });
    expect(drainStep(e, { drained: 2 })).toEqual({ kind: "repeat", set: { drained: 3 }, heals: false });
    expect(plain(fx("Asanbosam"))).toMatch(/These temporary Hit Points remain for 1 minute/);
  });
  it("The Dancing Lady and the Baobhan Sith share the bleeding-creature text: always a check, Drained 1, 10 HP", () => {
    const e = entryOf("The Dancing Lady");
    expect(entryOf("Baobhan Sith")).toBe(e);
    expect(e).toMatchObject({ targetRule: "bleeding", checkRule: "always", conditions: [{ slug: "drained", start: 1 }], heal: { shape: "fixed", amount: 10 }, killAt: null });
    expect(plain(fx("The Dancing Lady"))).toMatch(/A bleeding creature is within the baobhan sith's reach/);
  });
  it("Vrykolakas and Nosferatu: after a fangs Strike hit, the check always; the amounts of each creature", () => {
    const want = { "Vrykolakas Ancient": [25, 2], "Vrykolakas Master": [19, 2], "Vrykolakas Spawn": [10, 1], Idebilor: [11, 1], "Nosferatu Malefactor": [13, 1], "Nosferatu Overlord": [21, 1] };
    for (const [actor, [amount, drained]] of Object.entries(want)) {
      const e = entryOf(actor, "Drink Blood");
      expect(e, actor).toMatchObject({ targetRule: "lastFangsStrike", checkRule: "always", conditions: [{ slug: "drained", start: drained }], heal: { shape: "fixed", amount } });
    }
    expect(entryOf("Nosferatu Malefactor").killAt).toBe(5);
    expect(entryOf("Vrykolakas Ancient").killAt).toBeNull();
  });
  it("Ezio Gaeta heals 10% of maximum HP (percentMax)", () => {
    expect(entryOf("Ezio Gaeta")).toMatchObject({ targetRule: "helpless", checkRule: "grabbedOnly", heal: { shape: "percentMax", percent: 10 }, conditions: [{ slug: "drained", start: 2 }], killAt: 5 });
  });
  it("the Blood Hag's Drain Blood is a drink with a 1 hour temporary HP text the module lets last until used or the encounter ends", () => {
    const e = entries.find((x) => x.name === "Drain Blood");
    expect(e).toMatchObject({ ability: "drinkBlood", targetRule: "helpless", checkRule: "grabbedOnly", conditions: [{ slug: "drained", start: 1 }], heal: { shape: "fixed", amount: 15 }, killAt: 5 });
    expect(plain(fx("Blood Hag", "Drain Blood"))).toMatch(/temporary Hit Points that last for 1 hour/);
    expect(e.reviewer).toMatch(/1 hour/);
  });
  it("Glormungost drinks with its tongue, Everburning Mammoth has no kill clause, Nalushae Meronis's text drops the word regains but heals 9", () => {
    expect(entryOf("Glormungost")).toMatchObject({ heal: { shape: "fixed", amount: 6 }, conditions: [{ slug: "drained", start: 2 }], killAt: 5 });
    expect(plain(fx("Glormungost"))).toMatch(/uses its tongue to drink/);
    expect(entryOf("Everburning Mammoth")).toMatchObject({ heal: { shape: "fixed", amount: 15 }, killAt: null });
    expect(entryOf("Nalushae Meronis").heal).toEqual({ shape: "fixed", amount: 9 });
  });
});

describe("the left-out abilities have no entry and say why", () => {
  it("Zinogyvaz, Lenore Toriasti, Blood-Awakened Tree, Drain Qi, Drain Thoughts, Drain Blood and Blood Drain rows (Suck Innards is modeled by the #2023 grab-save table, so it is no longer left out here)", () => {
    for (const actor of ["Zinogyvaz", "Lenore Toriasti", "Blood-Awakened Tree"]) { expect(entryOf(actor, "Drink Blood"), actor).toBeNull(); expect(leftOutRow(fx(actor, "Drink Blood")), actor).toBeDefined(); }
    expect(entryOf("Vikandian", "Drink Blood")).toMatchObject({ heal: { amount: 10 }, killAt: null, grantsEffect: expect.stringContaining("feat-effects") }); // #2847: modeled, no longer left out
    expect(leftOutRow(fx("Vikandian", "Drink Blood"))).toBeUndefined();
    expect(plain(fx("Vikandian"))).toMatch(/gaining panache/);
    for (const name of ["Drain Qi", "Drain Thoughts", "Blood Drain"]) for (const f of byName(name)) { expect(entryFor(f), `${f.actor} ${name}`).toBeNull(); expect(leftOutRow(f)).toBeDefined(); }
    for (const f of [...byName("Suck Innards"), ...byName("Drain Blood").filter(grabSaveDrainBlood)]) { expect(entryFor(f), f.actor).toBeNull(); expect(leftOutRow(f), f.actor).toBeUndefined(); }
    for (const f of byName("Drain Blood").filter((x) => !isBloodHag(x) && !grabSaveDrainBlood(x))) { expect(entryFor(f), f.actor).toBeNull(); expect(leftOutRow(f), f.actor).toBeDefined(); }
  });
});
