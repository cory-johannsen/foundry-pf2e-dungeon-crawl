import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateTriggerTable, matchTriggerEntry, getTriggerTable, setTriggerTable, TRIGGERS, LEFT_OUT } from "../scripts/npc-trigger-abilities.mjs";

// #1699: the reviewed trigger-ability table, pinned per item by descriptionHash,
// against the real pf2e 8.7.2 items (tests/fixtures/npc-trigger-slice.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-trigger-slice.json");
const raw = load("data/npc-trigger-abilities.json");
const schema = load("data/schema/npc-trigger-abilities.schema.json");
const { entries: allEntries, problems } = validateTriggerTable(raw);
// #2088: Bloodletting (nearbyPersistentBleed) is pinned in tests/npc-trigger-abilities-bloodletting.test.mjs, not by this slice.
// #2166: the turnStart feats (Imperious Aura, Effortless Impulse) are pinned in tests/turn-start-*.test.mjs and tests/imperious-aura-stances.test.mjs.
// #2127: Mist Escape is pinned in tests/mist-escape.test.mjs; #2149: Icy Protection in tests/icy-protection.test.mjs.
const entries = allEntries.filter((e) => e.trigger !== "nearbyPersistentBleed" && e.trigger !== "turnStart" && !e.mistEscape && !e.bodyguard);

const textOf = (f) => f.item.system.description.value;
const itemOf = (f, desc = textOf(f)) => ({ name: f.name, system: { description: { value: desc } } });
const fixture = (name) => slice.entries.find((f) => f.name === name);
const entry = (name) => entries.find((e) => e.name === name);
const effectUuid = (id) => `Compendium.pf2e.bestiary-effects.Item.${id}`;
const BUILT = ["Never Fall", "Lifedrinker", "Thus Always to Tyrants", "Numbing Strike", "Warded Casting", "Pallid Curse"];
const LEFT = ["Recovery", "Absorb Sin", "Chemical Fertilizer", "Primal Sink", "Shelyn's Thanks", "Ancestral Response"];

describe("the slice of real pf2e items", () => {
  it("holds the six built texts (one creature each) and the six left-out items", () => {
    expect(slice.entries.map((f) => f.name)).toEqual(BUILT);
    expect(slice.leftOut.map((f) => f.name)).toEqual(LEFT);
    for (const f of [...slice.entries, ...slice.leftOut]) {
      expect(f.actors, f.name).toHaveLength(1);
      expect(descriptionHash(textOf(f)), f.name).toBe(f.descriptionHash);
      expect(f.item.system.actionType.value, f.name).toBe("free");
    }
    expect(slice.entries.map((f) => f.actors[0])).toEqual(["Obrimar", "Balor", "Fangwood Sentinel Corps", "Lograsi", "Emaliza Zandivar", "Sanctum Guardian"]);
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(allEntries).toHaveLength(raw.entries.length);
  });
  it("has the six plan keys, unique, with a reviewer and a matching fixture", () => {
    expect(entries.map((e) => e.key)).toEqual([
      "never-fall|obrimar", "lifedrinker|balor", "thus-always-to-tyrants|fangwood-sentinel-corps",
      "numbing-strike|lograsi", "warded-casting|emaliza-zandivar", "pallid-curse|sanctum-guardian",
    ]);
    for (const e of entries) {
      expect(e.reviewer.length, e.key).toBeGreaterThan(40);
      expect(e.fixture).toEqual({ name: e.name, cost: 0, descriptionHash: e.descriptionHash });
      expect(TRIGGERS).toContain(e.trigger);
    }
  });
  it("every real text matches exactly its own entry; a one-word change matches none", () => {
    for (const f of slice.entries) {
      const hits = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f)));
      expect(hits, f.name).toHaveLength(1);
      expect(matchTriggerEntry(entries, itemOf(f))).toBe(hits[0]);
      const changed = textOf(f).replace(/\b(Hit Points|Trigger|first|kills|Strike|Casts|void|reduce|Effect)\b/, "XXX");
      expect(changed, f.name).not.toBe(textOf(f));
      expect(matchTriggerEntry(entries, itemOf(f, changed)), f.name).toBeNull();
      expect(matchTriggerEntry(entries, { ...itemOf(f), name: `${f.name}!` })).toBeNull();
    }
  });
  it("has one entry per slice text and no entry the slice lacks", () => {
    expect(entries).toHaveLength(slice.entries.length);
    for (const e of entries) expect(slice.entries.some((f) => f.name === e.name && f.descriptionHash === e.descriptionHash), e.key).toBe(true);
  });
  it("carries each entry's trigger", () => {
    expect(Object.fromEntries(entries.map((e) => [e.name, e.trigger]))).toEqual({
      "Never Fall": "reducedToZero", Lifedrinker: "died", "Thus Always to Tyrants": "died",
      "Numbing Strike": "ownStrikeHit", "Warded Casting": "ownSpellCast", "Pallid Curse": "ownDamageDealt",
    });
  });
});

describe("numbers, DCs and UUIDs equal the item's own text", () => {
  const text = (name) => textOf(fixture(name));
  it("Never Fall: 25 HP from the @Damage, first time in a day, no item frequency", () => {
    const e = entry("Never Fall");
    expect(/@Damage\[(\d+)\[healing\]\]/.exec(text("Never Fall"))[1]).toBe(String(e.standHp));
    expect(e.standHp).toBe(25);
    expect(text("Never Fall")).toMatch(/reduced to 0 for the first time that day/);
    expect(fixture("Never Fall").item.system.frequency).toBeNull();
    expect(e.frequencyKind).toBe("flag-day");
    expect(e.healFormula).toBeUndefined();
  });
  it("Lifedrinker: heal (10d8+80) from the @Damage; kills a living creature of 15th level or higher", () => {
    const e = entry("Lifedrinker");
    expect(/@Damage\[\((\d+d\d+\+\d+)\)\[healing\]\]/.exec(text("Lifedrinker"))[1]).toBe(e.healFormula);
    expect(e.healFormula).toBe("10d8+80");
    expect(text("Lifedrinker")).toMatch(/kills a living creature that is at least 15th level/);
    expect(e.subject).toEqual({ relation: "any", killedByReactor: true, wasLiving: true, levelAtLeast: 15 });
    expect(e.frequencyKind).toBeUndefined();
  });
  it("Thus Always to Tyrants: level equal or greater, 15-ft emanation, Will DC 18, once per hour", () => {
    const e = entry("Thus Always to Tyrants");
    const t = text("Thus Always to Tyrants");
    expect(t).toMatch(/reduce an enemy with a level equal to or greater than their own to 0 Hit Points/);
    expect(e.subject).toEqual({ relation: "enemy", killedByReactor: true, levelAtLeastReactor: true });
    expect(/@Check\[will\|dc:(\d+)\]/.exec(t)[1]).toBe(String(e.save.dc));
    expect(e.save).toEqual({ stat: "will", dc: 18, enemiesOnly: true });
    expect(/@Template\[type:emanation\|distance:(\d+)\]/.exec(t)[1]).toBe("15");
    expect(t).toMatch(/\+1 status bonus to attack rolls for 1 round/);
    expect(t).toMatch(/take a .1 penalty to attack rolls for 1 round/);
    expect(fixture("Thus Always to Tyrants").item.system.frequency).toMatchObject({ max: 1, per: "PT1H" });
    expect(e.frequencyKind).toBe("item");
  });
  it("Numbing Strike: Off-Guard target and damage dealt", () => {
    const e = entry("Numbing Strike");
    expect(text("Numbing Strike")).toMatch(/Strike hits an @UUID\[[^\]]+\]\{Off-Guard\} creature and deals damage/);
    expect(e.when).toEqual({ offGuardTarget: true });
    expect(e.effects).toEqual([{ uuid: effectUuid("cBxjqExA5RZ4UNAz"), to: "target" }]);
    expect(e.frequencyKind).toBeUndefined();
  });
  it("Warded Casting: 20 temporary HP, resistance 20 to acid/cold/electricity/fire, once per round", () => {
    const e = entry("Warded Casting");
    const t = text("Warded Casting");
    expect(/(\d+) temporary Hit Points/.exec(t)[1]).toBe(String(e.tempHp));
    expect(/resistance (\d+) to either acid, cold, electricity, or fire/.exec(t)[1]).toBe(String(e.resistance.amount));
    expect(e.resistance).toEqual({ amount: 20, types: ["acid", "cold", "electricity", "fire"], until: "nextTurn", flag: "resistance" });
    expect(t).toMatch(/until the beginning of her next turn/);
    expect(t).toMatch(/Casts a Spell/);
    expect(fixture("Warded Casting").item.system.frequency).toMatchObject({ max: 1, per: "round" });
    expect(e.frequencyKind).toBe("item");
    expect(e.effects).toEqual([{ uuid: fixture("Warded Casting").item.system.selfEffect.uuid, to: "self" }]);
  });
  it("Pallid Curse: void damage within 30 ft, Fortitude DC 32, once per day, four degrees", () => {
    const e = entry("Pallid Curse");
    const t = text("Pallid Curse");
    expect(t).toMatch(/deals void damage on a creature within (\d+) feet/);
    expect(/within (\d+) feet/.exec(t)[1]).toBe(String(e.when.withinFeet));
    expect(e.when).toEqual({ damageType: "void", withinFeet: 30 });
    expect(/@Check\[fortitude\|dc:(\d+)/.exec(t)[1]).toBe(String(e.save.dc));
    expect(e.save).toEqual({ stat: "fortitude", dc: 32 });
    expect(t).toMatch(/Critical Success<\/strong> The target suffers no additional effect/);
    expect(t).toMatch(/Sickened 1\}[^]*weakness to void 5 until the end of its next turn/);
    expect(t).toMatch(/Sickened 2\}[^]*weakness to void 5; this weakness has an unlimited duration/);
    expect(t).toMatch(/Critical Failure<\/strong> As failure, but weakness to void 10/);
    expect(t).toMatch(/rises as an undead creature/);
    expect(t).toMatch(/Dying 3/);
    expect(fixture("Pallid Curse").item.system.frequency).toMatchObject({ max: 1, per: "day" });
    expect(e.frequencyKind).toBe("item");
    expect(e.effects).toEqual([
      { uuid: effectUuid("mJCiOTLp9eLxxsjb"), to: "target", on: ["success"] },
      { uuid: effectUuid("iZgvkZJ14Su7jWNE"), to: "target", on: ["failure"], choose: { pallidCurse: 5 } },
      { uuid: effectUuid("iZgvkZJ14Su7jWNE"), to: "target", on: ["criticalFailure"], choose: { pallidCurse: 10 } },
    ]);
    expect(e.notesOn).toEqual(["failure", "criticalFailure"]);
    expect(e.notes.join(" ")).toMatch(/undead/);
  });
  it("every effect UUID is one the item's text links (or its selfEffect), exists in the slice, and every link is used", () => {
    for (const f of slice.entries) {
      const e = entry(f.name);
      const linked = new Set([...textOf(f).matchAll(/@UUID\[(Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]+)\]/g)].map((m) => m[1]));
      if (f.item.system.selfEffect) linked.add(f.item.system.selfEffect.uuid);
      const used = new Set((e.effects ?? []).map((x) => x.uuid));
      expect(used, f.name).toEqual(linked);
      for (const u of used) expect(slice.linkedEffects[u], u).toBeTruthy();
      for (const u of used) expect(e.reviewer, f.name).toContain(u.split(".").pop());
    }
  });
  it("each effect's choice flags and values exist in the linked effect's own ChoiceSet", () => {
    for (const e of entries) {
      for (const x of e.effects ?? []) {
        const fx = slice.linkedEffects[x.uuid];
        const sets = fx.rules.filter((r) => r.key === "ChoiceSet");
        for (const [flag, value] of Object.entries(x.choose ?? {})) {
          const set = sets.find((s) => s.flag === flag);
          expect(set, `${e.key} ${flag}`).toBeTruthy();
          expect(set.choices.map((c) => c.value), `${e.key} ${flag}`).toContain(value);
        }
      }
      if (e.resistance?.flag) {
        const set = slice.linkedEffects[e.effects[0].uuid].rules.find((r) => r.key === "ChoiceSet" && r.flag === e.resistance.flag);
        expect(set.choices.map((c) => c.value).sort()).toEqual([...e.resistance.types].sort());
        const res = slice.linkedEffects[e.effects[0].uuid].rules.find((r) => r.key === "Resistance");
        expect(res.value).toBe(e.resistance.amount);
        expect(slice.linkedEffects[e.effects[0].uuid].rules.find((r) => r.key === "TempHP").value).toBe(e.tempHp);
      }
    }
  });
  it("the linked effects grant what each reviewer says", () => {
    const fx = (id) => slice.linkedEffects[effectUuid(id)];
    expect(fx("MMTeeCVAr6rDgYtI").rules.find((r) => r.key === "FlatModifier")).toMatchObject({ selector: ["attack-roll"], type: "status" });
    expect(fx("MMTeeCVAr6rDgYtI").rules.find((r) => r.key === "ChoiceSet").choices.map((c) => c.value)).toEqual([1, -1]);
    expect(fx("MMTeeCVAr6rDgYtI").duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
    const nb = fx("cBxjqExA5RZ4UNAz");
    expect(nb.rules.find((r) => r.key === "GrantItem").uuid).toMatch(/Clumsy$/);
    expect(nb.rules.find((r) => r.key === "FlatModifier")).toMatchObject({ selector: "all-speeds", type: "status", value: -10 });
    expect(nb.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-end" });
    expect(fx("mJCiOTLp9eLxxsjb").rules.find((r) => r.key === "Weakness")).toMatchObject({ type: "void", value: 5 });
    expect(fx("mJCiOTLp9eLxxsjb").rules.find((r) => r.key === "GrantItem").uuid).toMatch(/Sickened$/);
    const pf = fx("iZgvkZJ14Su7jWNE");
    expect(pf.duration.unit).toBe("unlimited");
    expect(pf.rules.find((r) => r.key === "GrantItem").alterations[0]).toMatchObject({ property: "badge-value", value: 2 });
    expect(pf.rules.find((r) => r.key === "Weakness").type).toBe("void");
    expect(entry("Thus Always to Tyrants").reviewer).toMatch(/both|-1/);
  });
});

describe("the left-out items", () => {
  it("are listed with a reason, never have an entry, and match nothing", () => {
    expect(LEFT_OUT.map((l) => l.name)).toEqual(LEFT);
    for (const l of LEFT_OUT) expect(l.reason.length, l.name).toBeGreaterThan(40);
    for (const f of slice.leftOut) {
      expect(entries.some((e) => e.name === f.name), f.name).toBe(false);
      expect(matchTriggerEntry(entries, itemOf(f)), f.name).toBeNull();
    }
  });
  it("Recovery and Absorb Sin carry the planner's reasons", () => {
    const r = (n) => LEFT_OUT.find((l) => l.name === n).reason;
    expect(r("Recovery")).toMatch(/hazard/);
    expect(r("Recovery")).toMatch(/Broken Threshold|broken threshold/);
    expect(r("Absorb Sin")).toMatch(/true sin scent/);
    expect(r("Chemical Fertilizer")).toMatch(/alchemical/);
    expect(r("Primal Sink")).toMatch(/primal/);
  });
  it("the audit: no built item is unreviewed, an unseen variant is", () => {
    const unreviewed = (list) => list.filter((f) => !entries.some((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f))));
    expect(unreviewed(slice.entries)).toEqual([]);
    const made = { name: "Lifedrinker", item: { system: { description: { value: "<p>The balor kills a living creature that is at least 12th level.</p>" } } } };
    expect(unreviewed([...slice.entries, made])).toEqual([made]);
  });
});

describe("the table seam and validator on the shipped rows", () => {
  it("accepts every shipped entry shape", () => {
    expect(validateTriggerTable({ version: 1, entries: raw.entries }).problems).toEqual([]);
  });
  it("rejects a shipped entry with its trigger, hash or DC broken", () => {
    const e = raw.entries.find((x) => x.name === "Pallid Curse");
    for (const bad of [{ ...e, trigger: "nope" }, { ...e, descriptionHash: undefined }, { ...e, save: { stat: "fortitude", dc: "32" } }]) {
      expect(validateTriggerTable({ version: 1, entries: [bad] }).entries).toHaveLength(0);
    }
  });
  it("stores and clears the cached table", () => {
    setTriggerTable(entries);
    expect(getTriggerTable()).toBe(entries);
    setTriggerTable(null);
    expect(getTriggerTable()).toEqual([]);
  });
});
