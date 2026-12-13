import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { parseDegreeBlock } from "../scripts/npc-ability-parse.mjs";
import { applyOutcomeEffects, createTimedEffectFromRules } from "../scripts/save-outcome-effects.mjs";
import { applySpellEffects, loadSpellEquivalents, calmCandidates, charmCandidates } from "../scripts/npc-spell-outcome.mjs";

// #1903 Task 3: while a creature carries a Calm marker it "can't use hostile
// actions": every hostile candidate goes (not only those against the caster, as
// Charm's does), moving, seeking, helping allies, self-only abilities and
// ending the turn stay. The marker is built by the REAL applySpellEffects path.
const MODULE = "pf2e-dungeon-crawl";
const fixture = JSON.parse(readFileSync(new URL("./fixtures/spell-calm-8.7.2.json", import.meta.url), "utf8"));
const equivalents = loadSpellEquivalents(JSON.parse(readFileSync(new URL("../data/npc-spell-equivalents.json", import.meta.url), "utf8")));
const CALM_EFFECT_UUID = "Compendium.pf2e.spell-effects.Item.Qr5rgoZvI4KmFY0N";

function goblin() {
  const store = [];
  return {
    name: "Goblin",
    uuid: "Actor.gob",
    id: "gob",
    get itemTypes() {
      return { effect: store.filter((i) => i.type === "effect") };
    },
    createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((d, i) => { const doc = { id: `e${store.length + i}`, ...structuredClone(d) }; store.push(doc); return doc; })),
  };
}
async function calm(actor, degree) {
  const ctx = {
    combatant: { name: "Whisper Dragon", actor: { uuid: "Actor.dragon", level: 7 }, token: { uuid: "Token.dragon", id: "tokDragon" } },
    item: { name: "Diplomatic Solution", uuid: "Item.ds" },
    target: { name: actor.name, actor, token: { uuid: "Token.gob", id: "tokGob" } },
    dc: 23,
  };
  const r = await applySpellEffects({ ctx, spellSlug: "calm", spellUuid: "u", abilityDC: 23, rank: 4, degree }, {
    applyOutcomeEffects, createTimedEffectFromRules, getDocument: async () => fixture.spells.calm, equivalents, parse: (t) => parseDegreeBlock(t, { effects: true }),
  });
  expect(r.applied).toBe(true);
}

const hostile = [
  { id: "a", type: "strike", targetId: "cbPc" },
  { id: "b", type: "multiStrike", targetId: "cbPc" },
  { id: "c", type: "npcStrike", targetId: "cbOther" },
  { id: "d", type: "castArea", affectedIds: ["cbOther"] },
  { id: "e", type: "npcAbility", targetId: "cbPc" },
  { id: "f", type: "maneuver", targetId: "cbPc", slug: "trip" },
  { id: "g", type: "feat", targetId: "cbPc" },
  { id: "h", type: "breathWeapon", affectedIds: ["cbPc"] },
  { id: "i", type: "cast", targetId: "cbPc" },
  { id: "j", type: "castDebuff", targetId: "cbPc" },
];
const harmless = [
  { id: "s", type: "stride", posture: "approach", targetId: "cbPc" },
  { id: "k", type: "seek" },
  { id: "l", type: "castHeal", targetId: "cbAlly" },
  { id: "m", type: "castBuff", targetId: "cbAlly" },
  { id: "n", type: "npcSelf", itemId: "x" },
  { id: "z", type: "endTurn" },
];
const list = [...hostile, ...harmless];
const combat = { combatants: [] };

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === CALM_EFFECT_UUID ? { ...structuredClone(fixture.effect), toObject: () => structuredClone(fixture.effect) } : null));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("calmCandidates", () => {
  it("a creature with the Calm marker keeps no hostile candidate against anyone, and keeps moving, seeking, helping and ending its turn", async () => {
    const g = goblin();
    await calm(g, "failure");
    const out = calmCandidates(list, g, combat);
    expect(out.map((c) => c.id)).toEqual(["s", "k", "l", "m", "n", "z"]);
  });
  it("a critical failure's marker blocks the same way", async () => {
    const g = goblin();
    await calm(g, "criticalFailure");
    expect(calmCandidates(list, g, combat).map((c) => c.id)).toEqual(["s", "k", "l", "m", "n", "z"]);
  });
  it("only the -1 attack effect (a success) blocks nothing", async () => {
    const g = goblin();
    await calm(g, "success");
    expect(calmCandidates(list, g, combat)).toBe(list);
  });
  it("a creature without Calm is unchanged (the same array)", () => {
    expect(calmCandidates(list, goblin(), combat)).toBe(list);
    expect(calmCandidates(list, null, combat)).toBe(list);
    expect(calmCandidates(list, { itemTypes: {} }, combat)).toBe(list);
  });
  it("a Charm marker is Charm's business: Calm's filter leaves it alone", () => {
    const g = goblin();
    g.createEmbeddedDocuments("Item", [{ name: "Charm", type: "effect", flags: { [MODULE]: { saveOutcome: { kind: "hostileActionBlock", spell: "charm", sourceTokenId: "tokDragon" } } } }]);
    expect(calmCandidates(list, g, combat)).toBe(list);
    expect(charmCandidates(list, g, combat)).toBe(list); // no charmer in this combat: unchanged, as before
  });
  it("never throws: a broken actor gives the list back", () => {
    const broken = { get itemTypes() { throw new Error("boom"); } };
    expect(calmCandidates(list, broken, combat)).toBe(list);
  });
});
