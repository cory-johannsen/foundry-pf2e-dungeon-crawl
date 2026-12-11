// tests/flay.test.mjs
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { findStrikeOverride, parseStrikePlusAbility, describeStrikePlus } from "../scripts/npc-strike-shapes.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { getAbilityMemory, setAbilityMemory } from "../scripts/ability-memory.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";

// #1672: Flay (Skitterstitch, Skinstitch): a 2-action blade Strike against an
// animal or humanoid; a hit sets the "flay" memory (Stitch Skin reads it), and a
// hit that dealt damage adds 1d6 persistent bleed. Real PF2e 8.7.2 compendium items.
const { entries: REAL } = JSON.parse(readFileSync(new URL("./fixtures/flay-real.json", import.meta.url), "utf8"));
const { entries: SELF } = JSON.parse(readFileSync(new URL("./fixtures/npc-self-ability-slice.json", import.meta.url), "utf8"));
const real = (actor) => REAL.find((e) => e.actor === actor).item;
const HASHES = { skitterstitch: "0ae99d71e975a9", skinstitch: "182805a8dcf78b", "skinsaw-seamer": "0cd40ab61f3529", "wrent-dicaspiron": "16e637753a291a" };

describe("real Flay items (PF2e 8.7.2)", () => {
  it.each(Object.entries(HASHES))("%s is pinned by its description hash", (actor, hash) => {
    expect(descriptionHash(real(actor).system.description.value)).toBe(hash);
  });
  it.each(["skitterstitch", "skinstitch"])("the %s text matches the reviewed override and parses as strikeWithBleedOnDamage", (actor) => {
    expect(findStrikeOverride(real(actor))?.name).toBe("Flay");
    const parsed = parseStrikePlusAbility(real(actor));
    expect(parsed).toMatchObject({
      shape: "strikeWithBleedOnDamage",
      cost: 2,
      params: { limb: actor === "skitterstitch" ? "blade legs" : "blade", targetTraitsAny: ["animal", "humanoid"], bleed: { formula: "1d6[bleed]", dc: 15 }, setMemory: "flay" },
    });
    expect(describeStrikePlus(parsed, ["Pc"])).toMatch(/Strike on Pc.*animal or humanoid.*1d6/);
  });
  it.each(["skitterstitch", "skinstitch"])("a changed %s text is not served", (actor) => {
    const changed = structuredClone(real(actor));
    changed.system.description.value = changed.system.description.value.replace("1d6 persistent", "2d6 persistent");
    expect(findStrikeOverride(changed)).toBeNull();
    expect(parseStrikePlusAbility(changed)).toBeNull();
    const wrongTarget = structuredClone(real(actor));
    wrongTarget.system.description.value = wrongTarget.system.description.value.replace("animal or humanoid", "any creature");
    expect(parseStrikePlusAbility(wrongTarget)).toBeNull();
  });
  it.each(["skinsaw-seamer", "wrent-dicaspiron"])("the other Flay (%s) does not match", (actor) => {
    expect(findStrikeOverride(real(actor))).toBeNull();
    expect(parseStrikePlusAbility(real(actor))?.shape).not.toBe("strikeWithBleedOnDamage");
  });
});

beforeEach(() => {
  installStrikeGlobals();
  // Stitch Skin's heal rolls a plain Roll of its flat formula.
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = Number(this.formula); return this; }
    async toMessage() {}
  };
  globalThis.fromUuid = vi.fn(async () => null);
});

const PICK = { type: "npcStrike", slug: "flay", targetId: "pc" };

function target(id, traits, { hp = 30, soak = false } = {}) {
  const t = opponent(id, 2, 1, { hp });
  t.actor.traits = new Set(traits);
  // A damaging hit lowers HP unless the target is immune/resistant (soak).
  t.actor.applyDamage = vi.fn(async ({ damage }) => {
    if (damage?.formula?.includes("persistent")) return;
    if (!soak) t.actor.system.attributes.hp.value -= damage.total ?? 0;
  });
  return t;
}

function board({ traits = ["humanoid"], outcomes = ["success"], soak = false, bladeSlug = "blade", actor = "skinstitch", hp = 30, npcHp = null, extraItems = [] } = {}) {
  const blade = strike(bladeSlug, { outcomes, damageTypes: ["slashing"], label: bladeSlug === "blade-legs" ? "Blade Legs" : null });
  const item = ability({ name: "Flay", description: real(actor).system.description.value, cost: 2 });
  const pc = target("pc", traits, { hp, soak });
  const { npc, combat } = setup({ item, strikes: [blade], opponents: [pc], picks: [PICK], npcItems: extraItems });
  if (npcHp) npc.actor.system.attributes.hp = npcHp;
  combat.unsetFlag = vi.fn(async (_m, key) => { await combat.setFlag(_m, key, undefined); });
  return { blade, pc, npc, combat, item };
}
const bleedCalls = (pc) => pc.actor.applyDamage.mock.calls.filter((c) => c[0].damage?.formula?.includes("persistent"));

describe("Flay targets", () => {
  it.each([["animal"], ["humanoid"], ["animal", "beast"]])("is offered against a target with traits %s", async (...traits) => {
    const { combat } = board({ traits });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcStrikeVocabulary).toEqual([expect.objectContaining({ slug: "flay", shape: "strikeWithBleedOnDamage", targetIds: ["pc"] })]);
  });
  it.each([["construct"], ["undead"], ["dragon"], []])("is not offered against a target with traits %s", async (...traits) => {
    const { combat } = board({ traits });
    expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary ?? []).toEqual([]);
  });
  it("resolves the limb for both real Strike names (Skinstitch Blade, Skitterstitch Blade Legs)", async () => {
    for (const [actor, slug] of [["skinstitch", "blade"], ["skitterstitch", "blade-legs"]]) {
      const { combat } = board({ actor, bladeSlug: slug });
      expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary).toHaveLength(1);
    }
  });
  it("is not offered without a blade Strike", async () => {
    const { combat } = board({ bladeSlug: "cudgel" });
    expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary ?? []).toEqual([]);
  });
  it("a stale pick against an illegal target is not performed", async () => {
    const { combat, blade } = board({ traits: ["construct"] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(blade.variants[0].roll).not.toHaveBeenCalled();
  });
});

describe("Flay execution", () => {
  it("a hit that deals damage adds 1d6 persistent bleed and sets the memory", async () => {
    const { combat, pc, blade } = board();
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(blade.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(getAbilityMemory(combat, "npc", "flay")).toBe("succeeded");
    const bleed = bleedCalls(pc);
    expect(bleed).toHaveLength(1);
    expect(bleed[0][0].damage.formula).toBe("1d6[persistent,bleed]");
    expect(pc.actor.system.attributes.hp.value).toBe(23);
  });
  it("a hit fully negated (immune or resistant) sets the memory but adds no bleed", async () => {
    const { combat, pc } = board({ soak: true });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(getAbilityMemory(combat, "npc", "flay")).toBe("succeeded");
    expect(bleedCalls(pc)).toHaveLength(0);
  });
  it("a miss sets nothing and adds no bleed", async () => {
    const { combat, pc } = board({ outcomes: ["failure"] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(getAbilityMemory(combat, "npc", "flay")).toBeNull();
    expect(bleedCalls(pc)).toHaveLength(0);
    expect(pc.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("a critical failure sets nothing", async () => {
    const { combat } = board({ outcomes: ["criticalFailure"] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(getAbilityMemory(combat, "npc", "flay")).toBeNull();
  });
  it("a critical hit sets one memory and one bleed", async () => {
    const { combat, pc } = board({ outcomes: ["criticalSuccess"] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(getAbilityMemory(combat, "npc", "flay")).toBe("succeeded");
    expect(bleedCalls(pc)).toHaveLength(1);
  });
  it("a hit that defeats the target adds no bleed", async () => {
    const { combat, pc } = board({ hp: 5 });
    pc.toggleDefeated = vi.fn(async () => { pc.isDefeated = true; });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(getAbilityMemory(combat, "npc", "flay")).toBe("succeeded");
    expect(bleedCalls(pc)).toHaveLength(0);
  });
  it("makes exactly one Strike at the current MAP and spends the 2 actions", async () => {
    const { combat, blade } = board();
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(blade.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(blade.variants[1].roll).not.toHaveBeenCalled();
    const flags = combat.getFlag("pf2e-dungeon-crawl", "agentTurnState");
    expect(flags.actionsRemaining).toBe(1);
  });
});

describe("Flay then Stitch Skin in one combat", () => {
  it("Stitch Skin is offered only after the Flay hit, heals 8, and is then gone", async () => {
    const stitch = structuredClone(SELF.find((e) => e.actor === "Skinstitch" && e.name === "Stitch Skin").item);
    const stitchItem = { ...stitch, id: "ab2", slug: null, uuid: "Actor.npc.Item.ab2", update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
    const { combat, npc } = board({ npcHp: { value: 10, max: 30 }, extraItems: [stitchItem] });
    npc.actor.itemTypes.action.push(stitchItem);
    npc.actor.applyDamage = vi.fn(async ({ damage }) => {
      const h = npc.actor.system.attributes.hp;
      h.value = Math.max(0, Math.min(h.max, h.value - damage));
    });
    expect((await getPendingAgentTurn(combat)).npcSelfVocabulary ?? []).toEqual([]);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    const offered = (await getPendingAgentTurn(combat)).npcSelfVocabulary;
    expect(offered).toEqual([expect.objectContaining({ family: "selfHeal", slug: "stitch-skin" })]);
    const result = await executeNpcSelfCandidate(combat, npc, { type: "npcSelf", family: "selfHeal", itemId: "ab2" });
    expect(result).toMatchObject({ performed: true, healed: 8 });
    expect(npc.actor.system.attributes.hp.value).toBe(18);
    expect(getAbilityMemory(combat, "npc", "flay")).toBeNull();
    expect((await getPendingAgentTurn(combat)).npcSelfVocabulary ?? []).toEqual([]);
  });
  it("a missed Flay never offers Stitch Skin", async () => {
    const stitch = structuredClone(SELF.find((e) => e.actor === "Skinstitch" && e.name === "Stitch Skin").item);
    const stitchItem = { ...stitch, id: "ab2", slug: null, uuid: "Actor.npc.Item.ab2", update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
    const { combat, npc } = board({ outcomes: ["failure"], npcHp: { value: 10, max: 30 }, extraItems: [stitchItem] });
    npc.actor.itemTypes.action.push(stitchItem);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect((await getPendingAgentTurn(combat)).npcSelfVocabulary ?? []).toEqual([]);
  });
  it("two successful Flays still leave one memory", async () => {
    const { combat } = board();
    await setAbilityMemory(combat, "npc", "flay", "succeeded");
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(combat.getFlag("pf2e-dungeon-crawl", "abilityMemory")).toEqual({ npc: { flay: "succeeded" } });
  });
});
