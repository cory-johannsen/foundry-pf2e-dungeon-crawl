import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateFireTable, fireEntryFor } from "../scripts/npc-fire-abilities.mjs";

// #1591: every reviewed fire-table entry has a real pf2e item behind it, and the shipped table obeys its JSON schema.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-fire-abilities-slice.json").entries;
const shipped = load("data/npc-fire-abilities.json");
const { entries } = validateFireTable(shipped);

describe("fire abilities audit", () => {
  it("every slice item named in the table matches exactly one entry", () => {
    for (const f of slice) {
      const matches = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(f.item.system.description.value));
      const named = entries.some((e) => e.name === f.name);
      expect(matches.length, f.name).toBe(named ? 1 : 0);
      if (named) expect(fireEntryFor(f.item, entries), f.name).toBe(matches[0]);
    }
  });
  it("the table has no entry without a slice item", () => {
    for (const e of entries) expect(slice.some((f) => f.name === e.name && descriptionHash(f.item.system.description.value) === e.descriptionHash), e.name).toBe(true);
  });
  it("the shipped table obeys its JSON schema", () => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    const validate = ajv.compile(load("data/schema/npc-fire-abilities.schema.json"));
    expect(validate(shipped), JSON.stringify(validate.errors)).toBe(true);
  });
  it("the schema rejects an entry with an unknown family", () => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    const validate = ajv.compile(load("data/schema/npc-fire-abilities.schema.json"));
    const bad = structuredClone(shipped);
    bad.entries[0].family = "mystery";
    expect(validate(bad)).toBe(false);
  });
  describe("#1980 variants", () => {
    const validator = () => new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-fire-abilities.schema.json"));
    const withEntry = (fn) => {
      const raw = structuredClone(shipped);
      fn(raw.entries);
      return raw;
    };
    const gate = (raw, name = "Reactive Strike") => raw.find((e) => e.family === "reactionGate" && e.name === name);
    it("a reactionGate entry is valid, and the schema rejects an empty list, a non-string list and an extra field", () => {
      const v = validator();
      expect(v(shipped), JSON.stringify(v.errors)).toBe(true);
      expect(v(withEntry((es) => { gate(es).requiresAnyRollOption = []; }))).toBe(false);
      expect(v(withEntry((es) => { gate(es).requiresAnyRollOption = [1]; }))).toBe(false);
      expect(v(withEntry((es) => { gate(es).requiresAnyRollOption = "elemental-attunement:air"; }))).toBe(false);
      expect(v(withEntry((es) => { gate(es).extra = true; }))).toBe(false);
      expect(v(withEntry((es) => { delete gate(es).requiresAnyRollOption; }))).toBe(false);
    });
    it("a moveThenUse entry's requiresRollOption may be a string or a non-empty list, not an empty one", () => {
      const v = validator();
      const move = (es) => es.find((e) => e.family === "moveThenUse");
      expect(v(withEntry((es) => { move(es).requiresRollOption = ["elemental-attunement:fire", "elemental-attunement:air"]; })), JSON.stringify(v.errors)).toBe(true);
      expect(v(withEntry((es) => { move(es).requiresRollOption = []; }))).toBe(false);
    });
    it("a moveThenStrike entry needs its fly move and strike rule and takes no extra field", () => {
      const v = validator();
      const tc = (es) => es.find((e) => e.family === "moveThenStrike");
      expect(v(shipped), JSON.stringify(v.errors)).toBe(true);
      expect(v(withEntry((es) => { delete tc(es).strike; }))).toBe(false);
      expect(v(withEntry((es) => { tc(es).strike = { limb: "tendril" }; }))).toBe(false);
      expect(v(withEntry((es) => { tc(es).strike.notAttackedThisTurn = false; }))).toBe(false);
      expect(v(withEntry((es) => { tc(es).move.mode = "swim"; }))).toBe(false);
      expect(v(withEntry((es) => { tc(es).extra = 1; }))).toBe(false);
    });
    it("a multiStrike entry needs two or more distinct-target strikes and its roll option, with no extra field", () => {
      const v = validator();
      const sf = (es) => es.find((e) => e.family === "multiStrike");
      expect(v(shipped), JSON.stringify(v.errors)).toBe(true);
      expect(v(withEntry((es) => { sf(es).strikes = 1; }))).toBe(false);
      expect(v(withEntry((es) => { sf(es).distinctTargets = false; }))).toBe(false);
      expect(v(withEntry((es) => { delete sf(es).rollOption; }))).toBe(false);
      expect(v(withEntry((es) => { delete sf(es).limb; }))).toBe(false);
      expect(v(withEntry((es) => { delete sf(es).requiresRollOption; }))).toBe(false);
      expect(v(withEntry((es) => { sf(es).extra = 1; }))).toBe(false);
    });
    it("an eruptionPush entry needs its gate, follow-up item and a push no shorter on a failure than on a success", () => {
      const v = validator();
      const tide = (es) => es.find((e) => e.family === "eruptionPush");
      expect(v(shipped), JSON.stringify(v.errors)).toBe(true);
      expect(v(withEntry((es) => { delete tide(es).then; }))).toBe(false);
      expect(v(withEntry((es) => { delete tide(es).push; }))).toBe(false);
      expect(v(withEntry((es) => { tide(es).push = { feet: 20 }; }))).toBe(false);
      expect(v(withEntry((es) => { tide(es).push.successFeet = 0; }))).toBe(false);
      expect(v(withEntry((es) => { delete tide(es).requiresRollOption; }))).toBe(false);
      expect(v(withEntry((es) => { tide(es).extra = 1; }))).toBe(false);
    });
    it("an afterStrikeUse entry needs its gate, a hit by a named limb and the grapple use, with no extra field", () => {
      const v = validator();
      const entomb = (es) => es.find((e) => e.family === "afterStrikeUse");
      expect(v(shipped), JSON.stringify(v.errors)).toBe(true);
      expect(v(withEntry((es) => { delete entomb(es).afterStrike; }))).toBe(false);
      expect(v(withEntry((es) => { entomb(es).afterStrike.outcome = "miss"; }))).toBe(false);
      expect(v(withEntry((es) => { delete entomb(es).afterStrike.limb; }))).toBe(false);
      expect(v(withEntry((es) => { entomb(es).use = "trip"; }))).toBe(false);
      expect(v(withEntry((es) => { delete entomb(es).requiresRollOption; }))).toBe(false);
      expect(v(withEntry((es) => { entomb(es).extra = 1; }))).toBe(false);
    });
    it("an areaSaveCondition entry needs its gate, radius, save, DC, failure condition and escalation, with no extra field", () => {
      const v = validator();
      const briar = (es) => es.find((e) => e.family === "areaSaveCondition");
      expect(v(shipped), JSON.stringify(v.errors)).toBe(true);
      for (const mutate of [
        (b) => { delete b.requiresRollOption; },
        (b) => { b.radiusFeet = 0; },
        (b) => { b.save = "luck"; },
        (b) => { delete b.dc; },
        (b) => { delete b.onFail; },
        (b) => { b.onFail.durationSeconds = 0; },
        (b) => { delete b.escalation.source; },
        (b) => { delete b.escalation; },
        (b) => { b.extra = 1; },
      ]) expect(v(withEntry((es) => mutate(briar(es))))).toBe(false);
    });
    it("an attunementSwitch entry needs the attunement option and a cost of 1 to 3, with no extra field", () => {
      const v = validator();
      const sw = (es) => es.find((e) => e.family === "attunementSwitch");
      expect(v(shipped), JSON.stringify(v.errors)).toBe(true);
      for (const mutate of [(e) => { delete e.option; }, (e) => { e.option = "other"; }, (e) => { e.cost = 0; }, (e) => { e.cost = 4; }, (e) => { delete e.cost; }, (e) => { e.extra = 1; }]) {
        expect(v(withEntry((es) => mutate(sw(es))))).toBe(false);
      }
    });
  });
});
