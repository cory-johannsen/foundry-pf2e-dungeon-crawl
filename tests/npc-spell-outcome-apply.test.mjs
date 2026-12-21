import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { parseDegreeBlock } from "../scripts/npc-ability-parse.mjs";
import { applyOutcomeEffects, createTimedEffectFromRules } from "../scripts/save-outcome-effects.mjs";
import { applySpellEffects, loadSpellEquivalents } from "../scripts/npc-spell-outcome.mjs";

// #1105: applySpellEffects against the real 8.7.2 Charm and Sleep text.
const MODULE = "pf2e-dungeon-crawl";
const { spells } = JSON.parse(readFileSync(new URL("./fixtures/spells-charm-sleep-8.7.2.json", import.meta.url), "utf8"));
const equivalents = loadSpellEquivalents(JSON.parse(readFileSync(new URL("../data/npc-spell-equivalents.json", import.meta.url), "utf8")));
const deps = (over = {}) => ({
  applyOutcomeEffects,
  createTimedEffectFromRules,
  getDocument: async (_uuid, slug) => spells[slug] ?? null,
  equivalents,
  parse: (t) => parseDegreeBlock(t, { effects: true }),
  ...over,
});

let rollSpy;
function makeCtx({ level = 1, create } = {}) {
  const createEmbeddedDocuments = create ?? vi.fn(async function (_t, data) { const docs = data.map((d, i) => ({ id: `e${i}`, ...d })); this?.itemTypes?.effect?.push?.(...docs); return docs; }); // live shape: the created effect is on the actor
  const target = {
    name: "Pc",
    token: { uuid: "Token.pc", id: "tokPc" },
    actor: { uuid: "Actor.pc", itemTypes: { effect: [] }, createEmbeddedDocuments, saves: { will: { roll: vi.fn() } } },
  };
  const combatant = { name: "Draxie", actor: { uuid: "Actor.draxie", level }, token: { uuid: "Token.draxie", id: "tokDraxie" } };
  const whisper = vi.fn(async () => {});
  return { ctx: { combatant, item: { name: "Draxie Dust", uuid: "Item.dust", img: "i.webp" }, target, dc: 17, whisper }, target, createEmbeddedDocuments, whisper };
}
const made = (c) => c.createEmbeddedDocuments.mock.calls.flatMap((call) => call[1]);

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.game = { packs: new Map() };
  rollSpy = vi.fn();
  globalThis.Roll = rollSpy;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("applySpellEffects: Charm", () => {
  it("applies the failure outcome as a hostile-action-block marker against the source, agent-tagged, with the spell's DC and rank for counteract", async () => {
    const c = makeCtx();
    const r = await applySpellEffects({ ctx: c.ctx, spellSlug: "charm", spellUuid: "Compendium.pf2e.spells-srd.Item.Charm", abilityDC: 17, rank: 1 }, deps());
    expect(r).toMatchObject({ applied: true, via: "reviewed" });
    const [marker] = made(c);
    expect(marker.name).toMatch(/Charm/);
    expect(marker.system.duration).toMatchObject({ value: 1, unit: "hours" });
    expect(marker.system.description.value).toMatch(/Friendly/);
    expect(marker.flags[MODULE].agentSelfEffect).toBe(true);
    expect(marker.flags[MODULE].saveOutcome).toMatchObject({
      kind: "hostileActionBlock",
      spell: "charm",
      via: "reviewed",
      endsOn: "hostileActionBySource",
      sourceActorUuid: "Actor.draxie",
      sourceTokenId: "tokDraxie",
      sourceTokenUuid: "Token.draxie",
      counteractDC: 17,
      counteractRank: 1,
      counteractLevel: 1,
    });
    expect(r.items).toHaveLength(1);
    expect(r.items[0].id).toBeTruthy();
  });

  it("never rolls a save or any dice", async () => {
    const c = makeCtx();
    await applySpellEffects({ ctx: c.ctx, spellSlug: "charm", spellUuid: "u", abilityDC: 17, rank: 1 }, deps());
    expect(rollSpy).not.toHaveBeenCalled();
    expect(c.target.actor.saves.will.roll).not.toHaveBeenCalled();
  });

  it("a rank-4 counteract level maps to counteract rank 4 (curse.mjs halves the level, rounding up)", async () => {
    const c = makeCtx();
    await applySpellEffects({ ctx: c.ctx, spellSlug: "charm", spellUuid: "u", abilityDC: 17, rank: 4 }, deps());
    const flags = made(c)[0].flags[MODULE].saveOutcome;
    expect(flags.counteractRank).toBe(4);
    expect(Math.ceil(flags.counteractLevel / 2)).toBe(4);
    // The 4th-rank text is not modelled: told to the GM, base effect applied.
    expect(c.whisper).toHaveBeenCalledWith(expect.stringMatching(/Heightened \(4th\)/));
  });
});

describe("applySpellEffects: GrantItem uuids resolve in the real conditionitems pack (#1105)", () => {
  const realIds = new Set(Object.values(JSON.parse(readFileSync(new URL("./fixtures/pf2e-condition-ids.json", import.meta.url), "utf8"))));
  it.each(["sleep", "charm"])("every GrantItem uuid %s generates ends in a real document id", async (slug) => {
    const c = makeCtx();
    const r = await applySpellEffects({ ctx: c.ctx, spellSlug: slug, spellUuid: "u", abilityDC: 17, rank: 1 }, deps());
    expect(r.applied).toBe(true);
    const uuids = made(c).flatMap((e) => e.system?.rules ?? []).filter((rule) => rule.key === "GrantItem").map((rule) => rule.uuid);
    for (const uuid of uuids) {
      expect(uuid).toMatch(/^Compendium\.pf2e\.conditionitems\.Item\.[A-Za-z0-9]{16}$/);
      expect(realIds.has(uuid.split(".").pop())).toBe(true);
    }
  });
  it("a condition slug that is not a pf2e condition is skipped with a GM note, not granted as a dead uuid", async () => {
    const c = makeCtx();
    const r = await applySpellEffects({ ctx: c.ctx, spellSlug: "sleep", spellUuid: "u", abilityDC: 17, rank: 1 }, deps({
      parse: () => ({ durationSeconds: 60, conditions: [{ slug: "not-a-condition" }], effects: [] }),
    }));
    expect(made(c)).toEqual([]);
    expect(r.notes).toEqual([expect.stringMatching(/not-a-condition is not a pf2e condition/)]);
    expect(c.whisper).toHaveBeenCalledWith(expect.stringMatching(/not a pf2e condition/));
  });
});

describe("applySpellEffects: Sleep", () => {
  it("applies timed Unconscious (1 minute, per the real failure text) that wakes on damage", async () => {
    const c = makeCtx();
    const r = await applySpellEffects({ ctx: c.ctx, spellSlug: "sleep", spellUuid: "u", abilityDC: 17, rank: 1 }, deps());
    expect(r).toMatchObject({ applied: true, via: "reviewed" });
    const [effect] = made(c);
    expect(effect.name).toMatch(/Sleep/);
    expect(effect.system.duration).toMatchObject({ value: 1, unit: "minutes" });
    expect(effect.system.rules).toEqual([expect.objectContaining({ key: "GrantItem", uuid: "Compendium.pf2e.conditionitems.Item.fBnFDH2MTzgFijKf" })]);
    expect(effect.flags[MODULE].agentSelfEffect).toBe(true);
    expect(effect.flags[MODULE].saveOutcome).toEqual(
      expect.objectContaining({ kind: "spellEffect", spell: "sleep", via: "reviewed", wakesOnDamage: true, counteractDC: 17, counteractRank: 1 }),
    );
  });

  it("rank 4 shortens a failure to 1 round and whispers the unmodelled parts", async () => {
    const c = makeCtx();
    await applySpellEffects({ ctx: c.ctx, spellSlug: "sleep", spellUuid: "u", abilityDC: 17, rank: 4 }, deps());
    expect(made(c)[0].system.duration).toMatchObject({ value: 1, unit: "rounds" });
    expect(c.whisper).toHaveBeenCalledWith(expect.stringMatching(/Prone/i));
  });

  it("no rank given: derived from the source's level (ceil(level / 2), at least the spell's own rank)", async () => {
    const c = makeCtx({ level: 1 });
    await applySpellEffects({ ctx: c.ctx, spellSlug: "sleep", spellUuid: "u", abilityDC: 17 }, deps());
    expect(made(c)[0].flags[MODULE].saveOutcome.counteractRank).toBe(1);
    const d = makeCtx({ level: 7 });
    await applySpellEffects({ ctx: d.ctx, spellSlug: "sleep", spellUuid: "u", abilityDC: 17 }, deps());
    expect(made(d)[0].flags[MODULE].saveOutcome.counteractRank).toBe(4);
  });
});

describe("applySpellEffects: grammar path and failures", () => {
  it("applies a grammar-consumed condition block as timed condition effects (via spell)", async () => {
    const c = makeCtx();
    const parse = () => ({ none: false, conditions: [{ slug: "frightened", value: 2, durationSeconds: 60 }], penalties: [], immuneSeconds: null });
    const r = await applySpellEffects({ ctx: c.ctx, spellSlug: "charm", spellUuid: "u", abilityDC: 17, rank: 1 }, deps({ parse }));
    expect(r.via).toBe("spell");
    const [effect] = made(c);
    expect(effect.system.rules[0]).toMatchObject({ key: "GrantItem", uuid: "Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL", alterations: [{ mode: "override", property: "badge-value", value: 2 }] });
    expect(effect.system.duration).toMatchObject({ value: 1, unit: "minutes" });
  });

  it("an unresolvable spell applies nothing and says why", async () => {
    const c = makeCtx();
    const r = await applySpellEffects({ ctx: c.ctx, spellSlug: "charm", spellUuid: "u", abilityDC: 17, rank: 1 }, deps({ getDocument: async () => null }));
    expect(r).toMatchObject({ applied: false, via: "none", items: [] });
    expect(r.reason).toMatch(/not found/);
    expect(c.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("only the failure degree is applied", async () => {
    const c = makeCtx();
    const r = await applySpellEffects({ ctx: c.ctx, spellSlug: "charm", spellUuid: "u", abilityDC: 17, rank: 1, degree: "criticalFailure" }, deps());
    expect(r).toMatchObject({ applied: false, via: "none" });
    expect(c.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a failed effect creation returns applied:false with the reason instead of throwing", async () => {
    const c = makeCtx({ create: vi.fn(async () => { throw new Error("embedded create failed"); }) });
    const r = await applySpellEffects({ ctx: c.ctx, spellSlug: "sleep", spellUuid: "u", abilityDC: 17, rank: 1 }, deps());
    expect(r).toMatchObject({ applied: false, via: "reviewed" });
    expect(r.reason).toMatch(/embedded create failed/);
  });
});
