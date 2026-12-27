import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { parseFeatRequirements, REVIEWED_EFFECT_NAMES } from "../scripts/marked-target-requirements.mjs";
import { SHEET_REQUIREMENT_TYPES } from "../scripts/feat-action-shapes.mjs";
import { CHOICE_EFFECT_ALLOWLIST } from "../scripts/feat-effect-choices.mjs";
import { __test__npcSelfRequirementHolds as holds, computeSelfEffectVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { executeSelfEffectFeat } from "../scripts/combat-leaves-2.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

// #3315: "You're under the effects of Enter Spirit Trance" (Invoke Defense, Invoke Movement, pf2e 8.7.2) as a reviewed
// `hasEffect` requirement predicate. LIVE_SLUG is the slug the live Enter Spirit Trance effect carries, pinned from the
// read-only live probe on the ticket (the pack file has no system.slug, so the plan's guess was not trusted).
const LIVE_SLUG = "effect-enter-spirit-trance";
const LIVE_SOURCE = "Compendium.pf2e.feat-effects.Item.2O1MmFvLdGZodvVc";
const PACKS = requirePf2eDataDir().packsDir;
const pack = (...p) => JSON.parse(readFileSync(join(PACKS, ...p), "utf8"));
const defense = pack("feats", "archetype", "rivethun-invoker", "invoke-defense.json");
const movement = pack("feats", "archetype", "rivethun-invoker", "invoke-movement.json");
const wrap = (text) => `<p><strong>Requirements</strong> ${text}</p><hr /><p>x</p>`;
const HAS = [{ type: "hasEffect", effectSlug: LIVE_SLUG }];

describe("parseFeatRequirements: under the effects of (#3315)", () => {
  it("both real feat texts parse to the one predicate", () => {
    expect(parseFeatRequirements(defense.system.description.value)).toEqual(HAS);
    expect(parseFeatRequirements(movement.system.description.value)).toEqual(HAS);
  });
  it("accepts 'you are', a curly apostrophe and any letter case", () => {
    for (const text of ["You are under the effects of Enter Spirit Trance.", "You\u2019re under the effects of ENTER SPIRIT TRANCE.", "you're under the effects of enter spirit trance"]) {
      expect(parseFeatRequirements(wrap(text)), text).toEqual(HAS);
    }
  });
  it("an unlisted effect name and near misses make the requirement null", () => {
    for (const text of [
      "You're under the effects of Sample Trance.",
      "You're under the effect of Enter Spirit Trance.",
      "You're under the effects of Enter Spirit Trance or Sample Trance.",
      "You're affected by Enter Spirit Trance.",
      "You have Enter Spirit Trance.",
    ]) {
      expect(parseFeatRequirements(wrap(text)), text).toBeNull();
    }
  });
  it("the reviewed list holds Enter Spirit Trance (and #3317's Overflowing) and hasEffect is a sheet predicate", () => {
    expect(REVIEWED_EFFECT_NAMES).toMatchObject({ "enter spirit trance": { slug: LIVE_SLUG, sourceUuid: LIVE_SOURCE } });
    expect(SHEET_REQUIREMENT_TYPES.has("hasEffect")).toBe(true);
  });
  it("existing predicates parse unchanged", () => {
    expect(parseFeatRequirements(wrap("Your nimbus is active."))).toEqual([{ type: "nimbusActive" }]);
    expect(parseFeatRequirements(wrap("You have a hand free."))).toEqual([{ type: "handFree" }]);
  });
});

describe("hasEffect evaluation (#3315)", () => {
  // Live shape: an applied effect is an item of type "effect" in actor.itemTypes.effect; `slug` is the item getter, `system.slug` the data.
  const effect = (slug) => ({ id: `e-${slug}`, type: "effect", slug, system: { slug } });
  const actorWith = (...effects) => ({ type: "character", itemTypes: { effect: effects }, items: effects });
  const p = HAS[0];
  it("holds with the effect and not without", () => {
    expect(holds(p, actorWith(effect(LIVE_SLUG)), [])).toBe(true);
    expect(holds(p, actorWith(effect("effect-rage")), [])).toBe(false);
    expect(holds(p, actorWith(), [])).toBe(false);
  });
  it("an applied copy (live shape: slug, _stats.compendiumSource, flags.core.sourceId null) matches by slug, or by its compendium source alone", () => {
    const applied = { id: "a1", type: "effect", slug: LIVE_SLUG, system: { slug: LIVE_SLUG }, _stats: { compendiumSource: LIVE_SOURCE }, flags: { core: { sourceId: null } } };
    expect(holds(p, actorWith(applied), [])).toBe(true);
    expect(holds(p, actorWith({ ...applied, slug: "renamed", system: { slug: "renamed" } }), [])).toBe(true);
    expect(holds(p, actorWith({ ...applied, _stats: { compendiumSource: "Compendium.pf2e.feat-effects.Item.other" }, slug: "renamed", system: { slug: "renamed" } }), [])).toBe(false);
  });
  it("is closed-world: no actor, no itemTypes, or another effect with a similar slug is false", () => {
    expect(holds(p, null, [])).toBe(false);
    expect(holds(p, { type: "character" }, [])).toBe(false);
    expect(holds(p, actorWith(effect(`${LIVE_SLUG}-2`)), [])).toBe(false);
  });
});

describe("Invoke Defense and Invoke Movement are offered only under the effect (#3315)", () => {
  const FEATS = { "invoke-defense": defense, "invoke-movement": movement };
  const effectsOf = { "invoke-defense": pack("feat-effects", "effect-invoke-defense.json"), "invoke-movement": pack("feat-effects", "effect-invoke-movement.json") };
  const featItem = (slug) => ({
    id: `${slug}-id`,
    uuid: `Actor.a.Item.${slug}-id`,
    slug,
    name: FEATS[slug].name,
    type: "feat",
    system: { actionType: { value: "action" }, actions: { value: 1 }, selfEffect: { uuid: `Compendium.pf2e.feat-effects.Item.${slug}` }, frequency: null, traits: structuredClone(FEATS[slug].system.traits), description: { value: FEATS[slug].system.description.value }, rules: [] },
    flags: { pf2e: { rulesSelections: {} } },
  });
  const trance = { id: "tr", type: "effect", slug: LIVE_SLUG, system: { slug: LIVE_SLUG, traits: { value: [] }, context: null } };
  const actor = (slug, { under }) => ({
    type: "character",
    getRollOptions: () => (under ? [`self:effect:${LIVE_SLUG}`] : []),
    items: [],
    conditions: [],
    itemTypes: { action: [], feat: [featItem(slug)], effect: under ? [trance] : [] },
  });
  beforeEach(() => {
    installGlobals();
    globalThis.fromUuid = vi.fn(async (uuid) => {
      const slug = Object.keys(effectsOf).find((k) => uuid.endsWith(`.${k}`));
      const src = effectsOf[slug];
      return { slug: `effect-${slug}`, system: structuredClone(src.system), toObject: () => ({ _id: "src", name: src.name, type: "effect", system: { ...structuredClone(src.system), traits: { value: [] } } }) };
    });
  });
  const ALLOWED = { "invoke-defense": ["bludgeoning", "piercing", "slashing"], "invoke-movement": ["burrow", "climb", "fly", "swim"] };
  for (const slug of Object.keys(FEATS)) {
    it(`${slug}: one entry per allowed choice under the effect, none without`, async () => {
      const under = await computeSelfEffectVocabularyEntries(actor(slug, { under: true }), 3);
      expect(under.map((e) => e.choice?.value).sort()).toEqual([...ALLOWED[slug]].sort());
      expect(await computeSelfEffectVocabularyEntries(actor(slug, { under: false }), 3)).toEqual([]);
    });
    it(`${slug}: has a reviewed allow-list entry that checks the feat's own Requirements`, () => {
      expect(CHOICE_EFFECT_ALLOWLIST[slug]?.requiresFeatRequirements).toBe(true);
      expect(CHOICE_EFFECT_ALLOWLIST[slug].allowedChoices).toBeUndefined();
    });
  }

  it("execution re-checks the Requirements: a pick made under the effect fails closed (nothing created) once the effect is gone", async () => {
    for (const under of [true, false]) {
      const a = actor("invoke-defense", { under });
      a.createEmbeddedDocuments = vi.fn(async () => []);
      const combatant = { id: "c1", actor: a, token: { id: "t1", name: "T" } };
      const candidate = { itemId: "invoke-defense-id", slug: "invoke-defense", choice: { ruleIndex: 0, value: "slashing", label: "Slashing" } };
      const result = await executeSelfEffectFeat(combatant, candidate).catch(() => ({ performed: false, threw: true }));
      if (!under) {
        expect(result.performed).toBe(false);
        expect(a.createEmbeddedDocuments).not.toHaveBeenCalled();
      } else {
        expect(a.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
      }
    }
  });
});
