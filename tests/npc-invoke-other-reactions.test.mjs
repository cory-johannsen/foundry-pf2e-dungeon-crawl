import { describe, it, expect } from "vitest";
import { REACTION_DEFS, REACTION_TRIGGERS, reactionDefById, reactionItemsFor, parseCrumbleDepthFeet } from "../scripts/npc-reactions.mjs";

// #1027: Slink (viper), Crumble (living landslide / elemental avalanche /
// stone mauler) and Overwhelming Light (shining child). The item texts below
// are the real pf2e 8.5.0 compendium descriptions (Monster Core).

const SLINK =
  "<p><strong>Trigger</strong> A creature ends its movement adjacent to the viper or within the viper's space.</p>\n<hr />\n<p><strong>Effect</strong> The viper Strides, Climbs, or Swims up to 10 feet (or up to the relevant Speed, if that Speed is less than 10 feet). It must end its movement in a location that isn't within 5 feet of a foe. This movement doesn't trigger reactions.</p>";
const crumble = (who, feet) =>
  `<p><strong>Trigger</strong> The ${who} takes damage from a hostile source while atop rock or earth</p>\n<hr />\n<p><strong>Effect</strong> The ${who} crumbles into the ground, Burrowing down ${feet} feet. This Burrowing does not trigger reactions.</p>\n<p>The ${who} can't Crumble again for [[/gmr 1d4 #Recharge Crumble]]{1d4 rounds}.</p>`;
const CRUMBLE_ASH_SKELETON =
  "<p><strong>Trigger</strong> The ash skeleton is critically hit</p>\n<hr />\n<p><strong>Effect</strong> The ash skeleton crumbles to ash, and the attack deals only normal damage</p>";
const CRUMBLE_FLOORBOARDS =
  "<p><strong>Trigger</strong> A creature walks onto any square containing the sodden floorboards.</p>\n<hr />\n<p><strong>Effect</strong> All squares with floorboards give way. Each creature in any of the marked squares must attempt a @Check[reflex|dc:18] save.</p>";
const OVERWHELMING_LIGHT =
  "<p><strong>Trigger</strong> The shining child enters an area of magical darkness or begins its turn in an area of magical darkness</p>\n<hr />\n<p><strong>Effect</strong> The shining child attempts to counteract the magical darkness (counteract rank 7, counteract modifier [[/r 1d20+23 #Counteract]]{+23}).</p>";

let itemId = 0;
const reaction = (name, html) => ({ id: `it${++itemId}`, type: "action", name, system: { actionType: { value: "reaction" }, description: { value: html } } });

describe("registry rows (#1027)", () => {
  it("Slink, Crumble and Overwhelming Light each have a row and match their item names", () => {
    for (const [id, name] of [["slink", "Slink"], ["crumble", "Crumble"], ["overwhelming-light", "Overwhelming Light"]]) {
      const def = reactionDefById(id);
      expect(def, id).toBeTruthy();
      expect(def.match.test(name)).toBe(true);
      expect(def.match.test(`Not ${name}`)).toBe(false);
      expect(typeof def.policy).toBe("function");
      expect(typeof def.priority).toBe("number");
    }
  });

  it("reactionItemsFor offers each reaction item as its registry row", () => {
    const items = [reaction("Slink", SLINK), reaction("Crumble", crumble("stone mauler", 15)), reaction("Overwhelming Light", OVERWHELMING_LIGHT)];
    expect(reactionItemsFor({ items }).map((f) => f.def.id).sort()).toEqual(["crumble", "overwhelming-light", "slink"]);
  });

  it("uses only trigger names in the registry vocabulary", () => {
    for (const id of ["slink", "crumble", "overwhelming-light"]) {
      for (const t of reactionDefById(id).triggers) expect(REACTION_TRIGGERS, `${id}:${t}`).toContain(t);
    }
  });

  it("Slink answers the creature-ended-movement-adjacent trigger (#1344's proximityEndTurn)", () => {
    const def = reactionDefById("slink");
    expect(def.triggers).toEqual(["proximityEndTurn"]);
    expect(def.kind).toBe("escapeMove");
    expect(def.move).toMatchObject({ maxFeet: 10, modes: ["land", "climb", "swim"], suppressReactions: true, endsFoeFreeFeet: 5 });
  });

  it("Crumble answers damage taken atop rock/earth and Overwhelming Light answers magical darkness", () => {
    expect(reactionDefById("crumble")).toMatchObject({ triggers: ["damagedAtopTerrain"], kind: "burrowAway" });
    expect(reactionDefById("overwhelming-light")).toMatchObject({ triggers: ["enteredOrBeganInDarkness"], kind: "counteractEffect", counteract: { rank: 7, modifier: 23 } });
  });

  it("Fast Swallow deliberately has no row (Swallow Whole is not modeled)", () => {
    expect(REACTION_DEFS.find((d) => d.id === "fast-swallow" || d.match.test("Fast Swallow"))).toBeUndefined();
  });
});

describe("parseCrumbleDepthFeet (#1027)", () => {
  it("reads each creature's own burrow depth from the item text", () => {
    expect(parseCrumbleDepthFeet(reaction("Crumble", crumble("living landslide", 10)))).toBe(10);
    expect(parseCrumbleDepthFeet(reaction("Crumble", crumble("stone mauler", 15)))).toBe(15);
    expect(parseCrumbleDepthFeet(reaction("Crumble", crumble("elemental avalanche", 20)))).toBe(20);
  });
  it("is null for a same-named item that is not the burrowing reaction", () => {
    expect(parseCrumbleDepthFeet(reaction("Crumble", CRUMBLE_ASH_SKELETON))).toBeNull();
    expect(parseCrumbleDepthFeet(reaction("Crumble", CRUMBLE_FLOORBOARDS))).toBeNull();
    expect(parseCrumbleDepthFeet(reaction("Crumble", ""))).toBeNull();
    expect(parseCrumbleDepthFeet(null)).toBeNull();
  });
});
