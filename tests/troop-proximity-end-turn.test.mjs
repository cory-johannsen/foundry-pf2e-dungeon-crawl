// #4441 (found by the ops-verifier, live 0.134.824): the Long-horned Bison's Toss (proximityEndTurn, a horn-reach reaction) was never offered when a
// troop ended its turn with only a LATER segment inside the horn's reach. collectProximityReactionOptions measured the gate from the nearest segment
// (PR 3b) but then handed strikeReactionAt the subject's PRIMARY token, so the horn's own reach test used the lead segment. The fixture is the REAL
// Toss item (tests/fixtures/bison-toss-real.json); the troop has the live shape (troop trait, `tokens` repeating the own token then each segment).
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { collectProximityReactionOptions, findReactiveStrikeOpportunities } from "../scripts/dungeon-combat.mjs";

const REAL = JSON.parse(readFileSync(new URL("./fixtures/bison-toss-real.json", import.meta.url), "utf8"));
const GRID = 100;
const FT = 5;
let seq = 0;

const tossItem = () => ({ id: `toss${++seq}`, type: "action", name: "Toss", system: { actionType: { value: "reaction" }, rules: [], traits: structuredClone(REAL.longHorned.toss.system.traits), description: { value: REAL.longHorned.toss.system.description.value } } });
const horn = (reachFt) => ({ type: "strike", ready: true, slug: "horn", label: "horn", traits: [{ name: `reach-${reachFt}` }], item: { slug: "horn", isRanged: false, system: { attackEffects: { value: [] } } }, variants: [{ roll: async () => {} }] });
const token = (id, gx, gy, { w = 1, h = 1, disposition = 1, troop = false } = {}) => ({ id, x: gx * GRID, y: gy * GRID, width: w, height: h, disposition, flags: { pf2e: troop ? { troop: { id: "troop-a", linked: false } } : {} } });

function bison(id = "bison") {
  const flags = { agentControlled: true };
  return {
    id, name: id, isDefeated: false, token: token(`${id}-t`, 0, 0, { w: 2, h: 2 }), getFlag: (_m, k) => flags[k],
    actor: { id: `${id}-a`, uuid: `Actor.${id}`, type: "npc", items: [tossItem()], attributes: { shield: null }, system: { actions: [horn(10)], attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } }, saves: { fortitude: { dc: { value: 21 } } } },
  };
}

/** A two-segment troop (2x2 segments): the lead (own token) at `leadGx`, a later segment at `laterGx`; one combatant, the live `tokens` list. */
function troop({ leadGx, laterGx, live }) {
  const lead = token("seg-lead", leadGx, 0, { w: 2, h: 2, disposition: -1, troop: true });
  const later = token("seg-later", laterGx, 0, { w: 2, h: 2, disposition: -1, troop: true });
  const flags = { agentControlled: true };
  return {
    id: "troop", name: "Giant Ant Army", isDefeated: false, token: lead, tokenId: lead.id, getFlag: (_m, k) => flags[k],
    get tokens() { return [lead, lead, later]; },
    actor: { id: "troop-a", uuid: "Actor.troop", type: "npc", items: [], system: { traits: { value: live ? ["troop", "animal"] : ["troop"], size: { value: "garg" } }, attributes: { hp: { value: 120, thresholds: [{ hp: 80, segments: 3 }] } }, actions: [], movement: { speeds: { land: { value: 30 } } } } },
  };
}

function makeCombat(combatants) {
  const flags = { dungeonSlot: 1 };
  return {
    id: `c${++seq}`, round: 2, combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }), turns: combatants,
    scene: { id: "s1", grid: { size: GRID, distance: FT }, tokens: [], walls: { contents: [] } },
    getFlag: (_m, k) => (k === "reactionUsed" ? flags.reactionUsed : flags[k]), setFlag: async (_m, k, v) => { flags[k] = v; }, flags,
  };
}

beforeEach(() => {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => String(s) }, audio: { AudioHelper: { play: async () => {} } } };
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.ChatMessage = { calls: [], create: async (d) => { ChatMessage.calls.push(d); return { id: "m", ...d }; }, getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = { user: { id: "gm1", isGM: true }, users: { activeGM: { isSelf: true } }, i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k }, settings: { get: () => 0 }, messages: { contents: [] } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const collect = (combat, subject) => collectProximityReactionOptions(combat, subject, { trigger: "proximityEndTurn" }, GRID, FT);

describe.each([[false], [true]])("a troop ends its turn near a Long-horned Bison (live shape %s)", (live) => {
  // the bison is 2x2 at columns 0-1; horn reach 10 ft = 2 squares. Later segment at column 3 (one square gap), lead at column 7 (out of reach).
  it("only the later segment inside the horn's reach: Toss is offered, naming the horn", () => {
    const t = troop({ leadGx: 7, laterGx: 3, live });
    const opts = collect(makeCombat([bison(), t]), t);
    expect(opts).toHaveLength(1);
    expect(opts[0]).toMatchObject({ reactor: { id: "bison" }, def: { shape: "shoveReaction" }, ctx: { actionSlug: "horn" } });
  });
  it("baseline: every segment out of reach offers nothing", () => {
    const t = troop({ leadGx: 9, laterGx: 6, live });
    expect(collect(makeCombat([bison(), t]), t)).toEqual([]);
  });
  it("a lead segment inside reach still offers it (unchanged)", () => {
    const t = troop({ leadGx: 3, laterGx: 9, live });
    expect(collect(makeCombat([bison(), t]), t)).toHaveLength(1);
  });
});

// The same shape at the other Strike-reach tests of combat-leaves-3.mjs: a reactor's Strike reach was measured to the mover's PRIMARY token.
describe.each([[false], [true]])("Reactive Strike against a troop mover with only a later segment in reach (live shape %s)", (live) => {
  const reactor = () => {
    const flags = { agentControlled: true };
    return {
      id: "guard", name: "guard", isDefeated: false, token: token("guard-t", 0, 0, { disposition: 1 }), getFlag: (_m, k) => flags[k],
      actor: { items: [{ type: "action", system: { actionType: { value: "reaction" } }, name: "Reactive Strike" }], system: { actions: [{ type: "strike", ready: true, slug: "claw", label: "Claw", traits: [], item: { slug: "claw", isRanged: false, system: {} } }] } },
    };
  };
  it("is offered through the nearest segment", () => {
    const t = troop({ leadGx: 6, laterGx: 1, live });
    const ops = findReactiveStrikeOpportunities(makeCombat([reactor(), t]), t, GRID, FT);
    expect(ops.map((o) => o.reactor.id)).toEqual(["guard"]);
  });
  it("baseline: every segment out of reach offers nothing", () => {
    const t = troop({ leadGx: 8, laterGx: 5, live });
    expect(findReactiveStrikeOpportunities(makeCombat([reactor(), t]), t, GRID, FT)).toEqual([]);
  });
});
