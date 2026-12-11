import { describe, it, expect, beforeEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, handleSurgicalWoundActorUpdate } from "../scripts/dungeon-combat.mjs";
import { isRendCard } from "../scripts/surgical-wound.mjs";
import { findStrikeOverride } from "../scripts/npc-strike-shapes.mjs";
import { turnState } from "./helpers/feat-execution-fixture.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";

// #1763: Surgical Rend (Interlocutor), real compendium text. Rend, plus a wound on a living target.

const SURGICAL =
  "<p>This functions as the @UUID[Compendium.pf2e.bestiary-ability-glossary-srd.Item.Rend] ability, dealing claw Strike damage. In addition, if the target is a living creature with organs and muscle, the interlocutor opens a precise wound. Until the creature is restored to its maximum Hit Points, thus closing the wound, Strikes against the creature deal an additional 1d6 precision damage.</p>";
// #2049: the Stolen Fate Voricose's own Surgical Rend (real compendium text, effect link included).
const VORICOSE =
  "<p>This functions as the @UUID[Compendium.pf2e.bestiary-ability-glossary-srd.Item.3JOi2cMcGhT3eze1]{Rend} ability, dealing claw damage. In addition, if the target is a living creature with organs and muscle, the interlocutor opens a precise wound. Until the creature is restored to its maximum Hit Points, thus closing the wound, Strikes against the creature deal 1d6 extra precision damage.</p>\n<p>@UUID[Compendium.pf2e.bestiary-effects.Item.9iL6CeZlmtIuAZOJ]{Effect: Surgical Rend}</p>";
const MID = "pf2e-dungeon-crawl";

beforeEach(() => {
  installStrikeGlobals();
  globalThis.game.packs = {
    get: (id) =>
      id === "pf2e.bestiary-effects"
        ? {
            getIndex: async () => [{ _id: "sr", name: "Effect: Surgical Rend" }],
            getDocument: async () => ({ toObject: () => ({ _id: "sr", name: "Effect: Surgical Rend", system: { rules: [] } }) }),
          }
        : null,
  };
});

async function rendAgainst(traits, { outcomes = ["success", "success"], description = SURGICAL } = {}) {
  const claw = strike("claw", { outcomes });
  const item = ability({ name: "Surgical Rend", description });
  const pc = opponent("pc", 2, 1);
  pc.actor.system.traits = { ...pc.actor.system.traits, value: traits };
  const { npc, combat } = setup({ item, strikes: [claw], opponents: [pc], picks: [{ type: "npcStrike", slug: "surgical-rend", targetId: "pc" }] });
  await applyAgentDecision(combat, "npc", "strike:claw:pc", "r");
  await applyAgentDecision(combat, "npc", "strike:claw:pc", "r");
  return { claw, pc, npc, combat };
}

describe("Surgical Rend execution", () => {
  it("is Rend: offered after two claw hits, deals the claw damage again, not an attack", async () => {
    const { claw, pc, combat } = await rendAgainst(["humanoid"]);
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcStrikeVocabulary).toEqual([expect.objectContaining({ shape: "rend", targetIds: ["pc"] })]);
    claw.damage.mockClear();
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(claw.damage).toHaveBeenCalledWith({ target: { document: pc.token }, createMessage: true, options: ["pf2edc:rend"] });
    expect(turnState(combat)).toMatchObject({ mapIncrement: 2 });
  });

  it("releases its live Rend mark after rolling, even when the roll throws (#2049)", async () => {
    const { claw, npc, pc, combat } = await rendAgainst(["humanoid"]);
    await getPendingAgentTurn(combat);
    const card = { flags: { pf2e: { origin: { actor: `Actor.${npc.actor.id}` }, context: { options: [], target: { token: `Scene.s.Token.${pc.token.id}` } } } } };
    claw.damage.mockImplementationOnce(async () => {
      expect(isRendCard(card)).toBe(true);
      throw new Error("boom");
    });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(isRendCard(card)).toBe(false);
  });

  it("tells the model about the wound", async () => {
    const { combat } = await rendAgainst(["humanoid"]);
    const [entry] = (await getPendingAgentTurn(combat)).npcStrikeVocabulary;
    expect(entry.summary).toBe(
      "claw damage again to pc (hit by two claw Strikes in a row); not an attack; if it is a living creature with organs and muscle, wounds it: Strikes against it deal +1d6 precision until it is restored to maximum Hit Points",
    );
  });

  it("wounds a living creature: the system effect with the wound flag, not tagged as a combat-end self effect", async () => {
    const { pc, npc, combat } = await rendAgainst(["humanoid"]);
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    const [effect] = pc.actor.createEmbeddedDocuments.mock.calls.at(-1)[1];
    expect(effect.name).toBe("Effect: Surgical Rend");
    expect(effect.flags[MID].surgicalWound).toEqual({ sourceId: npc.actor.id });
    expect(effect.flags[MID].agentSelfEffect).toBeUndefined();
  });

  for (const trait of ["undead", "construct", "ooze", "plant", "fungus", "elemental", "incorporeal"]) {
    it(`does not wound a ${trait}`, async () => {
      const { pc, combat } = await rendAgainst(["humanoid", trait]);
      await getPendingAgentTurn(combat);
      await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
      expect(pc.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    });
  }

  it("is not offered after a miss, so no wound lands on a miss", async () => {
    const { pc, combat } = await rendAgainst(["humanoid"], { outcomes: ["success", "failure"] });
    expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary).toEqual([]);
    expect(pc.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("does not stack a second wound", async () => {
    const { pc, combat } = await rendAgainst(["humanoid"]);
    pc.actor.items = [{ id: "w", flags: { [MID]: { surgicalWound: { sourceId: "other" } } } }];
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(pc.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("the Voricose's Surgical Rend (#2049)", () => {
  it("matches its own entry, limb claw, with the same wound", () => {
    const o = findStrikeOverride(ability({ name: "Surgical Rend", description: VORICOSE }));
    expect(o?.descriptor.shape).toBe("rend");
    expect(o.descriptor.params.limb).toBe("claw");
    expect(o.descriptor.params.wound.effectName).toBe("Effect: Surgical Rend");
    expect(o.descriptor.params.wound.excludedTraits).toEqual(["undead", "construct", "ooze", "plant", "fungus", "elemental", "incorporeal"]);
  });

  it("the two Surgical Rend items do not match each other's entry", () => {
    const v = findStrikeOverride(ability({ name: "Surgical Rend", description: VORICOSE }));
    const i = findStrikeOverride(ability({ name: "Surgical Rend", description: SURGICAL }));
    expect(v).not.toBe(i);
    expect(v.text).toContain("1d6 extra precision damage");
    expect(i.text).toContain("an additional 1d6 precision damage");
    expect(v.text).not.toContain("additional 1d6");
    expect(i.text).not.toContain("extra precision");
  });

  it("a Voricose Surgical Rend wounds a living target", async () => {
    const { pc, npc, combat } = await rendAgainst(["humanoid"], { description: VORICOSE });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    const [effect] = pc.actor.createEmbeddedDocuments.mock.calls.at(-1)[1];
    expect(effect.flags[MID].surgicalWound).toEqual({ sourceId: npc.actor.id });
  });

  it("a Voricose Surgical Rend does not wound an undead target", async () => {
    const { pc, combat } = await rendAgainst(["humanoid", "undead"], { description: VORICOSE });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(pc.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("the wound closes (#1763)", () => {
  const wound = { id: "w", flags: { [MID]: { surgicalWound: { sourceId: "npc" } } } };
  const woundedActor = (hp) => ({ system: { attributes: { hp } }, items: [wound], deleteEmbeddedDocuments: async function (...a) { this.deleted = a; return []; } });
  const asGm = () => (globalThis.game.users = { activeGM: { isSelf: true } });

  it("deletes it when HP is restored to maximum", async () => {
    asGm();
    const a = woundedActor({ value: 20, max: 20 });
    await handleSurgicalWoundActorUpdate(a, { system: { attributes: { hp: { value: 20 } } } });
    expect(a.deleted).toEqual(["Item", ["w"]]);
  });

  it("keeps it just under maximum, and on updates that are not about HP", async () => {
    asGm();
    const a = woundedActor({ value: 19, max: 20 });
    await handleSurgicalWoundActorUpdate(a, { system: { attributes: { hp: { value: 19 } } } });
    await handleSurgicalWoundActorUpdate(a, { name: "x" });
    expect(a.deleted).toBeUndefined();
  });

  it("keeps it for a source that is defeated: nothing watches the source", async () => {
    asGm();
    const a = woundedActor({ value: 3, max: 20 });
    await handleSurgicalWoundActorUpdate(a, { system: { attributes: { hp: { value: 3 } } } });
    expect(a.deleted).toBeUndefined();
  });
});
