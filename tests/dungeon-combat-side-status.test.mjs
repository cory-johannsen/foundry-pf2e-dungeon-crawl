import { describe, it, expect } from "vitest";
import { combatSideStatus } from "../scripts/dungeon-combat.mjs";

function makeCombatant({
  disposition,
  isDefeated = false,
  actorType = "character",
  conditions = [],
} = {}) {
  return {
    isDefeated,
    token: { disposition },
    actor: { type: actorType, conditions: conditions.map((slug) => ({ slug })) },
  };
}

describe("combatSideStatus", () => {
  it("both false while the fight is still going (everyone up)", () => {
    const combat = {
      combatants: [
        makeCombatant({ disposition: -1 }),
        makeCombatant({ disposition: 1 }),
      ],
    };
    expect(combatSideStatus(combat)).toEqual({
      hostilesDefeated: false,
      partyDefeated: false,
    });
  });

  it("hostilesDefeated is true once every hostile combatant is isDefeated (unchanged behavior)", () => {
    const combat = {
      combatants: [
        makeCombatant({ disposition: -1, isDefeated: true }),
        makeCombatant({ disposition: -1, isDefeated: true }),
        makeCombatant({ disposition: 1 }),
      ],
    };
    const result = combatSideStatus(combat);
    expect(result.hostilesDefeated).toBe(true);
    expect(result.partyDefeated).toBe(false);
  });

  it("partyDefeated is true once every party combatant is isDefeated (unchanged behavior, no conditions involved)", () => {
    const combat = {
      combatants: [
        makeCombatant({ disposition: -1 }),
        makeCombatant({ disposition: 1, isDefeated: true }),
        makeCombatant({ disposition: 1, isDefeated: true }),
      ],
    };
    expect(combatSideStatus(combat).partyDefeated).toBe(true);
  });

  it("#580: partyDefeated is true once every party PC is dying/unconscious, even though none are isDefeated", () => {
    const combat = {
      combatants: [
        makeCombatant({ disposition: -1 }),
        makeCombatant({ disposition: 1, conditions: ["dying", "unconscious"] }),
        makeCombatant({ disposition: 1, conditions: ["unconscious"] }),
      ],
    };
    expect(combatSideStatus(combat).partyDefeated).toBe(true);
  });

  it("#580: partyDefeated stays false when at least one party PC is still conscious (could still stabilize the rest)", () => {
    const combat = {
      combatants: [
        makeCombatant({ disposition: -1 }),
        makeCombatant({ disposition: 1, conditions: ["dying", "unconscious"] }),
        makeCombatant({ disposition: 1, conditions: [] }), // conscious
      ],
    };
    expect(combatSideStatus(combat).partyDefeated).toBe(false);
  });

  it("#580: a merely-unconscious, non-character party ally does not count as incapacitated -- only a real character's dying/unconscious condition does", () => {
    const combat = {
      combatants: [
        makeCombatant({ disposition: -1 }),
        makeCombatant({ disposition: 1, conditions: ["dying", "unconscious"] }),
        makeCombatant({
          disposition: 1,
          actorType: "npc", // a summoned ally, not a PF2e "character"
          conditions: ["unconscious"],
        }),
      ],
    };
    // The ally isn't isDefeated and isDownedCharacter doesn't apply to it
    // (not a "character") -- so the party is NOT yet all-incapacitated.
    expect(combatSideStatus(combat).partyDefeated).toBe(false);
  });

  it("stays false for an empty side (no hostiles, or no party, in this combat) -- unchanged behavior", () => {
    const partyOnly = { combatants: [makeCombatant({ disposition: 1, isDefeated: true })] };
    expect(combatSideStatus(partyOnly)).toEqual({ hostilesDefeated: false, partyDefeated: true });

    const hostileOnly = { combatants: [makeCombatant({ disposition: -1, isDefeated: true })] };
    expect(combatSideStatus(hostileOnly)).toEqual({ hostilesDefeated: true, partyDefeated: false });
  });
});

// ---- #1443: allied-force creatures never keep the party from being defeated ----
describe("combatSideStatus with an allied force (#1443)", () => {
  const alliedTable = () => ({
    party: { hostility: "players", hostileTo: [] },
    g: { hostility: "players", hostileTo: [], allied: true, flipped: { tg: -1 } },
    h: { hostility: "players", hostileTo: [] },
  });
  const withTable = (combatants, table = alliedTable()) => ({
    combatants,
    getFlag: (m, k) => (k === "forces" ? table : undefined),
  });
  const ally = (over = {}) => {
    const c = makeCombatant({ disposition: 1, actorType: "npc", ...over });
    c.token.id = "tg";
    return c;
  };

  it("all party characters down with a standing allied creature is still partyDefeated", () => {
    const combat = withTable([
      makeCombatant({ disposition: -1 }),
      makeCombatant({ disposition: 1, isDefeated: true }),
      ally(),
    ]);
    expect(combatSideStatus(combat).partyDefeated).toBe(true);
  });

  it("all hostiles down with an allied creature standing is hostilesDefeated", () => {
    const combat = withTable([
      makeCombatant({ disposition: -1, isDefeated: true }),
      makeCombatant({ disposition: 1 }),
      ally(),
    ]);
    const r = combatSideStatus(combat);
    expect(r.hostilesDefeated).toBe(true);
    expect(r.partyDefeated).toBe(false);
  });

  it("a downed allied creature does not defeat the party while a character is up", () => {
    const combat = withTable([
      makeCombatant({ disposition: -1 }),
      makeCombatant({ disposition: 1 }),
      ally({ isDefeated: true }),
    ]);
    expect(combatSideStatus(combat).partyDefeated).toBe(false);
  });

  it("a non-allied friendly NPC still counts toward the party side", () => {
    const combat = withTable([
      makeCombatant({ disposition: -1 }),
      makeCombatant({ disposition: 1, isDefeated: true }),
      makeCombatant({ disposition: 1, actorType: "npc" }),
    ]);
    expect(combatSideStatus(combat).partyDefeated).toBe(false);
  });

  it("a combat with a table but no allied force behaves as before", () => {
    const plain = { party: { hostility: "players", hostileTo: [] }, h: { hostility: "players", hostileTo: [] } };
    const combat = withTable(
      [makeCombatant({ disposition: -1 }), makeCombatant({ disposition: 1, isDefeated: true })],
      plain,
    );
    expect(combatSideStatus(combat).partyDefeated).toBe(true);
  });
});
