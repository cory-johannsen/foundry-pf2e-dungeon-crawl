import { describe, it, expect } from "vitest";
import {
  parseSummonAbility,
  describeNpcSummon,
  SUMMON_MAX_LEVEL_BY_RANK,
} from "../scripts/npc-summon-parse.mjs";

function makeSummonItem(html, { name = "Summon", actions = 2, frequency = null } = {}) {
  return {
    type: "action",
    name,
    system: {
      actionType: { value: "action" },
      actions: { value: actions },
      traits: { value: [] },
      frequency,
      selfEffect: null,
      description: { value: html },
    },
  };
}

describe("namedCreature (#983)", () => {
  it("recognizes Summon Steed (elite adjustment, added traits, replace-previous)", () => {
    const item = makeSummonItem("<p>The dullahan summons a war horse with elite adjustments and the fiend and unholy traits. This steed remains until it is slain, the dullahan Dismisses this effect, or the dullahan Summons a Steed again.</p>", { name: "Summon Steed" });
    const parsed = parseSummonAbility(item);
    expect(parsed).toMatchObject({
      shape: "namedCreature",
      cost: 2,
      params: {
        adjustment: "elite",
        addTraits: ["fiend", "unholy"],
        duration: { persistsUntil: "untilSlainDismissedReplaced", replacePrevious: true },
        maxAlive: 1,
        choices: [{ name: "war horse" }],
        dismissable: true,
      },
    });
  });

  it("recognizes Spider Minions including its real trailing sensory-link clause", () => {
    const item = makeSummonItem("<p>The morrigna summons a @UUID[Compendium.pf2e.pathfinder-monster-core.Actor.Giant Tarantula] or @UUID[Compendium.pf2e.pathfinder-monster-core.Actor.Spider Swarm]. These spiders have the summoned trait and remain for 10 minutes or until reduced to 0 Hit Points, whichever comes first. The morrigna does not need to Sustain the Spell to direct these summoned creatures, and the morrigna can have any number of summoned spiders in existence at once. The morrigna can see through the eyes of any of their summoned spiders at any time.</p>", { name: "Spider Minions", actions: 3 });
    const parsed = parseSummonAbility(item);
    expect(parsed.shape).toBe("namedCreature");
    expect(parsed.params).toMatchObject({ duration: { seconds: 600 }, maxAlive: null, directsAll: true });
    expect(parsed.params.choices).toEqual([
      { uuid: "Compendium.pf2e.pathfinder-monster-core.Actor.Giant Tarantula", name: "Giant Tarantula" },
      { uuid: "Compendium.pf2e.pathfinder-monster-core.Actor.Spider Swarm", name: "Spider Swarm" },
    ]);
  });

  it("returns null when the sensory-link clause doesn't match the closed phrasing (regression guard against a silent catch-all)", () => {
    const item = makeSummonItem("<p>The thing summons a goblin. This remains for 1 minute. The thing can watch through the goblin's senses whenever it likes.</p>");
    expect(parseSummonAbility(item)).toBeNull();
  });

  it("returns null for the Spider Minions text with an unrecognized extra sentence", () => {
    const item = makeSummonItem("<p>The morrigna summons a @UUID[Compendium.pf2e.pathfinder-monster-core.Actor.Giant Tarantula]. These spiders have the summoned trait and remain for 10 minutes or until reduced to 0 Hit Points, whichever comes first. The morrigna can have any number of summoned spiders in existence at once. The spiders are loyal.</p>");
    expect(parseSummonAbility(item)).toBeNull();
  });

  it("returns null with no stated lifetime", () => {
    expect(parseSummonAbility(makeSummonItem("<p>The thing summons a goblin.</p>"))).toBeNull();
  });
});

describe("summonSpell (#983)", () => {
  it("recognizes Summon Aquatic Ally with its restriction", () => {
    const item = makeSummonItem("<p><strong>Frequency</strong> once per day</p><hr /><p><strong>Effect</strong> The triton blows into a conch shell, casting a 2nd-rank @UUID[Compendium.pf2e.spells-srd.Item.Summon Animal] spell. The triton can summon only an aquatic creature, such as a dolphin, octopus, ray, sea snake, or electric eel. This creature remains until it is slain, the triton Dismisses it, or the triton summons another ally.</p>", {
      name: "Summon Aquatic Ally", actions: 3, frequency: { max: 1, per: "day", value: 1 },
    });
    const parsed = parseSummonAbility(item);
    expect(parsed).toMatchObject({
      shape: "summonSpell",
      cost: 3,
      frequency: { max: 1 },
      params: { spellSlug: "summon-animal", rank: 2, restriction: "aquatic", maxLevel: 1, maxAlive: 1, duration: { replacePrevious: true } },
    });
  });

  it("maps spell rank to the PF2e summon trait's maximum creature level", () => {
    expect(SUMMON_MAX_LEVEL_BY_RANK).toMatchObject({ 1: -1, 2: 1, 3: 2, 5: 5, 10: 15 });
  });

  it("returns null for Ritual Gate (kill requirement is unmodeled)", () => {
    const item = makeSummonItem("<p><strong>Requirements</strong> The lurker in light has reduced a living creature to 0 Hit Points on this turn or its previous turn and has a @UUID[Compendium.pf2e.spells-srd.Item.Summon Fey] innate spell available</p><hr /><p><strong>Effect</strong> The lurker in light casts <em>summon fey</em> with only a verbal component.</p>", { actions: 1 });
    expect(parseSummonAbility(item)).toBeNull();
  });

  it("returns null for an unknown restriction", () => {
    const item = makeSummonItem("<p>The triton blows into a conch shell, casting a 2nd-rank @UUID[Compendium.pf2e.spells-srd.Item.Summon Animal] spell. The triton can summon only a flying creature. This creature remains until it is slain, the triton Dismisses it, or the triton summons another ally.</p>");
    expect(parseSummonAbility(item)).toBeNull();
  });
});

describe("conjuredObjects (#983)", () => {
  it("recognizes Spirit Blades via the reviewed table", () => {
    const item = makeSummonItem("<p><strong>Frequency</strong> once per hour</p><hr /><p><strong>Effect</strong> The bikkhasura summons six blades made out of spiritual energy. The blades either appear in the bikkhasura's hands or foat next to the bikkhasura until the asura directs one or spends an Interact action to grab it. The spirit blades can be dispelled with a successful counteract check (counteract rank 10, counteract DC 42). A successful counteract dispels all blades, even if some have been directed away from the bikkhasura.</p>", {
      name: "Spirit Blades", actions: 1, frequency: { max: 1, per: "PT1H", value: 1 },
    });
    const parsed = parseSummonAbility(item);
    expect(parsed.shape).toBe("conjuredObjects");
    expect(parsed.params.definition.count).toBe(6);
    expect(parsed.params.definition.dispel).toEqual({ dc: 42, counteractRank: 10 });
  });

  it("returns null for a conjure ability with no table entry", () => {
    const item = makeSummonItem("<p>The thing summons a cloud of knives.</p>", { name: "Unreviewed Conjure" });
    expect(parseSummonAbility(item)).toBeNull();
  });

  it("returns null for a table entry whose text no longer matches", () => {
    const item = makeSummonItem("<p>The bikkhasura summons a hundred blades.</p>", { name: "Spirit Blades" });
    expect(parseSummonAbility(item)).toBeNull();
  });
});

describe("non-summons (#983)", () => {
  it("returns null for storms, debris, and visions", () => {
    expect(parseSummonAbility(makeSummonItem("<p>The thing summons a storm of debris.</p>"))).toBeNull();
    expect(parseSummonAbility(makeSummonItem("<p>The okenevem summons a vision of Heaven within 100 feet.</p>"))).toBeNull();
  });

  it("returns null for a passive (no action cost) or non-action item", () => {
    const passive = makeSummonItem("<p>The dullahan summons a war horse. This steed remains until it is slain, the dullahan Dismisses this effect, or the dullahan Summons a Steed again.</p>");
    passive.system.actionType.value = "passive";
    expect(parseSummonAbility(passive)).toBeNull();
    expect(parseSummonAbility({ type: "melee" })).toBeNull();
    expect(parseSummonAbility(null)).toBeNull();
  });
});

describe("describeNpcSummon (#983)", () => {
  it("states the creature, adjustment and lifetime deterministically", () => {
    const parsed = parseSummonAbility(makeSummonItem("<p>The dullahan summons a war horse with elite adjustments and the fiend and unholy traits. This steed remains until it is slain, the dullahan Dismisses this effect, or the dullahan Summons a Steed again.</p>"));
    expect(describeNpcSummon(parsed, { creatureLabel: "a war horse" })).toBe(
      "summons a war horse (elite), fiend and unholy, until slain or dismissed (replaces any previous one)",
    );
  });
});
