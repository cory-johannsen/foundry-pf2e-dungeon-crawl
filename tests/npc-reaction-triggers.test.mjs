import { describe, it, expect } from "vitest";
import {
  parseReactionTrigger,
  parseReactionEffect,
  buildDerivedReactionDefs,
  classifyReactionItem,
  WIRED_TRIGGERS,
} from "../scripts/npc-reaction-triggers.mjs";
import { findReactionOverride, NPC_REACTION_OVERRIDES } from "../scripts/npc-reaction-overrides.mjs";
import { reactionItemsFor, REACTION_TRIGGERS } from "../scripts/npc-reactions.mjs";

// Real description text from the pf2e system packs (8.5.0), trimmed.
const TAIL_LASH =
  "<p><strong>Trigger</strong> A creature within reach of the dragon's tail takes an action to Strike or attempt a skill check</p>\n<hr />\n<p><strong>Effect</strong> The dragon Strikes with its tail at the triggering creature at a -2 penalty. If it hits, the creature takes a -2 circumstance penalty to the triggering roll.</p>\n<p>@UUID[Compendium.pf2e.bestiary-effects.Item.Effect: Tail Lash]</p>";
const AVENGING_BITE =
  "<p><strong>Trigger</strong> A creature within reach of the witchwarg's jaws attacks one of the witchwarg's allies.</p>\n<hr />\n<p><strong>Effect</strong> The witchwarg makes a jaws Strike against the triggering creature.</p>";
const AVENGING_BITE_PROSE =
  "<p>When a creature within the reach of the warg's bite attacks one of its allies, the warg can spend its reaction to make a jaws Strike against that creature.</p>";
const TRIP_UP =
  "<p><strong>Trigger</strong> A creature critically fails a melee attack to hit Werendegar or moves into a space within Werendegar's thorny aura.</p>\n<hr />\n<p><strong>Effect</strong> The triggering creature must attempt a @Check[reflex|dc:44|traits:damaging-effect] save.</p>\n<hr />\n<p><strong>Failure</strong> The target takes @Damage[3d10[bludgeoning]] damage and is off-guard until the start of its next turn.</p>";
const RETALIATORY_SCRATCH =
  "<p><strong>Trigger</strong> A creature within 10 feet makes a melee Strike against the plague giant</p><hr /><p><strong>Effect</strong> The plague giant makes a claw Strike against the triggering creature.</p>";

let n = 0;
function reaction(name, html) {
  return { id: `i${++n}`, name, type: "action", system: { actionType: { value: "reaction" }, description: { value: html } } };
}

describe("parseReactionTrigger (#961, real text)", () => {
  it("attackedInReach: Tail Lash", () => {
    expect(parseReactionTrigger(reaction("Tail Lash", TAIL_LASH))).toEqual({
      kind: "attackedInReach",
      params: { limb: "tail", melee: false, targetsReactor: false, rangeFeet: null },
    });
  });
  it("allyAttacked: Avenging Bite", () => {
    expect(parseReactionTrigger(reaction("Avenging Bite", AVENGING_BITE))).toEqual({
      kind: "allyAttacked",
      params: { limb: "jaws", rangeFeet: null },
    });
  });
  it("attackedInReach with a range: Retaliatory Scratch", () => {
    expect(parseReactionTrigger(reaction("Retaliatory Scratch", RETALIATORY_SCRATCH)).params).toMatchObject({ melee: true, rangeFeet: 10 });
  });
  it.each([
    ["enemyDamagesAlly", "An enemy damages the archon's ally and both are within 15 feet of the archon"],
    ["proximityApproach", "A creature approaches within 10 feet of the poltergeist"],
    ["proximityEndTurn", "A creature ends its turn adjacent to the medusa."],
    ["proximityStartTurn", "A creature within 30 feet that the basilisk can see starts its turn."],
    ["reactorGrabs", "The worm grabs a creature"],
    ["reactorHit", "The dragon is critically hit with a melee attack"],
    ["reactorDamaged", "The carnivorous blob takes damage from any source"],
  ])("recognizes %s", (kind, trigger) => {
    expect(parseReactionTrigger(reaction("X", `<p><strong>Trigger</strong> ${trigger}</p>`))?.kind).toBe(kind);
  });
  it("is null for a compound trigger (Trip Up), a timing trigger and a non-reaction", () => {
    expect(parseReactionTrigger(reaction("Trip Up", TRIP_UP))).toBeNull();
    expect(parseReactionTrigger(reaction("Warning Howl", "<p><strong>Trigger</strong> The start of combat</p>"))).toBeNull();
    const passive = reaction("Tail Lash", TAIL_LASH);
    passive.system.actionType.value = "passive";
    expect(parseReactionTrigger(passive)).toBeNull();
  });
});

describe("parseReactionEffect (#961)", () => {
  it("counterStrike with an attack penalty and a retroactive roll penalty (Tail Lash)", () => {
    const item = reaction("Tail Lash", TAIL_LASH);
    expect(parseReactionEffect(item, parseReactionTrigger(item))).toEqual({
      shape: "counterStrike",
      params: { limb: "tail", penalty: -2, onHitRetroactivePenalty: { type: "circumstance", value: -2, target: "triggeringRoll" } },
    });
  });
  it("plain counterStrike (Avenging Bite)", () => {
    const item = reaction("Avenging Bite", AVENGING_BITE);
    expect(parseReactionEffect(item, parseReactionTrigger(item))).toEqual({
      shape: "counterStrike",
      params: { limb: "jaws", penalty: null, onHitRetroactivePenalty: null },
    });
  });
  it("is null for a save+damage effect (Trip Up), an invoked ability and an unconsumed rider", () => {
    expect(parseReactionEffect(reaction("Trip Up", TRIP_UP), { kind: "attackedInReach", params: {} })).toBeNull();
    const swallow = reaction("Fast Swallow", "<p><strong>Effect</strong> The worm uses Swallow Whole against the grabbed creature.</p>");
    expect(parseReactionEffect(swallow, { kind: "reactorGrabs", params: {} })).toBeNull();
    const rider = reaction("Quick Capture", "<p><strong>Effect</strong> The flytrap makes a leaf Strike against the triggering creature. If it hits, the creature is Grabbed in that leaf.</p>");
    expect(parseReactionEffect(rider, { kind: "reactorHit", params: {} })).toBeNull();
  });
});

describe("override table (#961)", () => {
  it("covers the prose-only Avenging Bite and serves a complete descriptor", () => {
    const item = reaction("Avenging Bite", AVENGING_BITE_PROSE);
    expect(parseReactionTrigger(item)).toBeNull();
    const c = classifyReactionItem(item);
    expect(c.override).toBe(true);
    expect(c.trigger.kind).toBe("allyAttacked");
    expect(c.effect.shape).toBe("counterStrike");
    expect(c.executable).toBe(true);
  });
  it("applies only when the verified substring is present (a variant wording is never overridden)", () => {
    expect(findReactionOverride(reaction("Avenging Bite", AVENGING_BITE))).toBeNull();
    expect(findReactionOverride(reaction("Anything", "<p>x</p>"))).toBeNull();
  });
  it("Trip Up is recognized as a damage+condition save, never executable, never truncated", () => {
    const c = classifyReactionItem(reaction("Trip Up", TRIP_UP));
    expect(c.effect.shape).toBe("saveEffectWithDamage");
    expect(c.executable).toBe(false);
  });
  it("every entry names the text it was reviewed against", () => {
    for (const o of NPC_REACTION_OVERRIDES.values()) expect(o.verifiedAgainstSubstring.length).toBeGreaterThan(0);
  });
});

describe("derived defs and the registry merge point (#961)", () => {
  it("builds registry-shaped defs only for parsed, wired, executable reactions", () => {
    const tail = reaction("Tail Lash", TAIL_LASH);
    const howl = reaction("Warning Howl", "<p><strong>Trigger</strong> The start of combat</p>");
    const grab = reaction("Grab", "<p><strong>Trigger</strong> The worm grabs a creature</p><p><strong>Effect</strong> The worm makes a bite Strike against the triggering creature.</p>");
    const defs = buildDerivedReactionDefs({ items: [tail, howl, grab] });
    expect(defs).toHaveLength(1);
    expect(defs[0]).toMatchObject({
      id: `derived-${tail.id}`,
      label: "Tail Lash",
      itemId: tail.id,
      triggers: ["attackedInReach"],
      kind: "strike",
      limb: "tail",
      penalty: -2,
      derived: true,
    });
    expect(defs[0].match.test("Tail Lash")).toBe(true);
    expect(defs[0].policy({})).toBe(true);
    expect(WIRED_TRIGGERS).not.toContain("reactorGrabs");
  });
  it("reactionItemsFor appends derived defs after registry rows, each item at most once", () => {
    const tail = reaction("Tail Lash", TAIL_LASH);
    const rs = reaction("Reactive Strike", "<p>x</p>");
    const found = reactionItemsFor({ items: [rs, tail] });
    expect(found.map((f) => f.def.id)).toEqual(["reactive-strike", `derived-${tail.id}`]);
    expect(found[1].item).toBe(tail);
  });
  it("a malformed item never throws", () => {
    expect(buildDerivedReactionDefs({ items: [{ type: "action", system: { actionType: { value: "reaction" } } }, null] })).toEqual([]);
  });
  it("the new trigger names are in the registry vocabulary", () => {
    for (const t of WIRED_TRIGGERS) expect(REACTION_TRIGGERS).toContain(t);
  });
});
