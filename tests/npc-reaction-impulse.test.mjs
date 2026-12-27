// #3011: the reviewed `onImpulseAttack` audit. Every attack-triggered counter-Strike row (the trigger kinds collectOtherTriggeredOptions offers)
// against its pf2e 8.7.2 trigger text: "attack" wording fires on an impulse attack (an Elemental Blast), "Strike" wording does not.
import { describe, it, expect } from "vitest";
import { triggerFiresOnImpulseAttack, triggerTextOf, buildDerivedReactionDefs } from "../scripts/npc-reaction-triggers.mjs";

const ROWS = [
  // [row, the pack's trigger text, expected]
  ["Avenging Bite (warg)", "A creature within reach of the warg's jaws attacks one of the warg's allies", true],
  ["Avenging Bite (adlet: a limb named 'jaws Strike')", "A creature within reach of an adlet's jaws Strike attacks one of the adlet's allies.", true],
  ["Avenging Bite (witchwarg)", "A creature within reach of the witchwarg's jaws attacks one of the witchwarg's allies.", true],
  ["Retaliate (chakanaj)", "A creature within the chakanaj's reach attacks its host", true],
  ["Retaliate (tattoo guardian)", "A creature within the tattoo guardian's reach attacks the guardian's ward", true],
  ["Retaliate (thorn guardian)", "A creature within the thorn guardian's reach attacks the guardian's ward", true],
  ["Trip Up (Werendegar)", "A creature critically fails a melee attack to hit Werendegar or moves into a space within Werendegar's thorny aura.", true],
  ["Trip Up (gimmerling)", "A creature critically fails a melee attack to hit the gimmerling or moves into a space within the gimmerling's treacherous aura", true],
  ["Boiling Blood / Hell's Sting", "The dragon is critically hit with a melee attack", true],
  ["grammar: targets it with a melee attack", "A creature adjacent to the dragon turtle targets it with a melee attack", true],
  ["grammar: is attacked by", "The taunting skull is attacked by a creature within their reach", true],
  ["grammar: hit by an attack made by a creature it can see", "The dragon is hit by an attack made by a creature the dragon can see", true],
  ["Tail Lash (uses an action to Strike)", "A creature within reach of Ahrkinos's tail uses an action to Strike or attempt a skill check.", false],
  ["Tail Lash (takes an action to Strike)", "A creature within reach of the dragon's tail takes an action to Strike or attempt a skill check", false],
  ["Tail Lash (chosen: 'tail Strike uses an action to Strike')", "A creature within reach of the chosen's tail Strike uses an action to Strike or attempt a skill check", false],
  ["Tail Lash (bog dragon: makes a Strike ... attack action)", "A creature within reach of the dragon's tail makes a Strike or attempts a skill check as part of an attack action", false],
  ["Wrappings Lash", "A creature within reach of the morrigna's web wrappings uses an action to Strike or attempt a skill check", false],
  ["Quill Thrust", "A creature within 10 feet attempts a melee Strike against the peluda", false],
  ["grammar: makes a melee Strike against", "A creature within 10 feet makes a melee Strike against the peluda", false],
  ["Opportune Dodge", "A creature critically fails a Strike against the Daemonic Rumormonger", false],
  ["a bare 'is hit' (no attack wording)", "The blob is hit", false],
  ["empty / missing text", "", false],
];

describe("triggerFiresOnImpulseAttack: every audited row", () => {
  it.each(ROWS)("%s", (_row, text, expected) => {
    expect(triggerFiresOnImpulseAttack(text)).toBe(expected);
  });
  it("is false for a missing text", () => {
    expect(triggerFiresOnImpulseAttack(undefined)).toBe(false);
    expect(triggerFiresOnImpulseAttack(null)).toBe(false);
  });
});

describe("triggerTextOf and the derived defs carry the flag", () => {
  const html = (trigger, effect) => `<p><strong>Trigger</strong> ${trigger}</p><hr /><p><strong>Effect</strong> ${effect}</p>`;
  const item = (name, description) => ({ id: name, type: "action", name, system: { actionType: { value: "reaction" }, rules: [], description: { value: description } } });
  it("reads the Trigger block, else the prose before 'can spend its reaction' (the one-sentence Avenging Bite)", () => {
    expect(triggerTextOf(item("x", html("A creature attacks one of the allies.", "Y")))).toBe("A creature attacks one of the allies");
    const prose = "<p>When a creature within the reach of the warg's bite attacks one of its allies, the warg can spend its reaction to make a jaws Strike against that creature.</p>";
    expect(triggerFiresOnImpulseAttack(triggerTextOf(item("Avenging Bite", prose)))).toBe(true);
  });
  it("buildDerivedReactionDefs sets onImpulseAttack true for an attack-worded row and false for a Strike-worded one", () => {
    const bite = item("Avenging Bite", html("A creature within reach of the witchwarg's jaws attacks one of the witchwarg's allies.", "The witchwarg makes a jaws Strike against the triggering creature."));
    const lash = item("Tail Lash", html("A creature within reach of the dragon's tail takes an action to Strike or attempt a skill check", "The dragon Strikes with its tail at the triggering creature at a -2 penalty. If it hits, the creature takes a -2 circumstance penalty to the triggering roll."));
    const defs = buildDerivedReactionDefs({ items: [bite, lash] });
    expect(defs.map((d) => [d.label, d.onImpulseAttack])).toEqual([["Avenging Bite", true], ["Tail Lash", false]]);
  });
  it("every derived def has a boolean flag (default off)", () => {
    const odd = item("Odd", html("A creature within 10 feet makes a melee Strike against the peluda", "The peluda makes a quill Strike against the attacking creature."));
    for (const d of buildDerivedReactionDefs({ items: [odd] })) expect(typeof d.onImpulseAttack).toBe("boolean");
  });
});
