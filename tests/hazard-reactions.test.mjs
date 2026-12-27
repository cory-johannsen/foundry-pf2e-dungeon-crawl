import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  validateHazardReactionTable,
  hazardReactionsFor,
  hazardTriggerKinds,
  resetHazardDriftWarnings,
  parseDegreeSaveAction,
  parseChoiceSaveAction,
  resolveDegreeSave,
  chooseBetterSave,
  crashRect,
  shelfChain,
  HAZARD_TRIGGER_KINDS,
  HAZARD_RESOLVE_KINDS,
} from "../scripts/hazard-reactions.mjs";
import { HAZARD_FILES, packHazard, liveHazard, FakeCollection } from "./helpers/hazard-pack.mjs";

const load = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const RAW = load("data/hazard-reactions.json");
const TABLE = validateHazardReactionTable(RAW).entries;

// The pins from the plan (hazard, reaction, descriptionHash), re-printed from the 8.7.2 pack.
const PINS = {
  "steam-jet-5-6": ["Steaming Fields (5-6)", "Steam Jet", "029513ccff4576"],
  "steam-jet-7-8": ["Steaming Fields (7-8)", "Steam Jet", "1e9c1bc8bdb201"],
  "topple-apple-turnover": ["Apple Turnover", "Topple", "19947e31445f02"],
  "topple-viper-urn": ["Viper Urn", "Topple", "011544eb3a4b79"],
  "topple-toppling-shelves": ["Toppling Shelves", "Topple", "0b0f89ce724b27"],
  "spew-toxins": ["Toxic Furnace", "Spew Toxins", "1e622fc9b03694"],
  "toss-by-the-horns": ["By the Horns", "Toss", "08077e8063e6a4"],
};
// #3446: the eighth entry is a FREE action (hazards/poisoned-dart-gallery.json), not a reaction; it has its own tests (hazard-continuous-barrage-data.test.mjs).
const PRISON_KEYS = ["aethusas-prison-lockdown-protocol", "aethusas-prison-energy-immunity"]; // #3452
const BARRAGE = "continuous-barrage";
// #3450: the ninth is the Dance of Death's Prelude (an approachesWithin reaction from hazards/dance-of-death.json); its own tests are tests/hazard-forced-actions.test.mjs.
const PRELUDE_KEY = "dance-of-death-prelude";
const BLOOD_DRAIN_KEY = "blood-drain-drain-blood"; // #2749: an areaSave reaction from shades-of-blood-bestiary; its own tests are tests/hazard-blood-drain.test.mjs

/** The pack hazard in pack shape: items is the plain array the compendium stores. */
const packShaped = (key) => {
  const j = packHazard(key);
  return { name: j.name, type: "hazard", system: j.system, items: j.items };
};

beforeEach(() => resetHazardDriftWarnings());

describe("#2311 the shipped table", () => {
  it("validates against its JSON schema and with the runtime validator, with no problems", () => {
    const validate = new Ajv({ allErrors: true }).compile(load("data/schema/hazard-reactions.schema.json"));
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
    expect(validateHazardReactionTable(RAW).problems).toEqual([]);
  });

  it("has exactly the seven pinned entries plus Continuous Barrage (#3446) and the Dance of Death Prelude (#3450), each pinned by the hash the plan printed and by a real pack text", () => {
    expect(TABLE.map((e) => e.key).sort()).toEqual([...Object.keys(PINS), BARRAGE, PRELUDE_KEY, BLOOD_DRAIN_KEY, ...PRISON_KEYS].sort()); // #3452: the two Aethusa's Prison reactions are pinned in tests/hazard-takes-damage.test.mjs
    for (const e of TABLE.filter((x) => x.key !== BARRAGE && x.key !== PRELUDE_KEY && x.key !== BLOOD_DRAIN_KEY && !PRISON_KEYS.includes(x.key))) {
      const [hazard, reaction, hash] = PINS[e.key];
      expect([e.hazard, e.reaction, e.descriptionHash]).toEqual([hazard, reaction, hash]);
      const item = packHazard(e.key).items.find((i) => i.name === e.reaction);
      expect(descriptionHash(item.system.description.value)).toBe(e.descriptionHash);
      expect(item.system.actionType.value).toBe("reaction");
    }
  });

  it("uses only the vocabulary the runtime knows, with a reviewer note on every entry", () => {
    for (const e of TABLE) {
      expect(HAZARD_TRIGGER_KINDS).toContain(e.trigger.kind);
      expect(HAZARD_RESOLVE_KINDS).toContain(e.resolve.kind);
      expect(e.reviewer.length).toBeGreaterThanOrEqual(10);
    }
  });

  it("drops a bad entry with a problem and still loads the rest", () => {
    const good = RAW.entries[0];
    const raw = { ...RAW, entries: [{ ...good, descriptionHash: "nothex" }, good, { ...good, key: "other", trigger: { kind: "bogus" } }] };
    const { entries, problems } = validateHazardReactionTable(raw);
    expect(entries.map((e) => e.key)).toEqual([good.key]);
    expect(problems.some((p) => /descriptionHash/.test(p))).toBe(true);
    expect(problems.some((p) => /trigger/.test(p))).toBe(true);
  });

  it("drops a duplicate key and a duplicate pin", () => {
    const e = RAW.entries[0];
    const { entries, problems } = validateHazardReactionTable({ ...RAW, entries: [e, { ...e }] });
    expect(entries).toHaveLength(1);
    expect(problems.join()).toMatch(/duplicate/);
  });

  it("rejects a non-object table without throwing", () => {
    expect(validateHazardReactionTable(null).entries).toEqual([]);
    expect(validateHazardReactionTable({}).problems.length).toBe(1);
  });
});

describe("#2311 hazardReactionsFor on the REAL pack hazards", () => {
  for (const key of Object.keys(PINS)) {
    it(`${key}: matches its own entry for the pack shape and the live shape`, () => {
      expect(hazardReactionsFor(packShaped(key), TABLE).map((e) => e.key)).toEqual([key]);
      const live = liveHazard(key);
      expect(live.items).toBeInstanceOf(FakeCollection);
      expect(hazardReactionsFor(live, TABLE).map((e) => e.key)).toEqual([key]);
    });

    it(`${key}: a drifted reaction text matches nothing and tells the GM once`, () => {
      const onDrift = vi.fn();
      const live = liveHazard(key);
      for (const i of live.items) if (i.name === PINS[key][1]) i.system = { ...i.system, description: { value: `${i.system.description.value} changed` } };
      expect(hazardReactionsFor(live, TABLE, { onDrift })).toEqual([]);
      expect(hazardReactionsFor(live, TABLE, { onDrift })).toEqual([]);
      expect(onDrift).toHaveBeenCalledTimes(1);
      expect(onDrift.mock.calls[0][0]).toMatchObject({ hazard: PINS[key][0], reaction: PINS[key][1] });
    });
  }

  it("a hazard with another name matches nothing, even with the same reaction item (a renamed hazard fails closed)", () => {
    const live = liveHazard("topple-viper-urn");
    live.name = "Some Other Urn";
    expect(hazardReactionsFor(live, TABLE)).toEqual([]);
  });

  it("an item of the right name that is not a reaction action matches nothing", () => {
    const live = liveHazard("topple-viper-urn");
    for (const i of live.items) if (i.name === "Topple") i.system = { ...i.system, actionType: { value: "action" } };
    expect(hazardReactionsFor(live, TABLE)).toEqual([]);
  });

  it("an off entry is never returned", () => {
    const off = TABLE.map((e) => ({ ...e, status: "off", reason: "test" }));
    expect(hazardReactionsFor(liveHazard("spew-toxins"), off)).toEqual([]);
  });

  it("an actor with no items or a null actor matches nothing", () => {
    expect(hazardReactionsFor({ name: "Viper Urn" }, TABLE)).toEqual([]);
    expect(hazardReactionsFor(null, TABLE)).toEqual([]);
    expect(hazardReactionsFor(liveHazard("spew-toxins"), [])).toEqual([]);
  });

  it("hazardTriggerKinds lists the matched trigger kinds, null for a hazard with no entry", () => {
    expect(hazardTriggerKinds(liveHazard("topple-viper-urn"), TABLE)).toEqual(["tripWire"]);
    expect(hazardTriggerKinds(liveHazard("topple-toppling-shelves"), TABLE)).toEqual(["attackNotDestroyed"]);
    expect(hazardTriggerKinds({ name: "Hidden Pit", items: [] }, TABLE)).toBeNull();
  });
});

describe("#2311 parseDegreeSaveAction / resolveDegreeSave on the real Toss text", () => {
  const toss = () => packHazard("toss-by-the-horns").items.find((i) => i.name === "Toss").system.description.value;

  it("reads the save, DC, damage and the four degrees from the item's own text", () => {
    const spec = parseDegreeSaveAction(toss());
    expect(spec).toMatchObject({ save: "fortitude", dc: 29, damage: [{ formula: "(2d12+13)", type: "bludgeoning" }] });
  });

  it("critical success: unaffected", () => {
    expect(resolveDegreeSave("criticalSuccess", parseDegreeSaveAction(toss()))).toEqual({ multiplier: 0, prone: false, persistent: null });
  });
  it("success: half damage", () => {
    expect(resolveDegreeSave("success", parseDegreeSaveAction(toss()))).toEqual({ multiplier: 0.5, prone: false, persistent: null });
  });
  it("failure: full damage and Prone", () => {
    expect(resolveDegreeSave("failure", parseDegreeSaveAction(toss()))).toEqual({ multiplier: 1, prone: true, persistent: null });
  });
  it("critical failure: double damage, Prone and the persistent bleed the text names", () => {
    expect(resolveDegreeSave("criticalFailure", parseDegreeSaveAction(toss()))).toEqual({
      multiplier: 2,
      prone: true,
      persistent: { formula: "1d12", type: "bleed" },
    });
  });
  it("an unknown outcome affects nothing", () => {
    expect(resolveDegreeSave(null, parseDegreeSaveAction(toss()))).toEqual({ multiplier: 0, prone: false, persistent: null });
  });
  it("returns null for a text outside the shape (no degrees, a basic save, a degree it cannot read)", () => {
    expect(parseDegreeSaveAction(`<p>@Check[fortitude|dc:20|basic] @Damage[2d6[fire]]</p>`)).toBeNull();
    expect(parseDegreeSaveAction(toss().replace("takes half damage", "gains a boon"))).toBeNull();
    expect(parseDegreeSaveAction(undefined)).toBeNull();
    // A basic save with the four degrees is not a degree save; a missing DC or an unreadable damage term is not either.
    expect(parseDegreeSaveAction(toss().replace("fortitude|dc:29", "fortitude|dc:29|basic"))).toBeNull();
    expect(parseDegreeSaveAction(toss().replace("|dc:29", ""))).toBeNull();
    expect(parseDegreeSaveAction(toss().replace("(2d12+13)[bludgeoning]", "lots[bludgeoning]"))).toBeNull();
  });
});

describe("#2311 chooseBetterSave", () => {
  const stat = (mod) => ({ mod });
  it("picks the save with the higher modifier (Statistic#mod, the live shape)", () => {
    expect(chooseBetterSave({ saves: { reflex: stat(5), fortitude: stat(9), will: stat(1) } })).toBe("fortitude");
    expect(chooseBetterSave({ saves: { reflex: stat(10), fortitude: stat(9) } })).toBe("reflex");
  });
  it("breaks a tie toward Reflex and falls back to the save that exists", () => {
    expect(chooseBetterSave({ saves: { reflex: stat(4), fortitude: stat(4) } })).toBe("reflex");
    expect(chooseBetterSave({ saves: { fortitude: stat(4) } })).toBe("fortitude");
    expect(chooseBetterSave({ saves: {} })).toBeNull();
    expect(chooseBetterSave(null)).toBeNull();
  });
});

describe("#2311 crashRect and shelfChain", () => {
  const shelf = { gx: 5, gy: 5, gw: 1, gh: 1 };
  it("falls away from the triggering creature on the dominant axis, 2x2 squares, starting at the shelf's far edge", () => {
    expect(crashRect(shelf, { gx: 3, gy: 5, gw: 1, gh: 1 })).toEqual({ gx: 6, gy: 5, gw: 2, gh: 2 }); // trigger west: falls east
    expect(crashRect(shelf, { gx: 7, gy: 5, gw: 1, gh: 1 })).toEqual({ gx: 3, gy: 5, gw: 2, gh: 2 }); // trigger east: falls west
    expect(crashRect(shelf, { gx: 5, gy: 8, gw: 1, gh: 1 })).toEqual({ gx: 5, gy: 3, gw: 2, gh: 2 }); // trigger south: falls north
  });
  it("shifts the block toward the trigger's side when the trigger is off the line", () => {
    expect(crashRect(shelf, { gx: 2, gy: 4, gw: 1, gh: 1 })).toEqual({ gx: 6, gy: 4, gw: 2, gh: 2 });
  });
  it("a trigger on the shelf's own square falls south (no direction exists)", () => {
    expect(crashRect(shelf, { gx: 5, gy: 5, gw: 1, gh: 1 })).toEqual({ gx: 5, gy: 6, gw: 2, gh: 2 });
  });
  it("shelfChain returns the other shelves in the crash area once each, never the visited ones", () => {
    const rect = { gx: 6, gy: 5, gw: 2, gh: 2 };
    const shelves = [
      { id: "a", fp: { gx: 5, gy: 5, gw: 1, gh: 1 } },
      { id: "b", fp: { gx: 6, gy: 5, gw: 1, gh: 1 } },
      { id: "b", fp: { gx: 6, gy: 5, gw: 1, gh: 1 } },
      { id: "c", fp: { gx: 7, gy: 6, gw: 1, gh: 1 } },
      { id: "d", fp: { gx: 9, gy: 9, gw: 1, gh: 1 } },
    ];
    expect(shelfChain({ rect, shelves, visited: new Set(["a"]) }).map((s) => s.id)).toEqual(["b", "c"]);
    expect(shelfChain({ rect, shelves, visited: new Set(["a", "b"]) }).map((s) => s.id)).toEqual(["c"]);
  });
});

describe("#2311 parseChoiceSaveAction on the real Apple Turnover text", () => {
  const apple = () => packHazard("topple-apple-turnover").items.find((i) => i.name === "Topple").system.description.value;
  it("reads the two save choices, the DC and the condition from the item's own text", () => {
    expect(parseChoiceSaveAction(apple())).toEqual({ saves: ["reflex", "fortitude"], dc: 19, condition: { slug: "clumsy", value: 1 } });
  });
  it("returns null for a text outside the shape", () => {
    expect(parseChoiceSaveAction(apple().replace("Reflex or Fortitude", "Reflex"))).toBeNull();
    expect(parseChoiceSaveAction(apple().replace("DC 19", "the usual DC"))).toBeNull();
    expect(parseChoiceSaveAction(apple().replace(/@UUID\[[^\]]*\]\{Clumsy 1\}/, "a sprain"))).toBeNull();
    expect(parseChoiceSaveAction(null)).toBeNull();
  });
});
