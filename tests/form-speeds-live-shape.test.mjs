// #1931 live check: a Quasit in Wolf Form kept its fly Speed. pf2e 8.7.2 deletes the derived `system.attributes.speed`
// (the Speeds live at `system.movement.speeds[type].base`, the source at `_source.system.attributes.speed`), so a Speed
// read from `attributes.speed` found nothing and no FlatModifier was built. These fixtures carry the LIVE shape
// (read-only live query, Giant Mantis: attributes.speed ABSENT, movement.speeds land/climb/fly with value and base, null for the rest).
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { actorSpeedsOf, formSpeedRules } from "../scripts/form-strikes.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates, NPC_SELF_VOCABULARY_CAP } from "../scripts/agent-candidates.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { currentForm } from "../scripts/form-state.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const data = checkPf2eDataDir();

const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const quasit = table.find((e) => e.key === "change-shape|quasit");

/** The live shape of a Quasit's Speeds: land 15 and fly 35 in the source and in the base. `attributes.speed` is absent. */
const liveSpeeds = (base = { land: 15, fly: 35 }) => ({
  _source: { system: { attributes: { speed: { value: base.land, otherSpeeds: base.fly ? [{ type: "fly", value: base.fly }] : [], details: "" } } } },
  system: {
    attributes: {},
    movement: {
      speeds: {
        land: { value: base.land, base: base.land },
        burrow: null, climb: null,
        fly: base.fly ? { value: base.fly, base: base.fly } : null,
        swim: null,
        travel: { value: base.land, base: base.land },
      },
    },
  },
});

describe("actorSpeedsOf reads the live shape (#1931)", () => {
  it("reads the base Speeds from system.movement.speeds, ignoring travel and null types", () => {
    expect(actorSpeedsOf(liveSpeeds())).toEqual({ land: 15, fly: 35 });
  });
  it("reads the base, not a value an earlier effect already changed", () => {
    const a = liveSpeeds();
    a.system.movement.speeds.fly.value = 0;
    a.system.movement.speeds.land.value = 40;
    expect(actorSpeedsOf(a)).toEqual({ land: 15, fly: 35 });
  });
  it("falls back to the source Speeds when the derived data is not there", () => {
    const a = liveSpeeds();
    delete a.system.movement;
    expect(actorSpeedsOf(a)).toEqual({ land: 15, fly: 35 });
  });
  it("still reads the compendium shape (system.attributes.speed)", () => {
    expect(actorSpeedsOf({ system: { attributes: { speed: { value: 15, otherSpeeds: [{ type: "fly", value: 35 }] } } } })).toEqual({ land: 15, fly: 35 });
  });
  it("the Wolf deltas from the live shape drop the fly Speed", () => {
    const wolf = quasit.steps[0].forms.find((f) => f.slug === "wolf");
    expect(formSpeedRules(actorSpeedsOf(liveSpeeds()), wolf.speeds).map((r) => `${r.key}:${r.selector}:${r.value}`)).toEqual(["BaseSpeed:land:40", "FlatModifier:fly-speed:-35", "BaseSpeed:climb:10"]);
  });
});

describe("Quasit Wolf Form through the real executor (#1931)", () => {
  it.skipIf(data.missing)("creates the effect with the fly Speed removed for a live-shaped Quasit", async () => {
    requirePf2eDataDir();
    const real = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-bestiary/quasit.json`, "utf8")).items.find((i) => i.name === "Change Shape");
    const store = {};
    const effects = new Map();
    const actor = {
      name: "Quasit", type: "npc", uuid: "Actor.q1", items: effects, ...liveSpeeds(),
      getFlag: (_n, k) => store[k], setFlag: vi.fn(async (_n, k, v) => { store[k] = v; }), unsetFlag: vi.fn(async (_n, k) => { delete store[k]; }),
      deleteEmbeddedDocuments: vi.fn(async () => {}), hasCondition: () => false,
    };
    const combatant = { id: "c1", actor, token: { id: "t1" } };
    const combat = { round: 1, turn: 0, combatants: [combatant] };
    const created = [];
    const createTimedEffectFromRules = vi.fn(async (_c, _i, _t, rules, seconds, opts) => {
      const doc = { id: "fx1", uuid: "Actor.q1.Item.fx1", type: "effect", parent: actor, rules, seconds, opts };
      created.push(doc); effects.set(doc.id, doc); return doc;
    });
    const item = { id: "i1", name: "Change Shape", system: { description: real.system.description, frequency: null }, toMessage: vi.fn(), update: vi.fn() };
    const deps = {
      table: [quasit], actorActionItems: () => [item], actionItemSlug: () => "change-shape", isAbilityRecharged: () => true,
      createTimedEffectFromRules, loadFormBase: vi.fn(), createLinkedEffect: vi.fn(), announce: vi.fn(async () => {}), record: vi.fn(),
    };
    const out = await executeNpcProseCandidate(combat, combatant, { itemId: "i1", entryKey: quasit.key, mode: "on", formSlug: "wolf" }, deps);
    expect(out).toMatchObject({ performed: true });
    const rules = created[0].rules.map((r) => `${r.key}:${r.selector ?? ""}:${r.value ?? ""}`);
    expect(rules).toContain("FlatModifier:fly-speed:-35");
    expect(rules).toContain("BaseSpeed:land:40");
    expect(currentForm(actor)).toMatchObject({ formSlug: "wolf" });
  });
});

// #1931 live check: Fold Form offered eight of its nine forms. Every form is its own self entry, and the self vocabulary
// is capped at NPC_SELF_VOCABULARY_CAP, so the ninth (snake) was cut. The forms of one ability are one choice, not nine.
describe("Fold Form offers every form past the self vocabulary cap (#1931)", () => {
  const fold = table.find((e) => e.key === "fold-form|kinzaruk");
  const filler = (n) => Array.from({ length: n }, (_, i) => ({ type: "npcSelf", family: "selfEffect", itemId: `f${i}`, slug: `filler-${i}`, name: `Filler ${i}`, cost: 1, traits: [], tier: 2, summary: "x" }));
  const nine = fold.steps[0].forms.map((f) => ({ type: "npcSelf", family: "prose", itemId: "i1", slug: `fold-form:on:${f.slug}`, name: "Fold Form", cost: 1, traits: [], tier: 2, entryKey: fold.key, mode: "on", formSlug: f.slug, summary: `Fold Form: take ${f.name}` }));

  it("the table has nine forms", () => {
    expect(fold.steps[0].forms.map((f) => f.slug)).toEqual(["ape", "bear", "bull", "canine", "cat", "deer", "frog", "shark", "snake"]);
    expect(NPC_SELF_VOCABULARY_CAP).toBeLessThan(9 + 1);
  });

  it("the self vocabulary serves all nine forms, with nothing else competing", () => {
    expect(buildNpcSelfVocabulary({ npcSelfEntries: nine }).map((v) => v.formSlug)).toEqual(fold.steps[0].forms.map((f) => f.slug));
  });

  it("still serves all nine, and still caps the other entries, with other abilities offered", () => {
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: [...nine, ...filler(10)] });
    expect(vocab.filter((v) => v.formSlug).map((v) => v.formSlug)).toHaveLength(9);
    expect(vocab.filter((v) => !v.formSlug)).toHaveLength(NPC_SELF_VOCABULARY_CAP - 1);
    const snake = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: "npcSelf", slug: "fold-form:on:snake" }] });
    expect(snake.map((c) => c.formSlug)).toEqual(["snake"]);
  });

  it("without forms the cap is unchanged", () => {
    expect(buildNpcSelfVocabulary({ npcSelfEntries: filler(12) })).toHaveLength(NPC_SELF_VOCABULARY_CAP);
  });
});
