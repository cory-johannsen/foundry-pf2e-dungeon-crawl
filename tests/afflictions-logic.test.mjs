import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import {
  loadAfflictionTable, resolveAffliction, isImmuneToAffliction, startingStage, decideNextStage,
  nextSaveDue, hasExpired, buildMarkerRecord, matchesSourceItem,
} from "../scripts/afflictions.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1909: a missing pf2e data directory skips; a present one at the wrong version fails.
const data = checkPf2eDataDir();

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-afflictions.json");
const schema = load("data/schema/npc-afflictions.schema.json");
const hashOf = descriptionHash;
const table = loadAfflictionTable(raw, { hashOf });
// #2993: the ten swarm afflictions are listed and pinned against their real items in tests/afflictions-swarm-venoms.test.mjs
const SWARM_2993 = ["spider-swarm-venom", "spider-swarm-venom-dc13", "centipede-swarm-venom", "putrid-plague", "zombie-plague", "ravenous-sickness", "pyrexic-malaria", "marrow-rot", "tick-fever", "karumzek-venom"];
const jungle = () => resolveAffliction("jungle drake venom", table);

describe("npc-afflictions table (#1103)", () => {
  it("validates against the schema and loads all ten entries", () => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    const ok = ajv.compile(schema)(raw);
    expect(ok).toBe(true);
    expect(table.disabled).toEqual([]);
    expect([...table.entries.keys()].filter((k) => !SWARM_2993.includes(k)).sort()).toEqual(["black-apoxia", "elite-snapdrake-pollen", "flea-fever", "flesset-poison", "giant-ant-venom", "jungle-drake-venom", "mandragora-swarm-venom", "marshy-snapdrake-pollen", "numbing-toxin", "snapdrake-pollen", "vargouilles-kiss", "vargouille-transformation", "xill-eggs", "befouled-body", "filth-fever-dc14", "filth-fever-dc19", "filth-fever-dc20", "filth-fever-dc20-day", "filth-fever-dc25", "amnesia-venom-dezullon", "amnesia-venom-dezullon-thicket", "amnesia-venom-dezullon-three-stage"].sort()); // #3719: the amnesia venoms; #2764: the three Snapdrake pollens; #3562: the hour- and day-scale diseases
  });

  it("Black Apoxia is no longer manualStages: stages 2 and 3 lock Fatigued, stage 4 is death (#1666)", () => {
    const apoxia = resolveAffliction("black apoxia", table);
    expect(apoxia.manualStages).not.toBe(true);
    expect(jungle().manualStages).not.toBe(true);
    expect(apoxia.stages.map((s) => s.lockedCondition ?? null)).toEqual([null, "fatigued", "fatigued", null]);
    expect(apoxia.stages.map((s) => s.outcome ?? null)).toEqual([null, null, null, "death"]);
    expect(apoxia.stages[3].conditions).toEqual([]);
  });

  it("#2993: a stage's damage may be a flat number (Spider Swarm Venom stage 1: 1 poison), in the hand validator and the schema", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const all = structuredClone(raw);
    const apoxia = all.find((e) => e.slug === "black-apoxia");
    apoxia.stages[1].damage = [{ formula: "1", type: "poison" }];
    expect(validate(all), JSON.stringify(validate.errors)).toBe(true);
    expect(loadAfflictionTable([apoxia], { hashOf }).disabled).toEqual([]);
    apoxia.stages[1].damage = [{ formula: "lots", type: "poison" }];
    expect(validate(all)).toBe(false);
    expect(loadAfflictionTable([apoxia], { hashOf }).disabled[0].reason).toMatch(/damage malformed/);
  });

  it("the hand validator and the schema both reject a bad lockedCondition, outcome, or a death stage with conditions (#1666)", () => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    const validate = ajv.compile(schema);
    const apoxia = () => structuredClone(raw.find((e) => e.slug === "black-apoxia"));
    const bad = {
      "a lock not among the stage's conditions": (d) => { d.stages[1].lockedCondition = "sickened"; },
      "an unknown outcome": (d) => { d.stages[3].outcome = "petrify"; },
      "a death stage that lists conditions": (d) => { d.stages[3].conditions = [{ slug: "fatigued" }]; },
      "a death stage that deals damage": (d) => { d.stages[3].damage = [{ formula: "1d6", type: "fire" }]; },
    };
    for (const [name, mutate] of Object.entries(bad)) {
      const d = apoxia();
      mutate(d);
      const out = loadAfflictionTable([d], { hashOf });
      expect(out.entries.size, name).toBe(0);
      expect(out.disabled[0].reason, name).toMatch(/lockedCondition|outcome|death/);
    }
    // The schema agrees on the two that it can express.
    for (const mutate of [bad["an unknown outcome"], (d) => { d.stages[1].lockedCondition = 5; }]) {
      const all = structuredClone(raw);
      mutate(all.find((e) => e.slug === "black-apoxia"));
      expect(validate(all)).toBe(false);
    }
    expect(validate(raw)).toBe(true);
  });

  it("rejects a missing save DC and a bad stage list", () => {
    const noDc = structuredClone(raw[0]);
    delete noDc.save.dc;
    const noStages = { ...structuredClone(raw[1]), stages: [] };
    const out = loadAfflictionTable([noDc, noStages], { hashOf });
    expect(out.entries.size).toBe(0);
    expect(out.disabled.map((d) => d.slug)).toEqual(["jungle-drake-venom", "numbing-toxin"]);
    expect(out.disabled[0].reason).toMatch(/save/);
    expect(out.disabled[1].reason).toMatch(/stage/);
  });

  it("disables an entry whose reviewed text hash is stale", () => {
    const stale = structuredClone(raw);
    stale[0].reviewed.sourceText += " Edited.";
    const out = loadAfflictionTable(stale, { hashOf });
    expect(out.entries.has("jungle-drake-venom")).toBe(false);
    expect(out.disabled).toEqual([{ slug: "jungle-drake-venom", reason: expect.stringMatching(/hash/) }]);
  });

  it("matchesSourceItem compares the live item's description to the reviewed hash", () => {
    const def = jungle();
    expect(matchesSourceItem(def, def.reviewed.sourceText, { hashOf })).toBe(true);
    expect(matchesSourceItem(def, def.reviewed.sourceText + " changed", { hashOf })).toBe(false);
  });

  it.skipIf(data.missing)("each entry's hash still matches the real compendium item when the pack is installed", () => {
    requirePf2eDataDir();
    const base = `${data.packsDir}/`;
    const files = { "xill-eggs": "pathfinder-bestiary-2/xill.json", "jungle-drake-venom": "pathfinder-monster-core/jungle-drake.json", "numbing-toxin": "pathfinder-monster-core-2/shriezyx.json", "black-apoxia": "pathfinder-bestiary-3/kurobozu.json", "giant-ant-venom": "battlecry-bestiary/giant-ant-army.json", "mandragora-swarm-venom": "kingmaker-bestiary/mandragora-swarm.json", "flea-fever": "extinction-curse-bestiary/book-1-the-show-must-go-on/flea-swarm.json", "snapdrake-pollen": "rage-of-elements-bestiary/snapdrake.json", "marshy-snapdrake-pollen": "pfs-season-7-bestiary/7-07/marshy-snapdrake.json", "elite-snapdrake-pollen": "pfs-season-5-bestiary/5-11/elite-mutant-cryptid-snapdrake.json", "flesset-poison": "hazards/poisoned-dart-gallery.json", "vargouilles-kiss": "crown-of-the-kobold-king-bestiary/vargouille.json", "vargouille-transformation": "agents-of-edgewatch-bestiary/book-1-devil-at-the-dreaming-palace/vargouille.json", "befouled-body": "hellbreakers-bestiary/sarcovalt.json", "filth-fever-dc14": "lost-omens-bestiary/travel-guide/vulture-rat.json", "filth-fever-dc19": "pathfinder-bestiary-2/carrion-golem.json", "filth-fever-dc20": "pathfinder-bestiary/otyugh.json", "filth-fever-dc20-day": "pfs-season-1-bestiary/quests/injured-weak-otyugh.json", "filth-fever-dc25": "abomination-vaults-bestiary/book-1-ruins-of-gauntlight/otari-ilvashti.json" }; // #3446: the gallery hazard owns Flesset Poison // #2799: the two swarm afflictions
    for (const def of table.entries.values()) {
      if (SWARM_2993.includes(def.slug)) continue;
      if (def.slug.startsWith("amnesia-venom-")) continue; // #3719: pinned against the real items (several creatures, one equipment item) in tests/afflictions-amnesia-venom.test.mjs
      const actor = JSON.parse(readFileSync(base + files[def.slug], "utf8"));
      const item = actor.items.find((i) => i.name === def.name);
      expect(hashOf(item.system.description.value), def.slug).toBe(def.reviewed.textHash);
    }
    // #3562: each pinned alternate wording is another creature's real item text
    const alternates = { "filth-fever-dc14": "book-of-the-dead-bestiary/zombie-snake.json", "filth-fever-dc20": "blood-lords-bestiary/book-2-graveclaw/meat-guardian.json" };
    for (const [slug, file] of Object.entries(alternates)) {
      const def = table.entries.get(slug);
      const item = JSON.parse(readFileSync(base + file, "utf8")).items.find((i) => i.name === def.name);
      expect(def.reviewed.alternates.map((a) => a.textHash), slug).toContain(hashOf(item.system.description.value));
    }
  });
});

describe("resolveAffliction", () => {
  it("resolves case-insensitively by name or slug and tolerates the venom/toxin suffix", () => {
    expect(resolveAffliction("Jungle Drake Venom", table).slug).toBe("jungle-drake-venom");
    expect(resolveAffliction("numbing toxin", table).slug).toBe("numbing-toxin");
    expect(resolveAffliction("black apoxia", table).slug).toBe("black-apoxia");
    expect(resolveAffliction("jungle-drake-venom", table).slug).toBe("jungle-drake-venom");
    expect(resolveAffliction("jungle drake toxin", table).slug).toBe("jungle-drake-venom");
  });
  it("returns null for an unknown or empty name", () => {
    expect(resolveAffliction("mystery goo", table)).toBeNull();
    expect(resolveAffliction("", table)).toBeNull();
    expect(resolveAffliction(null, table)).toBeNull();
  });
});

describe("isImmuneToAffliction", () => {
  const actor = (types) => ({ system: { attributes: { immunities: types.map((type) => ({ type })) } } });
  it("is true for poison immunity against a poison, false for unrelated, false when malformed", () => {
    expect(isImmuneToAffliction(actor(["poison"]), ["poison"])).toBe(true);
    expect(isImmuneToAffliction(actor(["fire"]), ["poison"])).toBe(false);
    expect(isImmuneToAffliction(actor(["poison"]), ["disease"])).toBe(false);
    expect(isImmuneToAffliction(null, ["poison"])).toBe(false);
    expect(isImmuneToAffliction({ system: { attributes: { immunities: "poison" } } }, ["poison"])).toBe(false);
  });
});

describe("startingStage", () => {
  it("maps the initial save degree", () => {
    const definition = jungle();
    expect(startingStage({ degree: "criticalSuccess", definition })).toBeNull();
    expect(startingStage({ degree: "success", definition })).toBeNull();
    expect(startingStage({ degree: "failure", definition })).toBe(1);
    expect(startingStage({ degree: "criticalFailure", definition })).toBe(2);
    expect(startingStage({ degree: "criticalFailure", definition: { stages: [{}] } })).toBe(1);
  });
});

describe("decideNextStage", () => {
  it.each([
    [2, "criticalSuccess", 3, 0],
    [2, "success", 3, 1],
    [1, "success", 3, 0],
    [2, "failure", 3, 3],
    [3, "failure", 3, 3],
    [2, "criticalFailure", 3, 3],
    [1, "criticalFailure", 3, 3],
    [1, "criticalFailure", 2, 2],
    [3, "criticalSuccess", 3, 1],
  ])("stage %s, %s of %s stages -> %s", (stage, degree, stageCount, expected) => {
    expect(decideNextStage({ stage, degree, stageCount })).toBe(expected);
  });
});

describe("nextSaveDue / hasExpired", () => {
  const def = () => jungle();
  const rec = (over = {}) => ({ pending: false, stage: 1, lastSaveAt: 100, afflictedAt: 100, ...over });
  it("is false when pending, in onset, or the stage has no duration", () => {
    expect(nextSaveDue(rec({ pending: true }), def(), 10_000)).toBe(false);
    expect(nextSaveDue(rec({ stage: 0, onsetUntil: 500 }), def(), 10_000)).toBe(false);
    const apoxia = resolveAffliction("black apoxia", table);
    expect(nextSaveDue(rec({ stage: 4 }), apoxia, 10_000_000)).toBe(false);
  });
  it("is true only once the stage duration has elapsed", () => {
    expect(nextSaveDue(rec(), def(), 105)).toBe(false);
    expect(nextSaveDue(rec(), def(), 106)).toBe(true);
  });
  it("hasExpired follows maxDuration from when the affliction began", () => {
    expect(hasExpired(rec(), def(), 135)).toBe(false);
    expect(hasExpired(rec(), def(), 136)).toBe(true);
    expect(hasExpired(rec({ afflictedAt: null }), def(), 1e9)).toBe(false);
    expect(hasExpired(rec(), resolveAffliction("black apoxia", table), 1e9)).toBe(false);
  });
});

describe("buildMarkerRecord", () => {
  it("is a pending exposure with the module flag shape", () => {
    expect(buildMarkerRecord({ def: jungle(), sourceTokenId: "tok1", round: 3, worldTime: 600 })).toEqual({
      slug: "jungle-drake-venom", name: "Jungle Drake Venom", sourceTokenId: "tok1", exposedAtRound: 3,
      pending: true, stage: 0, stageStartedAt: 600, lastSaveAt: 600, afflictedAt: null,
      appliedConditions: [], nextSaveBonus: 0,
    });
  });
});
