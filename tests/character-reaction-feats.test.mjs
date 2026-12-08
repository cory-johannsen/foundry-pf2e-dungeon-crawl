import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  CHARACTER_REACTION_GROUPS,
  buildCharacterDerivedReactionDefs,
  characterReactionGroup,
  classifyCharacterReaction,
  enabledCharacterReactionGroups,
  saveBonusPolicy,
} from "../scripts/character-reaction-feats.mjs";
import { findCharacterReactionOverride } from "../scripts/character-reaction-overrides.mjs";

const samples = JSON.parse(readFileSync(new URL("./fixtures/character-reaction-samples.json", import.meta.url), "utf8"));
const { furiousVengeance, leshySuperstition, stormRetribution } = samples;

const withSystem = (item, patch) => ({ ...item, system: { ...item.system, ...patch } });
const withDescription = (item, html) => withSystem(item, { description: { value: html } });

describe("characterReactionGroup", () => {
  it("maps the four groups", () => {
    expect(characterReactionGroup(furiousVengeance)).toBe("class");
    expect(characterReactionGroup(leshySuperstition)).toBe("ancestry");
    expect(characterReactionGroup(withSystem(leshySuperstition, { category: "general" }))).toBe("general-skill");
    expect(characterReactionGroup(withSystem(leshySuperstition, { category: "skill" }))).toBe("general-skill");
  });
  it("returns null for an unlisted class and an unlisted archetype feat", () => {
    expect(characterReactionGroup(stormRetribution)).toBeNull(); // druid
    const archetype = { name: "Some Reaction", system: { category: "class", traits: { value: ["archetype"] } } };
    expect(characterReactionGroup(archetype)).toBeNull();
    expect(characterReactionGroup(archetype, { archetypeAllowlist: new Set(["some-reaction"]) })).toBe("archetype");
  });
});

describe("classifyCharacterReaction", () => {
  it("offers a class counter-Strike", () => {
    const c = classifyCharacterReaction(furiousVengeance);
    expect(c).toMatchObject({ group: "class", reason: null, executable: true, requiresRaging: true });
    expect(c.trigger.kind).toBe("reactorHit");
    expect(c.effect.shape).toBe("counterStrike");
  });
  it("offers Leshy Superstition as a saveBonus", () => {
    const c = classifyCharacterReaction(leshySuperstition);
    expect(c).toMatchObject({ group: "ancestry", reason: null, executable: true });
    expect(c.effect).toEqual({ shape: "saveBonus", params: { bonus: 1, type: "circumstance" } });
  });
  it("reports a disabled group", () => {
    const enabledGroups = new Set(CHARACTER_REACTION_GROUPS.filter((g) => g !== "class"));
    expect(classifyCharacterReaction(furiousVengeance, { enabledGroups }).reason).toBe("disabled-group");
  });
  it("reports no group", () => {
    expect(classifyCharacterReaction(stormRetribution).reason).toBe("group");
  });
  it("reports a Focus Point cost", () => {
    const item = withSystem(stormRetribution, { category: "ancestry" });
    expect(classifyCharacterReaction(item).reason).toBe("focus-cost");
  });
  it("reports an unparsed trigger and an unparsed effect", () => {
    const noTrigger = withDescription(leshySuperstition, "<p>Does something unusual.</p>");
    expect(classifyCharacterReaction(noTrigger).reason).toBe("trigger");
    const noEffect = withDescription(
      { ...leshySuperstition, name: "Unlisted" },
      "<p><strong>Trigger</strong> A creature approaches within 10 feet of the poltergeist.</p><hr /><p><strong>Effect</strong> It sings a song.</p>",
    );
    expect(classifyCharacterReaction(noEffect).reason).toBe("effect");
  });
  it("never offers a requirement outside the closed set", () => {
    const html = leshySuperstition.system.description.value.replace(
      "<hr />",
      "<p><strong>Requirements</strong> You have a shield raised.</p><hr />",
    );
    expect(html).not.toBe(leshySuperstition.system.description.value);
    const c = classifyCharacterReaction(withDescription(leshySuperstition, html));
    expect(c.reason).toBe("requirements");
    expect(c.executable).toBe(false);
  });
  it("reports recognized-but-not-executable (override flagged executable:false or unwired trigger)", () => {
    const callOnBlood = {
      name: "Call on Ancient Blood",
      type: "feat",
      system: {
        category: "ancestry",
        traits: { value: ["dwarf"] },
        actionType: { value: "reaction" },
        description: {
          value:
            "<p><strong>Trigger</strong> You attempt a saving throw against a magical effect, but you haven't rolled yet</p><hr /><p>You gain a +1 circumstance bonus to saving throws on the triggering save and other saves against magical effects until the end of this turn.</p>",
        },
      },
    };
    expect(classifyCharacterReaction(callOnBlood)).toMatchObject({ reason: "not-executable", executable: false });
    expect(classifyCharacterReaction(callOnBlood).effect.shape).toBe("saveBonus");
  });
  it("never treats an NPC saveCondition shape as executable for a character (#1646)", () => {
    const glance = JSON.parse(readFileSync(new URL("./fixtures/npc-petrifying-glance-items.json", import.meta.url), "utf8"))[0];
    const asFeat = withSystem({ ...leshySuperstition, name: glance.name }, { description: glance.system.description, actionType: glance.system.actionType });
    const c = classifyCharacterReaction(asFeat);
    expect(c.effect?.shape).toBe("saveCondition");
    expect(c.executable).toBe(false);
  });
  it("rejects a finisher", () => {
    const item = withSystem(furiousVengeance, { traits: { value: ["barbarian", "finisher"] } });
    expect(classifyCharacterReaction(item).reason).toBe("requirements");
  });
});

describe("overrides", () => {
  it("apply only when the verified substring is literally present", () => {
    expect(findCharacterReactionOverride(leshySuperstition)).not.toBeNull();
    const variant = withDescription(leshySuperstition, leshySuperstition.system.description.value.replace("+1 circumstance", "+2 circumstance"));
    expect(findCharacterReactionOverride(variant)).toBeNull();
    expect(classifyCharacterReaction(variant).reason).toBe("trigger");
  });
});

describe("buildCharacterDerivedReactionDefs", () => {
  const actor = (type, items, extra = {}) => ({ id: "a1", type, items, itemTypes: { effect: [{ slug: "effect-rage" }] }, ...extra });
  const item = (base, id) => ({ ...base, id });

  it("builds defs only for character actors and offered items", () => {
    const items = [item(furiousVengeance, "f1"), item(leshySuperstition, "l1"), item(stormRetribution, "s1")];
    const defs = buildCharacterDerivedReactionDefs(actor("character", items));
    expect(defs.map((d) => d.itemId).sort()).toEqual(["f1", "l1"]);
    expect(defs.every((d) => d.derived && d.characterDerived)).toBe(true);
    const strike = defs.find((d) => d.itemId === "f1");
    expect(strike).toMatchObject({ kind: "strike", triggers: ["reactorHit"], id: "character-derived-f1", group: "class" });
    expect(strike.match.test("Furious Vengeance")).toBe(true);
    const save = defs.find((d) => d.itemId === "l1");
    expect(save).toMatchObject({ kind: "saveBonus", triggers: ["saveRolled"], bonus: 1, bonusType: "circumstance" });
    expect(buildCharacterDerivedReactionDefs(actor("npc", items))).toEqual([]);
  });
  it("pins ids for two similarly named feats", () => {
    const defs = buildCharacterDerivedReactionDefs(actor("character", [item(leshySuperstition, "l1"), item(leshySuperstition, "l2")]));
    expect(new Set(defs.map((d) => d.id)).size).toBe(2);
  });
  it("skips a rage-trait feat while not raging", () => {
    const calm = { ...actor("character", [item(furiousVengeance, "f1")]), itemTypes: { effect: [] } };
    expect(buildCharacterDerivedReactionDefs(calm)).toEqual([]);
  });
  it("honors enabledGroups", () => {
    const defs = buildCharacterDerivedReactionDefs(actor("character", [item(furiousVengeance, "f1")]), { enabledGroups: new Set(["ancestry"]) });
    expect(defs).toEqual([]);
  });
  it("warns once per item for a recognized-but-not-offered reaction", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = item(withSystem(stormRetribution, { category: "ancestry" }), "s9");
    const a = actor("character", [bad], { id: "warn-actor" });
    buildCharacterDerivedReactionDefs(a);
    buildCharacterDerivedReactionDefs(a);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("enabledCharacterReactionGroups", () => {
  it("reads settings per call and defaults to true", () => {
    expect([...enabledCharacterReactionGroups(() => { throw new Error("x"); })].sort()).toEqual([...CHARACTER_REACTION_GROUPS].sort());
    const off = enabledCharacterReactionGroups((k) => k !== "characterReactionsAncestry");
    expect(off.has("ancestry")).toBe(false);
    expect(off.has("class")).toBe(true);
  });
});

describe("saveBonusPolicy", () => {
  const p = { bonus: 1 };
  it("is true only when the bonus changes the degree favorably", () => {
    expect(saveBonusPolicy({ total: 14, dc: 15 }, p)).toBe(true);
    expect(saveBonusPolicy({ total: 13, dc: 15 }, p)).toBe(false);
    expect(saveBonusPolicy({ total: 16, dc: 15 }, p)).toBe(false);
    expect(saveBonusPolicy({ total: 24, dc: 15 }, p)).toBe(true); // success -> crit
    expect(saveBonusPolicy({ total: 5, dc: 15 }, p)).toBe(true); // crit fail boundary: 6 vs 15 is -9 -> failure
    expect(saveBonusPolicy({ total: 14, dc: 15 }, { bonus: 0 })).toBe(false);
    expect(saveBonusPolicy({ total: 14 }, p)).toBe(false);
  });
});
