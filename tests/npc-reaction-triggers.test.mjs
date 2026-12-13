import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  EXECUTABLE_SHAPES,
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
  it("actionInReach: Tail Lash (#1403: Strike or skill check)", () => {
    expect(parseReactionTrigger(reaction("Tail Lash", TAIL_LASH))).toEqual({
      kind: "actionInReach",
      params: { limb: "tail", strike: true, skillCheck: true, attackActionOnly: false },
    });
  });
  it("a Strike-only phrasing of the same trigger stays attackedInReach (#1403)", () => {
    const strikeOnly = TAIL_LASH.replace(" or attempt a skill check", "");
    expect(strikeOnly).not.toContain("skill check");
    expect(parseReactionTrigger(reaction("Tail Lash", strikeOnly))).toEqual({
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
  it("#1888 Trip Up: the real Gimmerling and Werendegar items are executable saveEffectWithDamage; a trimmed or reworded copy and the Ankle Trap hazards are not", () => {
    const tripUps = JSON.parse(readFileSync(new URL("./fixtures/trip-up-items.json", import.meta.url), "utf8")).filter((r) => r.name === "Trip Up");
    expect(tripUps.map((r) => r.creature)).toEqual(["Gimmerling", "Werendegar", "Ankle Trap (1-2)", "Ankle Trap (3-4)"]);
    const asItem = (r, html) => ({ id: `t-${r.creature}`, name: r.name, type: r.type, system: { ...r.system, description: { value: html ?? r.system.description.value } } });
    for (const r of tripUps.slice(0, 2)) {
      const c = classifyReactionItem(asItem(r));
      expect(c, r.creature).toMatchObject({
        trigger: { kind: "attackedInReach", params: { limb: null, melee: true, targetsReactor: true, rangeFeet: null, critFail: true, aura: true } },
        effect: { shape: "saveEffectWithDamage", params: { save: "reflex" } },
        executable: true,
        override: true,
      });
      // a one-word change turns the whole entry off
      const edited = classifyReactionItem(asItem(r, r.system.description.value.replace("attempt a", "attempt the")));
      expect(edited, `${r.creature} edited`).toMatchObject({ executable: false, override: false });
    }
    for (const r of tripUps.slice(2)) {
      expect(findReactionOverride(asItem(r)), r.creature).toBeNull();
      expect(classifyReactionItem(asItem(r)), r.creature).toMatchObject({ executable: false, override: false });
    }
    // the older trimmed excerpt does not match either pinned hash
    expect(classifyReactionItem(reaction("Trip Up", TRIP_UP)).executable).toBe(false);
  });
  it("#1888 saveEffectWithDamage is executable and its derived def carries the params; every Trip Up element is hash-pinned", () => {
    expect(EXECUTABLE_SHAPES).toContain("saveEffectWithDamage");
    const rows = JSON.parse(readFileSync(new URL("./fixtures/trip-up-items.json", import.meta.url), "utf8")).filter((r) => r.name === "Trip Up").slice(0, 2);
    const items = rows.map((r) => ({ id: `d-${r.creature}`, name: r.name, type: r.type, system: r.system }));
    const defs = buildDerivedReactionDefs({ items });
    expect(defs).toHaveLength(2);
    for (const d of defs) {
      expect(d).toMatchObject({ shape: "saveEffectWithDamage", triggers: ["attackedInReach"], limb: null, saveEffectWithDamage: { save: "reflex" } });
      expect(d.triggerParams).toMatchObject({ critFail: true, aura: true, melee: true, targetsReactor: true });
    }
    for (const el of [].concat(NPC_REACTION_OVERRIDES.get("trip up"))) expect(el.descriptionHash).toMatch(/^[0-9a-f]{14}$/);
    expect([].concat(NPC_REACTION_OVERRIDES.get("trip up")).map((e) => e.descriptionHash).sort()).toEqual(["000e5e64b53ea0", "19011c8e465edb"]);
  });
  it("every entry names the text it was reviewed against", () => {
    for (const e of NPC_REACTION_OVERRIDES.values()) {
      for (const o of Array.isArray(e) ? e : [e]) expect(o.verifiedAgainstSubstring.length).toBeGreaterThan(0);
    }
  });
});

describe("derived defs and the registry merge point (#961)", () => {
  it("builds registry-shaped defs only for parsed, wired, executable reactions", () => {
    const tail = reaction("Tail Lash", TAIL_LASH);
    const howl = reaction("Warning Howl", "<p><strong>Trigger</strong> The start of combat</p>");
    // #1403: reactorGrabs is wired now, so the unexecutable example is a grab whose effect has no executable shape.
    const grab = reaction("Grab", "<p><strong>Trigger</strong> The worm grabs a creature</p><p><strong>Effect</strong> The worm uses Swallow Whole against the grabbed creature.</p>");
    const defs = buildDerivedReactionDefs({ items: [tail, howl, grab] });
    expect(defs).toHaveLength(1);
    expect(defs[0]).toMatchObject({
      id: `derived-${tail.id}`,
      label: "Tail Lash",
      itemId: tail.id,
      triggers: ["actionInReach"],
      kind: "strike",
      limb: "tail",
      penalty: -2,
      derived: true,
    });
    expect(defs[0].match.test("Tail Lash")).toBe(true);
    expect(defs[0].policy({})).toBe(true);
    expect(WIRED_TRIGGERS).toContain("reactorGrabs");
    expect(WIRED_TRIGGERS).toContain("actionInReach");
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
    expect(REACTION_TRIGGERS).toContain("actionInReach");
  });
});

// #1403: every real Tail Lash / Wrappings Lash text (pf2e 8.7.2, all bestiary packs;
// 23 + 1 items) is the "Strike or skill check" trigger, in seven distinct wordings.
describe("#1403 actionInReach over every real Tail Lash and Wrappings Lash text", () => {
  const audit = JSON.parse(readFileSync(new URL("./fixtures/npc-other-reaction-audit.json", import.meta.url), "utf8"));
  const rows = audit.afterEventReactions.rows.filter((r) => r.reaction === "Tail Lash" || r.reaction === "Wrappings Lash");

  it("the fixture holds 23 Tail Lash and 1 Wrappings Lash item", () => {
    expect(rows.filter((r) => r.reaction === "Tail Lash")).toHaveLength(23);
    expect(rows.filter((r) => r.reaction === "Wrappings Lash")).toHaveLength(1);
  });

  it("every row classifies to actionInReach with the right limb, and is executable", () => {
    for (const row of rows) {
      const c = classifyReactionItem(reaction(row.reaction, row.html));
      expect(c.trigger?.kind, `${row.creature}`).toBe("actionInReach");
      expect(c.trigger.params.limb, row.creature).toBe(row.reaction === "Wrappings Lash" ? "web wrappings" : "tail");
      expect(c.trigger.params).toMatchObject({ strike: true, skillCheck: true });
      expect(c.executable, row.creature).toBe(true);
    }
  });

  it("the grammar alone (no override) parses every one of the 24 trigger clauses", () => {
    for (const row of rows) {
      const t = parseReactionTrigger(reaction(row.reaction, row.html));
      expect(t?.kind, row.creature).toBe("actionInReach");
      expect(t.params.limb, row.creature).toBe(row.reaction === "Wrappings Lash" ? "web wrappings" : "tail");
    }
  });

  it("only the Bog wording ('as part of an attack action') limits the skill-check half to attack actions", () => {
    for (const row of rows) {
      const t = parseReactionTrigger(reaction(row.reaction, row.html));
      expect(t.params.attackActionOnly, row.creature).toBe(/Bog /.test(row.creature));
    }
    expect(rows.filter((r) => /Bog /.test(r.creature))).toHaveLength(8);
  });

  it("the trigger sets the executor needs: the old kind is no longer emitted for them, the new one is wired", () => {
    expect(WIRED_TRIGGERS).toContain("actionInReach");
    expect(buildDerivedReactionDefs({ items: [reaction("Tail Lash", rows[0].html)] })[0].triggers).toEqual(["actionInReach"]);
  });
});

// #1344: proximity triggers and the "against the creature" counter-Strike wording.
const BITING_SNAKES =
  "<p><strong>Trigger</strong> A creature ends its turn adjacent to the medusa.</p>\n<hr />\n<p><strong>Effect</strong> The medusa makes a snake fangs Strike against the creature.</p>";
const TELEKINETIC_DEFENSE =
  "<p><strong>Trigger</strong> A creature approaches within 10 feet of the poltergeist</p>\n<hr />\n<p><strong>Effect</strong> The poltergeist makes a telekinetic object Strike against the triggering creature.</p>";
const SLINK =
  "<p><strong>Trigger</strong> A creature ends its movement adjacent to the viper or within the viper's space.</p>\n<hr />\n<p><strong>Effect</strong> The viper Strides, Climbs, or Swims up to 10 feet (or up to the relevant Speed, if that Speed is less than 10 feet). It must end its movement adjacent to the creature.</p>";
const PETRIFYING_GLANCE =
  "<p>30 feet.</p>\n<p><strong>Trigger</strong> A creature within 30 feet that the basilisk can see starts its turn.</p>\n<hr />\n<p><strong>Effect</strong> The target must attempt a @Check[fortitude|dc:20] save. If it fails, it's @UUID[Compendium.pf2e.conditionitems.Item.Slowed]{Slowed 1} for 1 minute as its body slowly stiffens.</p>";

describe("proximity triggers wired (#1344)", () => {
  const PROXIMITY = ["proximityApproach", "proximityEndTurn", "proximityStartTurn"];
  it("the three kinds are wired and in the registry vocabulary", () => {
    for (const t of PROXIMITY) {
      expect(WIRED_TRIGGERS).toContain(t);
      expect(REACTION_TRIGGERS).toContain(t);
    }
  });
  it("Biting Snakes is executable with the snake fangs limb", () => {
    const c = classifyReactionItem(reaction("Biting Snakes", BITING_SNAKES));
    expect(c.executable).toBe(true);
    expect(c.trigger.kind).toBe("proximityEndTurn");
    expect(c.effect).toEqual({ shape: "counterStrike", params: { limb: "snake fangs", penalty: null, onHitRetroactivePenalty: null } });
  });
  it("Telekinetic Defense is executable with the telekinetic object limb", () => {
    const c = classifyReactionItem(reaction("Telekinetic Defense", TELEKINETIC_DEFENSE));
    expect(c.executable).toBe(true);
    expect(c.trigger.kind).toBe("proximityApproach");
    expect(c.effect.params.limb).toBe("telekinetic object");
  });
  it("Slink stays not offered; Petrifying Glance is an executable saveCondition (#1646)", () => {
    expect(classifyReactionItem(reaction("Slink", SLINK)).executable).toBe(false);
    expect(classifyReactionItem(reaction("Petrifying Glance", PETRIFYING_GLANCE))).toMatchObject({
      executable: true,
      effect: { shape: "saveCondition" },
    });
  });
  it("an effect with a second action after the Strike stays null (all-or-nothing)", () => {
    const html = "<p><strong>Trigger</strong> A creature ends its turn adjacent to the medusa.</p>\n<hr />\n<p><strong>Effect</strong> The medusa makes a Strike against the creature and then Strides.</p>";
    expect(parseReactionEffect(reaction("X", html), { kind: "proximityEndTurn", params: { adjacent: true } })).toBeNull();
  });
});

// #1402: the seven after-the-event reactions, reviewed overrides over the REAL
// pf2e 8.7.2 text (tests/fixtures/npc-other-reaction-audit.json afterEventReactions).
const afterEvent = JSON.parse(readFileSync(new URL("./fixtures/npc-other-reaction-audit.json", import.meta.url), "utf8")).afterEventReactions.rows;
const real = (reaction, creature) => {
  const row = afterEvent.find((r) => r.reaction === reaction && r.creature === creature);
  if (!row) throw new Error(`no fixture row ${creature}: ${reaction}`);
  return row.html;
};
const TAIL_RETRO = { type: "circumstance", value: -2, target: "triggeringRoll" };
const TAIL_TRIGGER = { kind: "actionInReach", params: { limb: "tail", strike: true, skillCheck: true, attackActionOnly: false } };

// [reaction, creature, expected trigger, expected effect, [word to change, replacement]]
const AFTER_EVENT_CASES = [
  [
    "Retaliating Strike",
    "Carnivorous Blob",
    { kind: "reactorDamaged", params: { minDistanceFeet: null } },
    { shape: "counterStrike", params: { limb: "pseudopod", penalty: null, onHitRetroactivePenalty: null, riders: { targetSource: "damager" } } },
    ["pseudopod Strike", "pseudopod Hit"],
  ],
  [
    "Vengeful Throw",
    "Sedacthy Marauder",
    { kind: "reactorDamaged", params: { minDistanceFeet: 20 } },
    {
      shape: "counterStrike",
      params: {
        limb: "spear",
        penalty: null,
        onHitRetroactivePenalty: null,
        riders: { targetSource: "damager", requireSourceMinFeet: 20, noRangePenalty: true, noRangePenaltyThroughIncrement: 2, ranged: true },
      },
    },
    ["ranged spear Strike", "melee spear Strike"],
  ],
  [
    "Wrappings Lash",
    "Morrigna",
    { kind: "actionInReach", params: { limb: "web wrappings", strike: true, skillCheck: true, attackActionOnly: false } },
    { shape: "counterStrike", params: { limb: "web wrappings", penalty: null, onHitRetroactivePenalty: null, riders: { disruptOnCrit: true } } },
    ["is disrupted", "is ignored"],
  ],
  [
    "Tail Lash",
    "River Drake",
    TAIL_TRIGGER,
    { shape: "counterStrike", params: { limb: "tail", penalty: null, onHitRetroactivePenalty: TAIL_RETRO } },
    ["attempts to Strike", "attempts to Stab"],
  ],
  [
    "Tail Lash",
    "Demonic Ocean Drake",
    TAIL_TRIGGER,
    { shape: "counterStrike", params: { limb: "tail", penalty: null, onHitRetroactivePenalty: TAIL_RETRO } },
    ["attempts to Strike", "attempts to Stab"],
  ],
  [
    "Tail Lash",
    "Ahrkinos (3-4)",
    TAIL_TRIGGER,
    { shape: "counterStrike", params: { limb: "tail", penalty: null, onHitRetroactivePenalty: TAIL_RETRO } },
    ["If he hits", "If he lands"],
  ],
  [
    "Tail Lash",
    "Enraged Bun the Black",
    TAIL_TRIGGER,
    { shape: "counterStrike", params: { limb: "tail", penalty: null, onHitRetroactivePenalty: TAIL_RETRO } },
    ["If it hits", "If it lands"],
  ],
  [
    "Tail Lash",
    "Venexus's Chosen",
    TAIL_TRIGGER,
    { shape: "counterStrike", params: { limb: "tail", penalty: null, onHitRetroactivePenalty: TAIL_RETRO } },
    ["with their tail", "with their fist"],
  ],
  [
    "Tail Lash",
    "Bog Dragon (Adult)",
    { kind: "actionInReach", params: { limb: "tail", strike: true, skillCheck: true, attackActionOnly: true } },
    { shape: "counterStrike", params: { limb: "tail", penalty: -2, onHitRetroactivePenalty: TAIL_RETRO } },
    ["If the Strike hits", "If the Strike lands"],
  ],
  [
    "Quill Thrust",
    "Peluda",
    { kind: "attackedInReach", params: { limb: null, melee: true, targetsReactor: true, rangeFeet: 10 } },
    { shape: "counterStrike", params: { limb: "quill", penalty: null, onHitRetroactivePenalty: null, riders: { shiftFirst: true, noMap: true } } },
    ["shifts their position", "holds their position"],
  ],
  [
    "Boiling Blood",
    "Cinder Dragon (Adult)",
    { kind: "reactorHit", params: { crit: true, melee: true, seen: false } },
    { shape: "saveDamage", params: { save: "reflex", damageType: "fire", holyWorse: false } },
    ["spills onto", "drips onto"],
  ],
  [
    "Hell's Sting",
    "Diabolic Dragon (Adult)",
    { kind: "reactorHit", params: { crit: true, melee: true, seen: false } },
    { shape: "saveDamage", params: { save: "will", damageType: "mental", holyWorse: true } },
    ["one degree of success worse", "two degrees of success worse"],
  ],
];

describe("#1402 after-the-event overrides (real 8.7.2 text)", () => {
  it("reactorDamaged is wired and saveDamage is executable", () => {
    expect(WIRED_TRIGGERS).toContain("reactorDamaged");
    expect(EXECUTABLE_SHAPES).toContain("saveDamage");
    expect(REACTION_TRIGGERS).toContain("reactorDamaged");
  });

  for (const [name, creature, trigger, effect, [from, to]] of AFTER_EVENT_CASES) {
    describe(`${name} (${creature})`, () => {
      const html = real(name, creature);
      it("is classified by a reviewed override to the expected trigger and effect, and is executable", () => {
        const item = reaction(name, html);
        expect(findReactionOverride(item)).not.toBeNull();
        const c = classifyReactionItem(item);
        expect(c.override).toBe(true);
        expect(c.trigger).toEqual(trigger);
        expect(c.effect).toEqual(effect);
        expect(c.executable).toBe(true);
      });
      it("a one-word change in the pinned text disables the override and the item is not offered", () => {
        expect(html).toContain(from);
        const item = reaction(name, html.replace(from, to));
        expect(findReactionOverride(item)).toBeNull();
        expect(classifyReactionItem(item).executable).toBe(false);
      });
    });
  }

  it("the Black Dragon Tail Lash wording is still parsed by the grammar, not an override", () => {
    const item = reaction("Tail Lash", real("Tail Lash", "Black Dragon (Adult)"));
    expect(findReactionOverride(item)).toBeNull();
    expect(classifyReactionItem(item)).toMatchObject({ executable: true, override: false });
  });

  it("buildDerivedReactionDefs copies riders onto the def (null when the effect has none)", () => {
    const peluda = reaction("Quill Thrust", real("Quill Thrust", "Peluda"));
    const drake = reaction("Tail Lash", real("Tail Lash", "River Drake"));
    const vengeful = reaction("Vengeful Throw", real("Vengeful Throw", "Sedacthy Marauder"));
    const [dPeluda, dDrake, dVengeful] = buildDerivedReactionDefs({ items: [peluda, drake, vengeful] });
    expect(dPeluda).toMatchObject({ limb: "quill", triggers: ["attackedInReach"], riders: { shiftFirst: true, noMap: true } });
    expect(dDrake.riders).toBeNull();
    expect(dDrake.retroactivePenalty).toEqual(TAIL_RETRO);
    expect(dVengeful).toMatchObject({ limb: "spear", triggers: ["reactorDamaged"], triggerParams: { minDistanceFeet: 20 } });
    expect(dVengeful.riders.requireSourceMinFeet).toBe(20);
  });

  it("buildDerivedReactionDefs gives the save-damage defs their shape and params", () => {
    const boiling = reaction("Boiling Blood", real("Boiling Blood", "Cinder Dragon (Adult)"));
    const sting = reaction("Hell's Sting", real("Hell's Sting", "Diabolic Dragon (Adult)"));
    const [dBoiling, dSting] = buildDerivedReactionDefs({ items: [boiling, sting] });
    expect(dBoiling).toMatchObject({ shape: "saveDamage", triggers: ["reactorHit"], triggerParams: { crit: true, melee: true }, saveDamage: { save: "reflex", damageType: "fire", holyWorse: false } });
    expect(dSting).toMatchObject({ shape: "saveDamage", saveDamage: { save: "will", damageType: "mental", holyWorse: true } });
    expect(dBoiling.itemId).toBe(boiling.id);
  });

  it("a counterStrike def carries no saveDamage shape", () => {
    const [d] = buildDerivedReactionDefs({ items: [reaction("Tail Lash", real("Tail Lash", "River Drake"))] });
    expect(d.shape).toBeUndefined();
    expect(d.saveDamage).toBeUndefined();
  });
});

// #1893: Savage (five creatures, four texts) and Tear Flesh strike a creature they hold that critically
// fails an Escape. Over the REAL pf2e 8.7.2 items (tests/fixtures/npc-skill-reactions-slice.json).
describe("#1893 escapeCritFail: Savage and Tear Flesh over the real items", () => {
  const slice = JSON.parse(readFileSync(new URL("./fixtures/npc-skill-reactions-slice.json", import.meta.url), "utf8"));
  const asItem = (r, html) => ({ id: `e-${r.descriptionHash}`, name: r.name, type: "action", system: { ...r.system, description: { value: html ?? r.system.description.value } } });
  const pinned = [
    ["16d859475a3952", "Savage", "stinger", ["grabbed"]], // Barbtongued Wyvern, Bloom Wyvern
    ["1898de4b39047a", "Savage", "stinger", ["grabbed"]], // Minognos-Ushad
    ["180ba67c3b8ed1", "Savage", "stinger", ["grabbed", "restrained"]], // Wyvern: "Grabbed or Restrained"
    ["049e55f869d466", "Savage", "stinger", ["grabbed"]], // Bloodwing
    ["198c6539078429", "Tear Flesh", "claw", ["grabbed"]], // Barnacle Ghoul
  ];
  const real = (hash) => slice.find((r) => r.descriptionHash === hash && r.system.actionType.value === "reaction");

  it("escapeCritFail is a wired trigger the registry knows", () => {
    expect(WIRED_TRIGGERS).toContain("escapeCritFail");
    expect(REACTION_TRIGGERS).toContain("escapeCritFail");
  });

  it.each(pinned)("%s (%s) classifies as an executable counterStrike on escapeCritFail with limb %s and conditions %j", (hash, name, limb, conditions) => {
    const r = real(hash);
    expect(r?.name).toBe(name);
    expect(classifyReactionItem(asItem(r))).toMatchObject({
      trigger: { kind: "escapeCritFail", params: { limb, conditions } },
      effect: { shape: "counterStrike", params: { limb, penalty: null, onHitRetroactivePenalty: null } },
      executable: true,
      override: true,
    });
  });

  it.each(pinned)("%s: a one-word change to the text turns the entry off (descriptionHash pin)", (hash) => {
    const r = real(hash);
    const edited = classifyReactionItem(asItem(r, r.system.description.value.replace("critically fails", "fails")));
    expect(edited).toMatchObject({ executable: false, override: false });
  });

  it("the other items named Savage (the shark and megalodon Savage actions, not reactions) get no override", () => {
    const others = slice.filter((r) => r.name === "Savage" && r.system.actionType.value !== "reaction");
    expect(others.length).toBeGreaterThanOrEqual(3);
    for (const r of others) expect(findReactionOverride(asItem(r)), r.descriptionHash).toBeNull();
  });

  it("the derived def carries the limb, the trigger params and its item id", () => {
    const items = pinned.map(([hash]) => asItem(real(hash)));
    const defs = buildDerivedReactionDefs({ items });
    expect(defs.map((d) => [d.triggers[0], d.limb, d.triggerParams.conditions])).toEqual(pinned.map(([, , limb, conditions]) => ["escapeCritFail", limb, conditions]));
    expect(defs.map((d) => d.itemId)).toEqual(items.map((i) => i.id));
  });

  it("every override element for them is hash-pinned and names its reviewed substring", () => {
    for (const key of ["savage", "tear flesh"]) {
      for (const el of [].concat(NPC_REACTION_OVERRIDES.get(key))) {
        expect(el.descriptionHash, key).toMatch(/^[0-9a-f]{14}$/);
        expect(el.verifiedAgainstSubstring.length).toBeGreaterThan(0);
      }
    }
    expect([].concat(NPC_REACTION_OVERRIDES.get("savage")).map((e) => e.descriptionHash).sort()).toEqual(["049e55f869d466", "16d859475a3952", "180ba67c3b8ed1", "1898de4b39047a"]);
  });
});

// #1898: Opportune Dodge (Daemonic Rumormonger). The item is the real, unedited pf2e 8.7.2 item
// (tests/fixtures/npc-move-multi-strike-8.7.2.json): type "action", actionType "reaction", an HTML description.
describe("#1898 Opportune Dodge: a hash-pinned strideStrike override", () => {
  const entry = JSON.parse(readFileSync(new URL("./fixtures/npc-move-multi-strike-8.7.2.json", import.meta.url), "utf8")).entries.find((e) => e.name === "Opportune Dodge");
  const dodge = (html) => ({ id: "od1", name: "Opportune Dodge", type: entry.item.type, system: { ...structuredClone(entry.item.system), ...(html ? { description: { value: html } } : {}) } });

  it("the real item is an executable strideStrike on a critical failure against the reactor", () => {
    expect(EXECUTABLE_SHAPES).toContain("strideStrike");
    expect(classifyReactionItem(dodge())).toMatchObject({
      trigger: { kind: "attackedInReach", params: { limb: null, melee: false, targetsReactor: true, rangeFeet: null, critFail: true } },
      effect: { shape: "strideStrike", params: { maxFeet: 20, maxStrikes: 1, carryMap: true } },
      executable: true,
      override: true,
    });
  });
  it("the element is pinned by the description hash", () => {
    const el = [].concat(NPC_REACTION_OVERRIDES.get("opportune dodge"));
    expect(el).toHaveLength(1);
    expect(el[0].descriptionHash).toBe("14d3fa01f676c6");
  });
  it("a one-word change, or a same-named item with other text, is not offered", () => {
    const html = entry.item.system.description.value;
    for (const changed of [html.replace("up to 20 feet", "up to 30 feet"), html.replace("critically fails", "fails"), html.replace("this Strike counts", "no Strike counts")]) {
      expect(changed).not.toBe(html);
      expect(classifyReactionItem(dodge(changed)), changed).toMatchObject({ executable: false });
    }
    expect(findReactionOverride(dodge("<p>unrelated</p>"))).toBeNull();
  });
  it("its derived def carries the strideStrike params and the critFail trigger", () => {
    const defs = buildDerivedReactionDefs({ items: [dodge()] });
    expect(defs).toHaveLength(1);
    expect(defs[0]).toMatchObject({
      shape: "strideStrike",
      triggers: ["attackedInReach"],
      limb: null,
      strideStrike: { maxFeet: 20, maxStrikes: 1, carryMap: true },
      triggerParams: { critFail: true, targetsReactor: true, melee: false },
    });
  });
});
