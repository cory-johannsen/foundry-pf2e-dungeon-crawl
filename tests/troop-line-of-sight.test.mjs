// #4534: line of SIGHT from any troop segment (Troop Defenses, NPC Core p.231: measure line of sight, cover and flanking from any segment). The #4441
// conversions fixed the DISTANCE; the sight tests still ran between the two PRIMARY tokens, so a troop whose lead is behind a wall while a later segment
// has a clear line was treated as unseen. Layout (grid 100): a reactor at cell (0,0); a vertical wall on the x=100 edge of row 0 only blocks (0,0)->(1,0);
// the troop's lead (own token, 2x2) has its top-left cell at (1,0): BLOCKED; a later segment (2x2) at (0,1): CLEAR. Troop shape live: `tokens` repeats the own token
// then each segment, one base actor id in flags.pf2e.troop.id, troop trait in an Array / ["troop", ...].
import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { findReactiveStrikeOpportunities, collectProximityReactionOptions } from "../scripts/dungeon-combat.mjs";
import { combatantsSee, runManeuverCheck } from "../scripts/combat-leaves.mjs";

const G = 100;
const WALL = { move: 20, door: 0, ds: 0, c: [G, 0, G, G] };
const token = (id, gx, gy, { w = 1, h = 1, disposition = 1, troop = false } = {}) => ({ id, x: gx * G, y: gy * G, width: w, height: h, disposition, flags: { pf2e: troop ? { troop: { id: "base-troop", linked: false } } : {} } });

function troop({ live, leadCell = [1, 0], laterCell = [0, 1], seesOnly = null }) {
  const lead = token("seg-lead", leadCell[0], leadCell[1], { w: 2, h: 2, disposition: -1, troop: true });
  const later = token("seg-later", laterCell[0], laterCell[1], { w: 2, h: 2, disposition: -1, troop: true });
  const flags = { agentControlled: true };
  return {
    id: "troop", name: "Giant Ant Army", isDefeated: false, token: lead, getFlag: (_m, k) => flags[k],
    get tokens() { return seesOnly === "lead" ? [lead] : [lead, lead, later]; },
    actor: { id: "base-troop", uuid: "Actor.troop", type: "npc", system: { traits: { value: live ? ["troop", "animal"] : ["troop"] }, attributes: { hp: { value: 120, thresholds: [{ hp: 80, segments: 3 }] } }, actions: [], movement: { speeds: { land: { value: 30 } } } } },
  };
}

function reactor() {
  const flags = { agentControlled: true };
  return {
    id: "guard", name: "guard", isDefeated: false, token: token("guard-t", 0, 0, { disposition: 1 }), getFlag: (_m, k) => flags[k],
    actor: { items: [{ type: "action", system: { actionType: { value: "reaction" } }, name: "Reactive Strike" }], system: { actions: [{ type: "strike", ready: true, slug: "claw", label: "Claw", traits: [], item: { slug: "claw", isRanged: false, system: {} } }] } },
  };
}

function board(combatants, { wall = true } = {}) {
  const flags = { dungeonSlot: 1 };
  return {
    id: "c1", round: 2, combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }), turns: combatants,
    scene: { id: "s1", grid: { size: G, distance: 5 }, tokens: [], walls: { contents: wall ? [WALL] : [] } },
    getFlag: (_m, k) => (k === "reactionUsed" ? flags.reactionUsed : flags[k]), setFlag: async (_m, k, v) => { flags[k] = v; }, flags,
  };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe.each([[false], [true]])("a troop whose lead is behind a wall and whose later segment sees clearly (live shape %s)", (live) => {
  it("combatantsSee: true from any segment, false when every segment is blocked", () => {
    const g = reactor();
    const t = troop({ live });
    expect(combatantsSee(board([g, t]), g, t)).toBe(true);
    expect(combatantsSee(board([g, t]), t, g)).toBe(true);
    expect(combatantsSee(board([g, troop({ live, seesOnly: "lead" })]), g, troop({ live, seesOnly: "lead" }))).toBe(false);
  });
  it("Reactive Strike is offered through the later segment's clear line", () => {
    const g = reactor();
    const t = troop({ live });
    expect(findReactiveStrikeOpportunities(board([g, t]), t, G, 5).map((o) => o.reactor.id)).toEqual(["guard"]);
  });
  it("baseline: when only the walled lead exists, nothing is offered", () => {
    const g = reactor();
    const t = troop({ live, seesOnly: "lead" });
    expect(findReactiveStrikeOpportunities(board([g, t]), t, G, 5)).toEqual([]);
  });
});

describe("scan guard: no raw hasLineOfSight between two combatants' primary tokens remains", () => {
  // `hasLineOfSight(combat, X.token, Y.token)` (and the injected core./deps. forms) tests the PRIMARY tokens: a troop is seen through `combatantsSee`/`anySegmentSees`.
  // Allowed: a call with a non-combatant argument (a position, a cell, an object token) and the helper's own definition. trick-shot.mjs:111 aims at a scene OBJECT (a
  // cover/prop token, not a combatant; the caster is a character), so it stays on tokens.
  const ALLOWED = new Set(["trick-shot.mjs"]);
  const dir = new URL("../scripts/", import.meta.url);
  const RAW = /\b(?:core\.|deps\.)?hasLineOfSight\(\s*[\w.?]+,\s*[\w.?]+\.token,\s*[\w.?]+\.token\s*\)/g;
  it("lists no raw combatant-to-combatant call", () => {
    const hits = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".mjs") && !ALLOWED.has(n))) {
      readFileSync(new URL(f, dir), "utf8").split("\n").forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return;
        const m = line.match(RAW);
        if (m) hits.push(`${f}:${i + 1}: ${m[0]}`);
      });
    }
    expect(hits).toEqual([]);
  });
});

describe("Word of Advice orders allies by the nearest segment's distance to their foe (#4534, word-of-advice.mjs ~152)", () => {
  it("a troop ally whose LEAD is far from the foe but a later segment is next to it ranks before a nearer plain ally", async () => {
    const { wordSetup, realCore } = await import("./helpers/word-of-advice-fixture.mjs");
    const { validateWordTable, wordAllies, setWordTable, wordEntryFor } = await import("../scripts/word-of-advice.mjs");
    const table = validateWordTable(JSON.parse(readFileSync(new URL("../data/npc-word-of-advice.json", import.meta.url), "utf8"))).entries;
    setWordTable(table);
    const s = wordSetup({ tier: "young", allies: [{ id: "plain", gx: 3 }, { id: "troopy", gx: 3 }], foes: [{ id: "foe", gx: 4 }] });
    const troopy = s.allies.find((c) => c.id === "troopy");
    const lead = { ...troopy.token, id: "t-lead", x: 12 * G, width: 2, height: 2, flags: { pf2e: { troop: { id: "base-troop", linked: false } } } };
    const near = { ...troopy.token, id: "t-near", x: 3 * G, width: 2, height: 2, flags: { pf2e: { troop: { id: "base-troop", linked: false } } } };
    troopy.token = lead;
    Object.defineProperty(troopy, "tokens", { get: () => [lead, lead, near], configurable: true });
    troopy.actor.system.traits = { ...troopy.actor.system.traits, value: ["troop"] };
    // the plain ally sits at gx 3 too, but 1 row off so the troop's later segment is the nearer to the foe at gx 4
    s.allies.find((c) => c.id === "plain").token.y = 2 * G;
    const order = wordAllies(s.combat, s.dragon, wordEntryFor(s.item, table), realCore(s).core).map((c) => c.id);
    expect(order[0]).toBe("troopy");
  });
});

describe.each([[false], [true]])("a troop's maneuver is made by the segment nearest the target (#4534, runManeuverCheck; live shape %s)", (live) => {
  it("Disarm: the acting actor and the target token are the nearest segments, not the lead's", async () => {
    const seen = [];
    globalThis.game = { pf2e: { actions: { disarm: (args) => { seen.push(args); args.callback({ outcome: "success" }); } } } };
    const t = troop({ live, leadCell: [6, 0], laterCell: [1, 0] });
    const leadActor = { ...t.actor, name: "lead-actor" };
    const nearActor = { ...t.actor, name: "near-actor" };
    t.token.actor = leadActor;
    const near = t.tokens[2];
    near.actor = nearActor;
    t.actor = leadActor;
    t.combat = { scene: { grid: { size: G, distance: 5 } } };
    const hob = { id: "hob", token: token("hob-t", 3, 0, { w: 1, h: 1, disposition: 1 }), actor: { name: "hob" } };
    const outcome = await runManeuverCheck("disarm", t, hob, { dc: 15 });
    expect(outcome).toBe("success");
    expect(seen[0].actors).toEqual([nearActor]);
    expect(seen[0].target().token.id).toBe("hob-t");
  });
  it("a non-troop combatant is unchanged: its own actor and the target's own token", async () => {
    const seen = [];
    globalThis.game = { pf2e: { actions: { disarm: (args) => { seen.push(args); args.callback({ outcome: "failure" }); } } } };
    const me = { id: "me", token: token("me-t", 0, 0), actor: { name: "me" }, combat: { scene: { grid: { size: G, distance: 5 } } } };
    const foe = { id: "foe", token: token("foe-t", 1, 0), actor: { name: "foe" } };
    await runManeuverCheck("disarm", me, foe, { dc: 15 });
    expect(seen[0].actors).toEqual([me.actor]);
    expect(seen[0].target().token.id).toBe("foe-t");
  });
});
