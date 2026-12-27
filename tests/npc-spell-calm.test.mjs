import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { parseDegreeBlock } from "../scripts/npc-ability-parse.mjs";
import { applyOutcomeEffects, createTimedEffectFromRules } from "../scripts/save-outcome-effects.mjs";
import { applySpellEffects, loadSpellEquivalents, validateSpellEquivalentEntry, spellReviewHash, spellDegreesHash } from "../scripts/npc-spell-outcome.mjs";

// #1903 Task 1: Calm as a three-degree reviewed equivalent, against the real
// 8.7.2 Calm text and the real "Spell Effect: Calm" item.
const MODULE = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`./fixtures/${rel}`, import.meta.url), "utf8"));
const fixture = load("spell-calm-8.7.2.json");
const raw = JSON.parse(readFileSync(new URL("../data/npc-spell-equivalents.json", import.meta.url), "utf8"));
const equivalents = loadSpellEquivalents(raw);
const CALM_EFFECT_UUID = "Compendium.pf2e.spell-effects.Item.Qr5rgoZvI4KmFY0N";

const deps = (over = {}) => ({
  applyOutcomeEffects,
  createTimedEffectFromRules,
  getDocument: async (_uuid, slug) => fixture.spells[slug] ?? null,
  equivalents,
  parse: (t) => parseDegreeBlock(t, { effects: true }),
  ...over,
});

function makeCtx({ level = 7 } = {}) {
  const createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((d, i) => ({ id: `e${i}`, ...d })));
  const target = {
    name: "Pc",
    token: { uuid: "Token.pc", id: "tokPc" },
    actor: { uuid: "Actor.pc", itemTypes: { effect: [] }, createEmbeddedDocuments },
  };
  const combatant = { name: "Whisper Dragon", actor: { uuid: "Actor.dragon", level }, token: { uuid: "Token.dragon", id: "tokDragon" } };
  const whisper = vi.fn(async () => {});
  return { ctx: { combatant, item: { name: "Diplomatic Solution", uuid: "Item.ds", img: "i.webp" }, target, dc: 23, whisper }, createEmbeddedDocuments, whisper };
}
const made = (c) => c.createEmbeddedDocuments.mock.calls.flatMap((call) => call[1]);
const entry = () => structuredClone(raw.entries.find((e) => e.slug === "calm"));
const apply = (c, degree, extra = {}) =>
  applySpellEffects({ ctx: c.ctx, spellSlug: "calm", spellUuid: "Compendium.pf2e.spells-srd.Item.Calm", abilityDC: 23, rank: 4, degree, ...extra }, deps());

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.game = { packs: new Map() };
  // The live document shape: a Document with toObject() and a source rules array.
  const calmEffect = fixture.effect;
  globalThis.fromUuid = vi.fn(async (uuid) =>
    uuid === CALM_EFFECT_UUID
      ? { ...structuredClone(calmEffect), toObject: () => structuredClone(calmEffect) }
      : null,
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("validateSpellEquivalentEntry: multi-degree blocks (#1903)", () => {
  const base = () => ({
    slug: "x-spell", name: "X", /* #2268: a row now carries its id-based spellUuid */ spellUuid: "Compendium.pf2e.spells-srd.Item.AAAAAAAAAAAAAAAA", book: "b", textHash: "0123456789abcd", degreesHash: "0123456789abcd", reviewedText: "t", heightened: [],
    failure: { durationSeconds: 60, conditions: [], effects: [] },
  });
  it("accepts success and criticalFailure blocks and a linkedEffect with a real uuid", () => {
    const e = base();
    e.success = { durationSeconds: 60, conditions: [], effects: [{ kind: "linkedEffect", uuid: CALM_EFFECT_UUID, durationSeconds: 60 }] };
    e.criticalFailure = { durationSeconds: 60, conditions: [], effects: [{ kind: "hostileActionBlock", durationSeconds: 60 }] };
    expect(validateSpellEquivalentEntry(e)).toEqual([]);
  });
  it("a success or criticalFailure block without a degreesHash is a problem", () => {
    const e = base();
    delete e.degreesHash;
    e.success = { durationSeconds: 60, conditions: [], effects: [] };
    expect(validateSpellEquivalentEntry(e).join(" ")).toMatch(/degreesHash/);
  });
  it("a linkedEffect without a uuid is a uuid problem", () => {
    const e = base();
    e.success = { durationSeconds: 60, conditions: [], effects: [{ kind: "linkedEffect", durationSeconds: 60 }] };
    expect(validateSpellEquivalentEntry(e).join(" ")).toMatch(/uuid/);
  });
  it("a linkedEffect with a malformed uuid is a uuid problem", () => {
    const e = base();
    e.success = { durationSeconds: 60, conditions: [], effects: [{ kind: "linkedEffect", uuid: "Spell Effect: Calm", durationSeconds: 60 }] };
    expect(validateSpellEquivalentEntry(e).join(" ")).toMatch(/uuid/);
  });
  it("a success block with a non-positive duration is a problem", () => {
    const e = base();
    e.success = { durationSeconds: 0, conditions: [], effects: [] };
    expect(validateSpellEquivalentEntry(e).join(" ")).toMatch(/success\.durationSeconds/);
  });
  it("a criticalFailure block with a bad effect kind is a problem", () => {
    const e = base();
    e.criticalFailure = { durationSeconds: 60, conditions: [], effects: [{ kind: "polymorph" }] };
    expect(validateSpellEquivalentEntry(e).join(" ")).toMatch(/criticalFailure\.effects/);
  });
});

describe("the calm row (#1903)", () => {
  it("is in the table, hash-pinned to the real text, with the real Calm values", () => {
    const e = entry();
    expect(e).toBeTruthy();
    expect(validateSpellEquivalentEntry(e)).toEqual([]);
    expect(e.baseRank).toBe(2);
    expect(e.textHash).toBe(spellReviewHash(fixture.spells.calm));
    expect(e.degreesHash).toBe(spellDegreesHash(fixture.spells.calm));
    expect(e.heightened).toEqual([]);
    expect(e.success.effects).toEqual([{ kind: "linkedEffect", uuid: CALM_EFFECT_UUID, durationSeconds: 60 }]);
    expect(e.failure.effects[0]).toMatchObject({ kind: "hostileActionBlock", endsOn: "hostileActionBySource", durationSeconds: 60 });
    expect(e.criticalFailure.effects[0]).toMatchObject({ kind: "hostileActionBlock", endsOn: "hostileActionBySource", durationSeconds: 60 });
    expect(e.criticalFailure.effects[0].note).not.toBe(e.failure.effects[0].note);
  });
  it("the linked uuid is the real Spell Effect: Calm (a -1 status penalty to attack rolls)", () => {
    expect(fixture.effect._id).toBe("Qr5rgoZvI4KmFY0N");
    expect(fixture.effect.system.rules).toEqual([{ key: "FlatModifier", selector: "attack", type: "status", value: -1 }]);
  });
});

describe("applySpellEffects: Calm by degree (#1903)", () => {
  it("success creates the real -1 status attack effect for 60 seconds, linked to the source", async () => {
    const c = makeCtx();
    const r = await apply(c, "success");
    expect(r).toMatchObject({ applied: true, via: "reviewed" });
    const [effect] = made(c);
    expect(effect.name).toBe("Spell Effect: Calm");
    expect(effect.system.rules).toEqual([{ key: "FlatModifier", selector: "attack", type: "status", value: -1 }]);
    expect(effect.system.duration).toMatchObject({ value: 1, unit: "minutes" });
    expect(effect.flags[MODULE].agentSelfEffect).toBe(true);
    expect(effect.flags[MODULE].saveOutcome).toMatchObject({
      kind: "linkedEffect", spell: "calm", via: "reviewed", rank: 4, sourceActorUuid: "Actor.dragon", sourceTokenId: "tokDragon",
    });
    expect(made(c)).toHaveLength(1);
  });
  it("failure creates the Calm marker (no hostile actions), 60 seconds, scope all, spell calm", async () => {
    const c = makeCtx();
    const r = await apply(c, "failure");
    expect(r).toMatchObject({ applied: true, via: "reviewed" });
    const [marker] = made(c);
    expect(marker.system.duration).toMatchObject({ value: 1, unit: "minutes" });
    expect(marker.flags[MODULE].saveOutcome).toMatchObject({
      kind: "hostileActionBlock", spell: "calm", endsOn: "hostileActionBySource", scope: "all",
      sourceActorUuid: "Actor.dragon", sourceTokenId: "tokDragon", sourceTokenUuid: "Token.dragon",
      counteractDC: 23, counteractRank: 4, counteractLevel: 7,
    });
    expect(marker.system.description.value).toMatch(/hostile actions/i);
    expect(made(c)).toHaveLength(1);
  });
  it("criticalFailure creates the same marker with its own note (hostility from others does not end it)", async () => {
    const c = makeCtx();
    const f = makeCtx();
    await apply(f, "failure");
    const r = await apply(c, "criticalFailure");
    expect(r.applied).toBe(true);
    const [marker] = made(c);
    expect(marker.flags[MODULE].saveOutcome).toMatchObject({ kind: "hostileActionBlock", spell: "calm", scope: "all" });
    expect(marker.system.description.value).not.toBe(made(f)[0].system.description.value);
    expect(marker.system.description.value).toMatch(/doesn't end|does not end/i);
  });
  it("criticalSuccess creates nothing and says so", async () => {
    const c = makeCtx();
    const getDocument = vi.fn(async () => fixture.spells.calm);
    const r = await applySpellEffects({ ctx: c.ctx, spellSlug: "calm", spellUuid: "u", abilityDC: 23, rank: 4, degree: "criticalSuccess" }, deps({ getDocument }));
    expect(getDocument).not.toHaveBeenCalled();
    expect(r).toMatchObject({ applied: false, via: "none", items: [] });
    expect(r.reason).toMatch(/criticalSuccess/);
    expect(c.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a linked effect whose compendium document is gone is reported, not thrown", async () => {
    globalThis.fromUuid = vi.fn(async () => null);
    const c = makeCtx();
    const r = await apply(c, "success");
    expect(r.applied).toBe(false);
    expect(r.reason).toMatch(/FAILED/);
  });
  it("a changed Calm text disables the entry for every degree (stale equivalent)", async () => {
    for (const degree of ["success", "failure", "criticalFailure"]) {
      const c = makeCtx();
      const changed = structuredClone(fixture.spells.calm);
      changed.system.description.value = changed.system.description.value.replace("Calming urges impose a -1", "Calming urges impose a -2");
      const r = await applySpellEffects({ ctx: c.ctx, spellSlug: "calm", spellUuid: "u", abilityDC: 23, rank: 4, degree }, deps({ getDocument: async () => changed }));
      expect(r, degree).toMatchObject({ applied: false, via: "none" });
      expect(c.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
});
