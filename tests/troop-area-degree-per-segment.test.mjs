import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setAreaDegreeTable } from "../scripts/npc-area-degree.mjs";
import { thrashSetup, pending, thrashPick } from "./helpers/area-degree-fixture.mjs";

// #4383: Zogototaru's Thrash (a reviewed area-degree cone) caught a TROOP: one Reflex save per caught segment, each through its own segment actor. Real turn builder + real
// placement geometry (the cone's template test runs for each segment token); the troop is made the live way (flags.pf2e.troop, CombatantPF2e#tokens, per-segment actors).
// #4393: records what the executor returned, to pin the damaged-id de-duplication (a troop's two segments are ONE combatant, listed once).
const seen = [];
vi.mock("../scripts/npc-area-degree-execute.mjs", async (orig) => {
  const m = await orig();
  return { ...m, executeAreaDegree: async (...args) => { const r = await m.executeAreaDegree(...args); seen.push(r); return r; } };
});
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-area-degree-abilities": load("data/npc-area-degree-abilities.json") };
let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setAreaDegreeTable(null));
afterEach(() => { setAreaDegreeTable(null); vi.restoreAllMocks(); });

/** Turns combatant `c` into a live-shaped two-segment troop; the second segment is its own actor with its own Reflex roll. */
function makeTroop(c, secondGy) {
  c.actor.type = "npc";
  c.actor.system.traits = { ...(c.actor.system.traits ?? {}), value: ["humanoid", "troop"] };
  c.actor.system.attributes.hp = { ...c.actor.system.attributes.hp, thresholds: [{ hp: 100, segments: 3 }, { hp: 66, segments: 2 }, { hp: 33, segments: 1 }] };
  const second = {
    ...c.actor, id: `${c.id}-s2`, name: `${c.id}-s2`,
    saves: { reflex: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); return { total: 10, dice: [{ total: 5 }], degreeOfSuccess: 1 }; }) } },
  };
  const flags = { pf2e: { troop: { id: "tr", linked: false } } };
  c.token.id ??= `t-${c.id}`; c.token.flags = flags; c.token.actor = c.actor;
  const t2 = { ...c.token, id: `${c.token.id}-s2`, y: secondGy * 100, actor: second, flags };
  c.flags = { ...(c.flags ?? {}), pf2e: { troop: "tr" } };
  c.tokens = [c.token, c.token, t2];
  c.actor.otherSegments = [second]; second.otherSegments = [c.actor];
  return second;
}
const decide = (s, entry) => api.applyAgentDecision(s.combat, "zog", `npcSelf:${entry.itemId}:${entry.targetId}`, "r");

describe("Thrash against a troop saves once per caught segment (#4383)", () => {
  it("both segments in the cone: one Reflex roll on each segment's own actor; a non-troop in the cone still rolls once", async () => {
    const s = thrashSetup({ live: true, actorType: "hazard", foes: [{ id: "e1", gx: 2, type: "npc" }, { id: "e2", gx: 3 }] });
    const second = makeTroop(s.who("e1"), 2);
    const [entry] = (await pending(api, s, thrashPick())).npcSelfVocabulary.filter((e) => e.family === "areaDegree");
    await decide(s, entry);
    expect(s.who("e1").actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(second.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(s.who("e2").actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    // the turn card lists each caught segment with its own save and its own result (the second segment failed: its own Clumsy line)
    const text = s.combat.getFlag("pf2e-dungeon-crawl", "agentLog")[0].result.text;
    expect(text).toMatch(/segment 1 of 2: e1 [a-z ]+ the reflex save/);
    expect(text).toMatch(/segment 2 of 2: e1 fails the reflex save \(.*clumsy 1\)/);
    expect(text.match(/e2 /g)).toHaveLength(1);
    expect(seen.at(-1).damagedIds.filter((id) => id === "e1")).toHaveLength(1); // #4393: one entry for the troop's two segments (the #4391 survivor D3)
  });
  it("#4485: every caught creature that takes the same damage takes ONE damage roll (the troop's two segments and the lone creature)", async () => {
    const s = thrashSetup({ live: true, actorType: "hazard", foes: [{ id: "e1", gx: 2, type: "npc" }, { id: "e2", gx: 3 }] });
    makeTroop(s.who("e1"), 2);
    const rolls = globalThis.CONFIG.Dice.rolls;
    const made = [];
    const Base = rolls[0];
    globalThis.CONFIG.Dice.rolls = [class DamageRoll extends Base { constructor(...a) { super(...a); made.push(a[0]); } }];
    const [entry] = (await pending(api, s, thrashPick())).npcSelfVocabulary.filter((e) => e.family === "areaDegree");
    await decide(s, entry);
    globalThis.CONFIG.Dice.rolls = rolls;
    const formulas = made.filter((f) => /\d+d\d+/.test(String(f)));
    expect(new Set(formulas).size).toBeGreaterThan(0);
    expect(formulas.length).toBe(new Set(formulas).size); // one roll per distinct damage formula, never one per creature
  });
});
