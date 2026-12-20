import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateEndedByTable, endedByEntryFor, endedByOf, interactStep, ASSUMED_ESCAPE_KEYS, ASSUMED_RANGE_FEET } from "../scripts/npc-ended-by.mjs";
import { SOURCES, endedItem, packItem, packEffect, endedEffect, baseRecord } from "./helpers/ended-by-fixture.mjs";

// #2382: the reviewed ended-by table (11 rows, 12 texts), pinned per text by descriptionHash against the real pf2e 8.7.2 items, and the
// pure record steps (the Interact count). Smother (the 11th text) is a row of the grab-save table, pinned in smothering-grasp.test.mjs.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = () => load("data/npc-ended-by-abilities.json");
const schema = load("data/schema/npc-ended-by-abilities.schema.json");
const { entries, problems } = validateEndedByTable(raw());
const IDS = Object.keys(SOURCES).filter((id) => id !== "smother");
const rowOf = (id) => entries.find((e) => e.descriptionHash === SOURCES[id][2] && e.name === SOURCES[id][1]);

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator, one row per text (11 rows)", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw()), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(11);
    expect(IDS).toHaveLength(11);
  });
  it.each(IDS)("%s: the row pins the real pack text, cost and frequency, and the fixture equals the entry", (id) => {
    const item = packItem(id);
    const e = rowOf(id);
    expect(e, `a row for ${id}`).toBeTruthy();
    expect(descriptionHash(item.system.description.value)).toBe(e.descriptionHash);
    expect(e.cost).toBe(item.system.actions.value);
    expect(e.frequency?.max ?? null).toBe(item.system.frequency?.max ?? null);
    expect(e.frequency?.per ?? null).toBe(item.system.frequency?.per ?? null);
    expect(e.fixture).toEqual({ name: e.name, cost: e.cost, descriptionHash: e.descriptionHash });
    expect(endedByEntryFor(item, entries)).toBe(e);
  });
  it.each(IDS)("%s: the LIVE-shaped item (slug set, traits a Set) matches the same row", (id) => {
    expect(endedByEntryFor(endedItem(id, { live: true }), entries)).toBe(rowOf(id));
  });
  it("each row's DC is the save DC of the real text's own @Check (Amber Strikes: the option's)", () => {
    for (const id of IDS) {
      const e = rowOf(id);
      const html = packItem(id).system.description.value;
      const dcs = [...html.matchAll(/@Check\[(\w+)\|dc:(\d+)/g)].map((m) => [m[1], Number(m[2])]);
      const mine = e.options ? e.options.filter((o) => o.save).map((o) => [o.save.stat, o.save.dc]) : [[e.save.stat, e.save.dc]];
      expect(mine, id).toEqual(dcs);
    }
  });
  it("a changed text or name drops only its own row", () => {
    const item = packItem("chalk");
    item.system.description.value += "<p>Extra.</p>";
    expect(endedByEntryFor(item, entries)).toBeNull();
    expect(endedByEntryFor(packItem("hair"), entries)).toBe(rowOf("hair"));
    expect(endedByEntryFor({ ...packItem("chalk"), name: "Cone of Dust" }, entries)).toBeNull();
    expect(endedByEntryFor(packItem("cookware"), entries)).toBe(rowOf("cookware"));
    expect(endedByEntryFor(packItem("silverware"), entries)).toBe(rowOf("silverware"));
    expect(rowOf("cookware")).not.toBe(rowOf("silverware"));
  });
  it("swapping two hashes makes the pin test fail (the pin is the table): the swapped table no longer matches either real item", () => {
    const swapped = raw();
    const a = swapped.entries.find((e) => e.name === "Hair Snare");
    const b = swapped.entries.find((e) => e.name === "Cone of Chalk");
    [a.descriptionHash, b.descriptionHash] = [b.descriptionHash, a.descriptionHash];
    const t = validateEndedByTable(swapped).entries;
    expect(endedByEntryFor(packItem("hair"), t)).toBeNull();
    expect(endedByEntryFor(packItem("chalk"), t)).toBeNull();
  });
  it("a bad or duplicate row is dropped with a problem and the rest still load", () => {
    const bad = raw();
    bad.entries[0].extra = 1;
    bad.entries.push(structuredClone(bad.entries[1]));
    const out = validateEndedByTable(bad);
    expect(out.entries).toHaveLength(10); // 11 rows, one bad, one duplicate dropped
    expect(out.problems.join("\n")).toMatch(/unknown field/);
    expect(out.problems.join("\n")).toMatch(/duplicate/);
    expect(validateEndedByTable({}).entries).toEqual([]);
  });
  it("a value the text does not state is only allowed where the named OWNER APPROVAL NEEDED constants list it", () => {
    expect(ASSUMED_ESCAPE_KEYS).toEqual(["ended-by|amber-strikes|sorvuth-ka-086e"]);
    expect(Object.keys(ASSUMED_RANGE_FEET)).toEqual(["ended-by|ravenous-earthunholy|urglid-12f0"]); // Amber Strikes needs no range: its target is the Strike's own
    const t = raw();
    t.entries.find((e) => e.name === "Hair Snare").degrees.criticalFailure.endedBy.escape.assumed = true;
    expect(validateEndedByTable(t).problems.join("\n")).toMatch(/assumed/);
    const t2 = raw();
    t2.entries.find((e) => e.name === "Hair Snare").shape.rangeFeet = null;
    expect(validateEndedByTable(t2).problems.join("\n")).toMatch(/rangeFeet/);
  });
});

describe("what each row says (the text's own numbers)", () => {
  const deg = (id, d) => rowOf(id).degrees[d];
  it("Hair Snare: Reflex 21 at 5 feet, recharge 1d4; the failure is the item's own all-speeds -10 circumstance penalty, the critical failure Immobilized; both end at Escape DC 21 and replace an earlier snare", () => {
    const e = rowOf("hair");
    expect(e).toMatchObject({ save: { stat: "reflex", dc: 21 }, shape: { type: "single", rangeFeet: 5 }, rechargeFormula: "1d4", replaces: true });
    expect(deg("hair", "success").none).toBe(true);
    expect(deg("hair", "failure").penalties).toEqual([{ selectors: ["all-speeds"], type: "circumstance", value: -10 }]);
    expect(deg("hair", "failure").endedBy.escape).toEqual({ dc: 21 });
    expect(deg("hair", "criticalFailure").conditions).toEqual([{ slug: "immobilized", durationSeconds: null }]);
    expect(deg("hair", "criticalFailure").endedBy.escape).toEqual({ dc: 21 });
  });
  it("the penalty equals the real pack effect's own FlatModifier (selector, type, value) for Hair Snare and Stick a Fork in It", () => {
    for (const [file, id, degs] of [["effect-hair-snare.json", "hair", ["failure"]], ["effect-stick-a-fork-in-it.json", "cookware", ["success", "failure"]]]) {
      const flat = packEffect(file).system.rules.find((r) => r.key === "FlatModifier");
      for (const d of degs) expect(deg(id, d).penalties, `${id} ${d}`).toEqual([{ selectors: [flat.selector], type: flat.type, value: flat.value }]);
    }
  });
  it("Stick a Fork in It: the same on both swarms; critical success unaffected, critical failure Immobilized until Escape DC 17 or 2 victim Interacts", () => {
    for (const id of ["cookware", "silverware"]) {
      expect(deg(id, "criticalSuccess").none).toBe(true);
      expect(deg(id, "criticalFailure").endedBy).toEqual({ escape: { dc: 17 }, interact: { needed: 2, by: "victim", then: "end" }, recordSeconds: null });
      expect(deg(id, "success").endedBy.escape).toBeNull();
    }
    expect(rowOf("cookware").degrees).toEqual(rowOf("silverware").degrees);
  });
  it("Cone of Chalk: a 15-foot cone, Reflex 20, Blinded for 1 round (6 seconds) or 1 victim Interact", () => {
    const e = rowOf("chalk");
    expect(e.shape).toEqual({ type: "cone", rangeFeet: 15 });
    expect(deg("chalk", "failure").conditions).toEqual([{ slug: "blinded", durationSeconds: 6 }]);
    expect(deg("chalk", "failure").endedBy.interact).toEqual({ needed: 1, by: "victim", then: "end" });
  });
  it("Viscous Choke: once per day, 30 feet, an air-breathing creature, Reflex 17, holds its breath; 3 Interacts by the victim or adjacent creatures, then a Reflex 17 save at +2", () => {
    const e = rowOf("choke");
    expect(e).toMatchObject({ frequency: { max: 1, per: "day" }, targetFilter: "airBreathing", shape: { type: "single", rangeFeet: 30 } });
    expect(deg("choke", "failure")).toMatchObject({ holdBreath: true, endedBy: { interact: { needed: 3, by: "victimOrAdjacent", then: { saveStat: "reflex", dc: 17, bonus: 2 } }, recordSeconds: 60 } });
  });
  it("Web Burst: a 30-foot cone, once per day, Reflex 22, Immobilized until Escape DC 22 (the Ethereal Web Trap's own DC on the same creature)", () => {
    expect(rowOf("web")).toMatchObject({ shape: { type: "cone", rangeFeet: 30 }, frequency: { max: 1, per: "day" }, save: { stat: "reflex", dc: 22 } });
    expect(deg("web", "failure")).toMatchObject({ conditions: [{ slug: "immobilized", durationSeconds: null }], endedBy: { escape: { dc: 22 } } });
    const trap = JSON.parse(readFileSync(`${requirePf2eDataDir().packsDir}/pathfinder-monster-core-2/ether-spider.json`, "utf8")).items.find((i) => i.name === "Ethereal Web Trap");
    expect(trap.system.description.value).toMatch(/Escape\]\{?[^)]*\)? DC 22|Escape\].*DC 22/s);
  });
  it("Hydraulic Asphyxiation: needs a submerged breath-holding target within 30 feet; Fortitude 18; Immobilized for 1 round and 1d4 rounds of air (twice on a critical failure)", () => {
    expect(rowOf("hydraulic")).toMatchObject({ requires: "submergedBreathHolding", save: { stat: "fortitude", dc: 18 }, shape: { type: "single", rangeFeet: 30 } });
    expect(deg("hydraulic", "failure")).toMatchObject({ conditions: [{ slug: "immobilized", durationSeconds: 6 }], airLoss: { formula: "1d4", multiplier: 1 } });
    expect(deg("hydraulic", "criticalFailure").airLoss).toEqual({ formula: "1d4", multiplier: 2 });
  });
  it("Rootbound: needs the gathlain not flying; Fortitude 17; Grabbed until the start of the gathlain's next turn", () => {
    expect(rowOf("rootbound")).toMatchObject({ requires: "notFlying", cost: 2, save: { stat: "fortitude", dc: 17 } });
    expect(deg("rootbound", "failure").conditions).toEqual([{ slug: "grabbed", durationSeconds: "actorNextTurnStart" }]);
  });
  it("Ravenous Earthunholy: Reflex 30 or Restrained, Escape DC 30; burial and the Ghoul are GM notes", () => {
    const e = rowOf("ravenous");
    expect(e.save).toEqual({ stat: "reflex", dc: 30 });
    expect(deg("ravenous", "failure")).toMatchObject({ conditions: [{ slug: "restrained", durationSeconds: null }], endedBy: { escape: { dc: 30 } } });
    expect(e.gmNotes.join(" ")).toMatch(/buried 6 feet deep/);
    expect(e.gmNotes.join(" ")).toMatch(/Ghoul/);
  });
  it("Amber Strikes: needs a successful Strike on the target; options Crystallize, Inject, Splash in that order, each as the text says", () => {
    const e = rowOf("amber");
    expect(e).toMatchObject({ requires: "lastStrike", save: null, degrees: null });
    expect(e.options.map((o) => o.id)).toEqual(["crystallize", "inject", "splash"]);
    const [cr, inj, spl] = e.options;
    expect(cr.save).toEqual({ stat: "reflex", dc: 48 });
    expect(cr.degrees.failure.conditions.map((c) => c.slug)).toEqual(["immobilized", "off-guard"]);
    expect(cr.degrees.failure).toMatchObject({ falls: true, endedBy: { escape: { dc: 48, assumed: true } } });
    expect(inj.save).toEqual({ stat: "fortitude", dc: 48 });
    expect(inj.degrees.failure.conditions).toEqual([{ slug: "sickened", value: 2, durationSeconds: null }]);
    expect(inj.degrees.criticalFailure.conditions).toEqual([{ slug: "sickened", value: 3, durationSeconds: null }]);
    expect(spl.save).toBeNull();
    expect(spl.degrees.failure.conditions).toEqual([{ slug: "dazzled", durationSeconds: "untilNextTurn" }]);
    expect(e.gmNotes.join(" ")).toMatch(/counteract rank 10, \+38/);
  });
});

describe("the record steps", () => {
  const record = (interact) => baseRecord({ escape: null, interact });
  it("endedByOf reads the flag from an effect document (object flags) and from a source, null otherwise", () => {
    const eff = endedEffect(baseRecord());
    expect(endedByOf(eff)).toMatchObject({ escape: { dc: 21 } });
    expect(endedByOf({ flags: { "pf2e-dungeon-crawl": { endedBy: baseRecord() } } })).toMatchObject({ escape: { dc: 21 } });
    expect(endedByOf({ flags: { "pf2e-dungeon-crawl": { flashWeb: {} } } })).toBeNull();
    expect(endedByOf(null)).toBeNull();
  });
  it("Viscous Choke: counts 1, 2, then finishes on the third with the +2 Reflex follow-up", () => {
    const then = { saveStat: "reflex", dc: 17, bonus: 2 };
    let r = record({ needed: 3, done: 0, by: "victimOrAdjacent", then });
    let step = interactStep(r);
    expect(step).toMatchObject({ finished: false, followUp: null });
    expect(step.record.interact.done).toBe(1);
    step = interactStep(step.record);
    expect(step).toMatchObject({ finished: false, followUp: null });
    expect(step.record.interact.done).toBe(2);
    step = interactStep(step.record);
    expect(step.finished).toBe(true);
    expect(step.followUp).toEqual({ saveStat: "reflex", dc: 17, bonus: 2 });
    expect(step.record.interact.done).toBe(3);
    r = step.record;
    expect(interactStep(r).record.interact.done).toBe(3); // never counts past needed
  });
  it("Cone of Chalk finishes at 1 (then: end) and the Fork's critical failure at 2", () => {
    const one = interactStep(record({ needed: 1, done: 0, by: "victim", then: "end" }));
    expect(one).toMatchObject({ finished: true, followUp: "end" });
    const two = interactStep(record({ needed: 2, done: 0, by: "victim", then: "end" }));
    expect(two.finished).toBe(false);
    expect(interactStep(two.record)).toMatchObject({ finished: true, followUp: "end" });
  });
  it("a record with no Interact count, or an unreadable one, never finishes", () => {
    expect(interactStep(baseRecord()).finished).toBe(false);
    expect(interactStep(null).finished).toBe(false);
    expect(interactStep(record({ needed: 0, done: 0, by: "victim", then: "end" })).finished).toBe(false);
  });
  it("the input record is never mutated", () => {
    const r = record({ needed: 3, done: 0, by: "victim", then: "end" });
    interactStep(r);
    expect(r.interact.done).toBe(0);
  });
});
