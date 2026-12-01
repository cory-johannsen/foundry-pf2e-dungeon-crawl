import { afterCandidateRebuild } from "./helpers/after-candidate-rebuild.mjs";
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState } from "./helpers/feat-execution-fixture.mjs";

// #922: applyAgentDecision's targetedSelfEffect branch (Hunt Prey, Devise a
// Stratagem). Effect rule shapes copied from the live compendium (pf2e 8.5.0).

const HUNT_PREY_EFFECT = "Compendium.pf2e.feat-effects.Item.MeXyXqWY9qN42bSQ";
const DEVISE_EFFECT = "Compendium.pf2e.feat-effects.Item.XQpTyjXFYYNexyOk";
const DEVISE_RULES = [
  { key: "TokenMark", slug: "devise-a-stratagem" },
  {
    alwaysActive: true,
    key: "RollOption",
    option: "devise-a-stratagem",
    suboptions: [{ value: "attack" }, { value: "skill" }, { value: "defensive", predicate: ["feat:defensive-stratagem"] }],
    toggleable: true,
  },
];

let effectSources;
function effectDoc(slug, rules, extra = {}) {
  const source = { _id: "src", name: slug, type: "effect", system: { slug, rules, ...extra } };
  effectSources.push(source);
  return { slug, system: { rules }, toObject: () => structuredClone(source), _source: source };
}

function action({ id, slug, name, uuid, traits, frequency = null }) {
  return {
    id,
    uuid: `Actor.atk.Item.${id}`,
    slug,
    name,
    system: {
      actionType: { value: "action" },
      actions: { value: 1 },
      selfEffect: { uuid, name: "Effect" },
      frequency,
      traits: { value: traits },
      rules: [],
    },
    flags: { pf2e: { rulesSelections: {} } },
    getOriginData: () => ({ rollOptions: [`origin:item:${slug}`] }),
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
  };
}
const huntPrey = () => action({ id: "hp1", slug: "hunt-prey", name: "Hunt Prey", uuid: HUNT_PREY_EFFECT, traits: ["concentrate", "ranger"] });
const devise = () =>
  action({ id: "ds1", slug: "devise-a-stratagem", name: "Devise a Stratagem", uuid: DEVISE_EFFECT, traits: ["concentrate", "investigator"], frequency: { max: 1, per: "round", value: 1 } });

function setup({ item = huntPrey(), effect = [], targetId = "opp", stratagem = null, feats = [] } = {}) {
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", action: [item], effect });
  attacker.actor.getActiveTokens = () => [{}];
  if (feats.length) attacker.actor.itemTypes.feat = [...(attacker.actor.itemTypes.feat ?? []), ...feats.map((slug) => ({ slug }))];
  // Devise needs a Strike its d20 can replace.
  attacker.actor.system.actions = [
    { type: "strike", ready: true, label: "Rapier", slug: "rapier", item: { slug: "rapier", type: "weapon", system: { range: null, traits: { value: ["finesse"] } } }, variants: [] },
  ];
  attacker.actor.createEmbeddedDocuments = vi.fn(async (_t, [src]) => [{ id: "new-effect", system: { badge: src.system.badge ? { type: "value", value: 14 } : null } }]);
  const opponent = makeCombatant({ id: "opp", gx: 3, gy: 0, disposition: 1 });
  const other = makeCombatant({ id: "opp2", gx: 5, gy: 0, disposition: 1 });
  const combat = makeCombat(attacker, [opponent, other], {
    picks: [{ type: "feat", slug: stratagem ? `${item.slug}:${stratagem}` : item.slug, targetId, rationale: "r" }],
  });
  return { attacker, opponent, other, combat, item };
}

beforeEach(() => {
  installGlobals();
  effectSources = [];
  globalThis.fromUuid = vi.fn(async (uuid) => {
    if (uuid === HUNT_PREY_EFFECT) return effectDoc("effect-hunt-prey", [{ key: "TokenMark", slug: "hunted-prey" }], { badge: null });
    if (uuid === DEVISE_EFFECT) return effectDoc("effect-devise-a-stratagem", structuredClone(DEVISE_RULES), { badge: { type: "formula", value: "1d20", evaluate: true } });
    return null;
  });
});

describe("applyAgentDecision targetedSelfEffect execution: Hunt Prey (#922)", () => {
  it("creates the Hunt Prey effect with its TokenMark rule bound to the target's token, origin context as PF2e writes it", async () => {
    const { attacker, combat } = setup();
    await applyAgentDecision(combat, "atk", "feat:hp1:opp", "r");
    expect(attacker.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [docType, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(docType).toBe("Item");
    expect(source._id).toBe(null);
    expect(source.system.rules).toEqual([{ key: "TokenMark", slug: "hunted-prey", uuid: "Scene.s.Token.opp" }]);
    expect(source.system.context).toEqual({
      origin: { actor: "Actor.atk", token: "Scene.s.Token.atk", item: "Actor.atk.Item.hp1", spellcasting: null, rollOptions: ["origin:item:hunt-prey"] },
      target: { actor: "Actor.atk", token: "Scene.s.Token.atk" },
      roll: null,
    });
    expect(source.flags["pf2e-dungeon-crawl"].agentSelfEffect).toBe(true);
    // "concentrate"/"ranger" aren't valid effect traits in the fixture.
    expect(source.system.traits.value).toEqual([]);
  });

  it("never mutates the compendium effect source", async () => {
    const { combat } = setup();
    await applyAgentDecision(combat, "atk", "feat:hp1:opp", "r");
    expect(effectSources[0].system.rules).toEqual([{ key: "TokenMark", slug: "hunted-prey" }]);
  });

  it("spends one action, posts the usage card and reports it on the AI turn card, without counting as an attack", async () => {
    const { combat, item } = setup();
    await applyAgentDecision(combat, "atk", "feat:hp1:opp", "r");
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(turnState(combat).actionsRemaining).toBe(2);
    expect(turnState(combat).mapIncrement).toBe(0);
    const contents = globalThis.ChatMessage.create.mock.calls.map(([m]) => m.content);
    expect(contents.some((c) => c.includes("Hunt Prey") && c.includes("hunts its target as prey") && c.includes("→ opp"))).toBe(true);
  });

  it("re-designation: creates the new mark, then removes the prior Hunt Prey effect", async () => {
    const prior = { id: "old-prey", slug: "effect-hunt-prey", system: { rules: [{ key: "TokenMark", slug: "hunted-prey", uuid: "Scene.s.Token.opp2" }] } };
    const unrelated = { id: "other-effect", slug: "effect-devise-a-stratagem", system: { rules: [{ key: "TokenMark", slug: "devise-a-stratagem", uuid: "Scene.s.Token.opp" }] } };
    const { attacker, combat } = setup({ effect: [prior, unrelated] });
    await applyAgentDecision(combat, "atk", "feat:hp1:opp", "r");
    expect(attacker.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["old-prey"]);
    const created = attacker.actor.createEmbeddedDocuments.mock.invocationCallOrder[0];
    const deleted = attacker.actor.deleteEmbeddedDocuments.mock.invocationCallOrder[0];
    expect(created).toBeLessThan(deleted);
  });

  it("leaves the action unspent and drops the pick when the effect can't be created", async () => {
    const { attacker, combat, item } = setup();
    attacker.actor.createEmbeddedDocuments.mockRejectedValueOnce(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await applyAgentDecision(combat, "atk", "feat:hp1:opp", "r");
    expect(turnState(combat).actionsRemaining).toBe(3);
    expect(turnState(combat).maneuverPicks).toEqual([]);
    expect(item.toMessage).not.toHaveBeenCalled();
  });

  it("leaves the action unspent when the system drops the effect at creation (unresolvable mark)", async () => {
    const { attacker, combat, item } = setup();
    attacker.actor.createEmbeddedDocuments.mockResolvedValueOnce([]);
    await applyAgentDecision(combat, "atk", "feat:hp1:opp", "r");
    expect(turnState(combat).actionsRemaining).toBe(3);
    expect(item.toMessage).not.toHaveBeenCalled();
  });

  it("creates nothing and spends nothing when the linked effect has no matching TokenMark rule", async () => {
    const { attacker, combat } = setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    // The vocabulary was built while the effect was intact; it changed since.
    const pending = globalThis.fromUuid;
    let calls = 0;
    globalThis.fromUuid = vi.fn(async (uuid) => (++calls > 1 ? effectDoc("effect-hunt-prey", [{ key: "RollOption", option: "x" }]) : pending(uuid)));
    await applyAgentDecision(combat, "atk", "feat:hp1:opp", "r");
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });

  it("creates nothing when the actor has no token on the viewed canvas any more", async () => {
    const { attacker, combat } = setup();
    let calls = 0;
    attacker.actor.getActiveTokens = () => (++calls > 1 ? [] : [{}]);
    await applyAgentDecision(combat, "atk", "feat:hp1:opp", "r");
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
});

describe("applyAgentDecision targetedSelfEffect execution: Devise a Stratagem (#922)", () => {
  it("creates the effect bound to the target with the attack stratagem selected on its RollOption", async () => {
    const { attacker, combat } = setup({ item: devise(), stratagem: "attack" });
    await applyAgentDecision(combat, "atk", "feat:ds1:opp:attack", "r");
    const [, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules[0]).toEqual({ key: "TokenMark", slug: "devise-a-stratagem", uuid: "Scene.s.Token.opp" });
    expect(source.system.rules[1]).toMatchObject({ key: "RollOption", option: "devise-a-stratagem", selection: "attack" });
    // The formula badge is left for the system to roll at creation.
    expect(source.system.badge).toEqual({ type: "formula", value: "1d20", evaluate: true });
    expect(attacker.actor.toggleRollOption).not.toHaveBeenCalled();
    expect(attacker.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("spends its 1/round frequency and reports the rolled d20 to the GM only", async () => {
    const { combat, item } = setup({ item: devise(), stratagem: "attack" });
    await applyAgentDecision(combat, "atk", "feat:ds1:opp:attack", "r");
    expect(item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    expect(turnState(combat).actionsRemaining).toBe(2);
    const contents = globalThis.ChatMessage.create.mock.calls.map(([m]) => m.content);
    expect(contents.some((c) => c.includes("devises an attack stratagem against its target"))).toBe(true);
    expect(contents.some((c) => c.includes('<div data-visibility="gm" class="pf2edc-agent-note">Stratagem d20 = 14</div>'))).toBe(true);
  });

  it("spends nothing when the target is no longer in line of sight", async () => {
    const { attacker, combat } = setup({ item: devise(), stratagem: "attack" });
    // A wall appears between the candidate rebuild and execution.
    afterCandidateRebuild(combat, () => {
      combat.scene.walls.contents = [{ move: 20, door: 0, ds: 0, c: [200, 0, 200, 300] }];
    });
    await applyAgentDecision(combat, "atk", "feat:ds1:opp:attack", "r");
    expect(globalThis.ChatMessage.create).toHaveBeenCalled();
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
});

describe("applyAgentDecision targetedSelfEffect execution: skill and defensive stratagems (#990)", () => {
  const selection = (attacker) => attacker.actor.createEmbeddedDocuments.mock.calls[0][1][0].system.rules[1].selection;

  it("writes the picked stratagem into the RollOption selection, not a fixed attack", async () => {
    const { attacker, combat } = setup({ item: devise(), stratagem: "skill" });
    await applyAgentDecision(combat, "atk", "feat:ds1:opp:skill", "r");
    expect(selection(attacker)).toBe("skill");
    const contents = globalThis.ChatMessage.create.mock.calls.map(([m]) => m.content);
    expect(contents.some((c) => c.includes("devises a skill stratagem against its target"))).toBe(true);
  });

  it("defensive needs Defensive Stratagem, checked at execution time too", async () => {
    const ok = setup({ item: devise(), stratagem: "defensive", feats: ["defensive-stratagem"] });
    await applyAgentDecision(ok.combat, "atk", "feat:ds1:opp:defensive", "r");
    expect(selection(ok.attacker)).toBe("defensive");

    // Feat lost between the vocabulary build and execution.
    const lost = setup({ item: devise(), stratagem: "defensive", feats: ["defensive-stratagem"] });
    afterCandidateRebuild(lost.combat, () => {
      lost.attacker.actor.itemTypes.feat = [];
    });
    await applyAgentDecision(lost.combat, "atk", "feat:ds1:opp:defensive", "r");
    expect(lost.attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(lost.combat).actionsRemaining).toBe(3);
  });

  it("a pick for a stratagem the vocabulary never offered (forged, or defensive without the feat) is dropped", async () => {
    const { attacker, combat } = setup({ item: devise(), stratagem: "defensive" });
    await applyAgentDecision(combat, "atk", "feat:ds1:opp:defensive", "r");
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });

  it("records the can't-Strike restriction for skill and defensive, not attack", async () => {
    const skill = setup({ item: devise(), stratagem: "skill" });
    skill.attacker.setFlag = vi.fn(async () => {});
    await applyAgentDecision(skill.combat, "atk", "feat:ds1:opp:skill", "r");
    expect(skill.attacker.setFlag).toHaveBeenCalledWith("pf2e-dungeon-crawl", "stratagemNoStrike", {
      targetId: "opp", combatId: skill.combat.id, round: skill.combat.round,
    });
    const attack = setup({ item: devise(), stratagem: "attack" });
    attack.attacker.setFlag = vi.fn(async () => {});
    await applyAgentDecision(attack.combat, "atk", "feat:ds1:opp:attack", "r");
    expect(attack.attacker.setFlag).not.toHaveBeenCalledWith("pf2e-dungeon-crawl", "stratagemNoStrike", expect.anything());
  });
});

describe("applyAgentDecision targetedSelfEffect execution: derived marks (#946)", () => {
  // Effect: Smite / Effect: Duelist's Challenge, pf2e 8.5.0 (rules trimmed to
  // the TokenMark + one bonus; descriptions are the real target sentences).
  const SMITE_EFFECT = "Compendium.pf2e.feat-effects.Item.smite";
  const DUEL_EFFECT = "Compendium.pf2e.feat-effects.Item.duel";
  const SMITE_RULES = [
    { key: "TokenMark", slug: "smite" },
    { key: "FlatModifier", predicate: ["target:mark:smite"], selector: "strike-damage", slug: "smite", type: "status", value: 3 },
  ];
  const DUEL_RULES = [
    { key: "TokenMark", slug: "duelists-challenge" },
    { key: "FlatModifier", predicate: [{ not: "target:mark:duelists-challenge" }], selector: "strike-damage", type: "circumstance", value: "@weapon.system.damage.dice * -1" },
  ];
  const withDescription = (item, html) => ({ ...item, system: { ...item.system, description: { value: html } } });
  const smite = () =>
    withDescription(
      action({ id: "sm1", slug: "smite", name: "Smite", uuid: SMITE_EFFECT, traits: ["champion", "concentrate"] }),
      "<p>You single out one enemy to destroy in your deity's name. Designate one enemy you can see.</p><p>Your current Smite ends if you use the Smite action again.</p>",
    );
  const duel = () =>
    withDescription(
      action({ id: "dc1", slug: "duelists-challenge", name: "Duelist's Challenge", uuid: DUEL_EFFECT, traits: ["archetype"] }),
      "<p>Select one enemy you can see and proclaim a challenge against it. That enemy is your dueling opponent until it's defeated, it flees from the encounter, or the encounter ends.</p>",
    );

  beforeEach(() => {
    const base = globalThis.fromUuid;
    globalThis.fromUuid = vi.fn(async (uuid) => {
      if (uuid === SMITE_EFFECT) return effectDoc("effect-smite", structuredClone(SMITE_RULES));
      if (uuid === DUEL_EFFECT) return effectDoc("effect-duelists-challenge", structuredClone(DUEL_RULES));
      return base(uuid);
    });
  });

  it("binds Smite's mark to the target and tags the effect with the marked token", async () => {
    const { attacker, combat } = setup({ item: smite() });
    await applyAgentDecision(combat, "atk", "feat:sm1:opp", "r");
    const [, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules[0]).toEqual({ key: "TokenMark", slug: "smite", uuid: "Scene.s.Token.opp" });
    expect(source.flags["pf2e-dungeon-crawl"]).toEqual({ agentSelfEffect: true, markTargetTokenUuid: "Scene.s.Token.opp" });
    expect(turnState(combat).actionsRemaining).toBe(2);
    const contents = globalThis.ChatMessage.create.mock.calls.map(([m]) => m.content);
    expect(contents.some((c) => c.includes("Smite") && c.includes("marks its target"))).toBe(true);
  });

  it("Smite re-designation: the new mark is created, then the prior Smite removed", async () => {
    const prior = { id: "old-smite", slug: "effect-smite", system: { rules: [{ key: "TokenMark", slug: "smite", uuid: "Scene.s.Token.opp2" }] } };
    const { attacker, combat } = setup({ item: smite(), effect: [prior] });
    await applyAgentDecision(combat, "atk", "feat:sm1:opp", "r");
    expect(attacker.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["old-smite"]);
    expect(attacker.actor.createEmbeddedDocuments.mock.invocationCallOrder[0]).toBeLessThan(
      attacker.actor.deleteEmbeddedDocuments.mock.invocationCallOrder[0],
    );
  });

  it("Duelist's Challenge (no re-designation clause) deletes nothing", async () => {
    const { attacker, combat } = setup({ item: duel() });
    await applyAgentDecision(combat, "atk", "feat:dc1:opp", "r");
    expect(attacker.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(attacker.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("spends nothing when Smite's target is out of sight at execution", async () => {
    const { attacker, combat } = setup({ item: smite() });
    afterCandidateRebuild(combat, () => {
      combat.scene.walls.contents = [{ move: 20, door: 0, ds: 0, c: [200, 0, 200, 300] }];
    });
    await applyAgentDecision(combat, "atk", "feat:sm1:opp", "r");
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
});

// #991: Unfazed Assessment -- the real feat text is a Perception check against
// the target's Will DC; the effect's `bonus` ChoiceSet takes the degree.
import { readFileSync } from "node:fs";
const UNFAZED_EFFECT = "Compendium.pf2e.feat-effects.Item.Effect: Unfazed Assessment";
const UNFAZED_RULES = JSON.parse(readFileSync(new URL("./fixtures/choice-granted-effects-real.json", import.meta.url), "utf8")).unfazedAssessment.system.rules;

describe("applyAgentDecision targetedSelfEffect execution: Unfazed Assessment (#991)", () => {
  function unfazedSetup({ degree = 2, willDc = 18 } = {}) {
    const item = action({ id: "ua1", slug: "unfazed-assessment", name: "Unfazed Assessment", uuid: UNFAZED_EFFECT, traits: ["archetype"] });
    const base = globalThis.fromUuid;
    globalThis.fromUuid = vi.fn(async (uuid) => (uuid === UNFAZED_EFFECT ? effectDoc("effect-unfazed-assessment", structuredClone(UNFAZED_RULES)) : base(uuid)));
    const s = setup({ item });
    s.attacker.actor.perception = { roll: vi.fn(async () => ({ degreeOfSuccess: degree })) };
    s.opponent.actor.saves = { will: { dc: { value: willDc } } };
    return s;
  }

  it("rolls Perception against the target's CURRENT Will DC, then binds the mark and sets bonus 1 on a success", async () => {
    const { attacker, opponent, combat } = unfazedSetup({ degree: 2 });
    // The DC changes between the vocabulary build and execution.
    afterCandidateRebuild(combat, () => {
      opponent.actor.saves.will.dc.value = 23;
    });
    await applyAgentDecision(combat, "atk", "feat:ua1:opp", "r");
    expect(attacker.actor.perception.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 23 } }));
    const [, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules[0]).toEqual({ key: "TokenMark", slug: "unfazed-assessment", uuid: "Scene.s.Token.opp" });
    expect(source.system.rules[1].selection).toBe(1);
    expect(source.flags.pf2e.rulesSelections.bonus).toBe(1);
    expect(turnState(combat).actionsRemaining).toBe(2);
  });

  it("sets bonus 2 on a critical success", async () => {
    const { attacker, combat } = unfazedSetup({ degree: 3 });
    await applyAgentDecision(combat, "atk", "feat:ua1:opp", "r");
    const [, [source]] = attacker.actor.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.rules[1].selection).toBe(2);
  });

  it.each([0, 1])("a degree-%i check spends the action but creates no effect", async (degree) => {
    const { attacker, combat } = unfazedSetup({ degree });
    await applyAgentDecision(combat, "atk", "feat:ua1:opp", "r");
    expect(attacker.actor.perception.roll).toHaveBeenCalledTimes(1);
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(2);
  });

  it("spends nothing when the Perception roll throws", async () => {
    const { attacker, combat } = unfazedSetup();
    attacker.actor.perception.roll.mockRejectedValueOnce(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await applyAgentDecision(combat, "atk", "feat:ua1:opp", "r");
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(3);
  });
});

describe("applyAgentDecision targetedSelfEffect execution: tracked-state requirements (#992)", () => {
  const POPULATION = JSON.parse(readFileSync(new URL("./fixtures/marked-target-population.json", import.meta.url), "utf8")).entries;
  const entry = POPULATION.find((p) => p.slug === "enforce-oath");

  function oathSetup({ avenger = true, harmed = true } = {}) {
    const item = {
      ...action({ id: "eo1", slug: "enforce-oath", name: "Enforce Oath", uuid: entry.selfEffectUuid, traits: ["champion"] }),
    };
    item.system.description = { value: entry.description };
    const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", action: [item] });
    attacker.actor.getActiveTokens = () => [{}];
    attacker.actor.itemTypes.feat = avenger ? [{ slug: "oath-of-the-avenger", system: { rules: [] } }] : [];
    attacker.actor.createEmbeddedDocuments = vi.fn(async () => [{ id: "new-effect", system: {} }]);
    const ally = makeCombatant({ id: "ally", gx: 0, gy: 1, disposition: -1 });
    const opponent = makeCombatant({ id: "opp", gx: 3, gy: 0, disposition: 1 });
    const combat = makeCombat(attacker, [opponent, ally], { picks: [{ type: "feat", slug: "enforce-oath", targetId: "opp", rationale: "r" }] });
    if (harmed) combat.setFlag("pf2e-dungeon-crawl", "agentFeatureState", { harmed: { opp: ["ally"] }, oath: {}, course: {} });
    return { attacker, combat };
  }

  beforeEach(() => {
    const base = globalThis.fromUuid;
    globalThis.fromUuid = vi.fn(async (uuid) => (uuid === entry.selfEffectUuid ? effectDoc(entry.effect.slug, structuredClone(entry.effect.rules), { badge: null }) : base(uuid)));
  });

  it("applies Enforce Oath against a creature that harmed an ally and records the oath against that creature", async () => {
    const { attacker, combat } = oathSetup();
    await applyAgentDecision(combat, "atk", "feat:eo1:opp", "r");
    expect(attacker.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(combat.getFlag("pf2e-dungeon-crawl", "agentFeatureState").oath).toEqual({ atk: "Scene.s.Token.opp" });
  });

  it("applies nothing against a creature never sworn against (closed world: no auto-declared oath)", async () => {
    const { attacker, combat } = oathSetup({ harmed: false });
    await applyAgentDecision(combat, "atk", "feat:eo1:opp", "r");
    expect(attacker.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(combat.getFlag("pf2e-dungeon-crawl", "agentFeatureState")?.oath ?? {}).toEqual({});
  });
});
