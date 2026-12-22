/**
 * #3391: Channel Elements is how the kinetic aura comes back after an overflow impulse (Rage of Elements: using an impulse with the
 * overflow trait deactivates the aura; Channel Elements "activates your kinetic aura, and as a part of this action you can use a
 * 1-action Elemental Blast"). The unlock check counted only the shaped impulses (Clear as Air...), so with Clear as Air still running
 * (its effect lasts to the end of the next turn) the next round offered nothing, though Elemental Blast needs the aura too.
 * Fixtures: the compendium and the live blast-config shapes (tests/helpers/elemental-blast-fixture.mjs).
 */
import { describe, it, expect, afterEach } from "vitest";
import { computeKineticAuraEntries } from "../scripts/dungeon-combat.mjs";
import { blastUnlockEntries } from "../scripts/elemental-blast.mjs";
import { kineticist, liveConfig, schemaConfig, foe, turn, slugItem } from "./helpers/elemental-blast-fixture.mjs";

afterEach(() => { delete globalThis.game; });

const channel = { ...slugItem("channel-elements", "action"), id: "ce1", system: { slug: "channel-elements", actions: { value: 1 } } };
const withChannel = (actor) => {
  actor.itemTypes.action = [...actor.itemTypes.action, channel];
  return actor;
};
const installBlast = (configs) => {
  globalThis.game = {
    pf2e: {
      ElementalBlast: class {
        constructor(actor) {
          this.actor = actor;
          this.item = { id: "eb1", slug: "elemental-blast", system: { traits: { value: ["attack", "impulse", "kineticist", "primal"] } } };
          this.configs = configs;
        }
      },
    },
  };
};

describe("Channel Elements counts Elemental Blast as something it unlocks (#3391)", () => {
  for (const [shape, config] of [["live", liveConfig()], ["compendium", schemaConfig()]]) {
    it(`offered with the aura down and a ${shape}-shaped ready blast config against an enemy in range`, () => {
      installBlast([config]);
      const out = computeKineticAuraEntries(withChannel(kineticist({ aura: false })), [foe()], turn(3), 5);
      expect(out.map((e) => e.slug)).toEqual(["channel-elements"]);
    });
  }
  it("not offered when no enemy is in range of any blast", () => {
    installBlast([liveConfig()]);
    const out = computeKineticAuraEntries(withChannel(kineticist({ aura: false })), [foe({ distanceFeet: 500, distanceSquares: 100 })], turn(3), 5);
    expect(out).toEqual([]);
  });
  it("not offered with no ready blast config", () => {
    installBlast([liveConfig({ ready: false })]);
    expect(computeKineticAuraEntries(withChannel(kineticist({ aura: false })), [foe()], turn(3), 5)).toEqual([]);
  });
  it("not offered with the aura already up", () => {
    installBlast([liveConfig()]);
    expect(computeKineticAuraEntries(withChannel(kineticist({ aura: true })), [foe()], turn(3), 5)).toEqual([]);
  });
  it("not offered when Channel Elements ran this round", () => {
    installBlast([liveConfig()]);
    const actor = withChannel(kineticist({ aura: false }));
    actor.getFlag = (scope, key) => (key === "auraChannelRound" ? 2 : undefined);
    expect(computeKineticAuraEntries(actor, [foe()], turn(3), 5)).toEqual([]);
  });
  it("not offered when the action left after Channel Elements cannot pay for a blast", () => {
    installBlast([liveConfig()]);
    expect(computeKineticAuraEntries(withChannel(kineticist({ aura: false })), [foe()], turn(1), 5)).toEqual([]);
  });
});

describe("blastUnlockEntries", () => {
  it("returns the blast entries as if the aura were up, each carrying the auraActive requirement", () => {
    installBlast([liveConfig()]);
    const out = blastUnlockEntries(kineticist({ aura: false }), [foe()], turn(2), 5);
    expect(out.length).toBeGreaterThan(0);
    for (const e of out) expect(e.requires).toEqual([{ type: "auraActive" }]);
  });
  it("is empty (never throws) with no system class", () => {
    expect(blastUnlockEntries(kineticist({ aura: false }), [foe()], turn(2), 5)).toEqual([]);
  });
});
