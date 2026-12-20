// #3111: Escape has the attack trait ("this action still has the attack trait", pf2e actions/basic/escape), so every Escape candidate
// type is an attack for the AI: the finisher rule ("can't use actions that have the attack trait for the rest of your turn", #947) bars it,
// and it counts as an attack taken this turn (#1686). The types come from the real builders; a source scan pins that none is missed.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { setEndedByTable } from "../scripts/npc-ended-by.mjs";
import { endedBoard, MODULE_ID } from "./helpers/ended-by-fixture.mjs";
import { FakeCollection, mergeFlag } from "./helpers/live-grab-combat.mjs";
import { isAttackCandidate, applyCandidateToTurnState, buildCandidateList, initAgentTurnState } from "../scripts/agent-candidates.mjs";
import { ESCAPE_CANDIDATE_TYPES, isEscapeCandidate } from "../scripts/escape-block.mjs";
import { escapeMistCandidates, escapeRuneCandidates } from "../scripts/area-move.mjs";
import { escapeWebCandidates } from "../scripts/flash-web.mjs";

const scriptsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts");
const SIX = ["escapeGrab", "escapeMist", "escapeRune", "escapeWeb", "escapeSwallow", "escapeAttach"];

describe("the shared set of Escape candidate types", () => {
  it("names the six Escape types and not the ended-by Interact (an Interact is not an Escape)", () => {
    expect([...ESCAPE_CANDIDATE_TYPES].sort()).toEqual([...SIX].sort());
    expect(ESCAPE_CANDIDATE_TYPES.has("endedByInteract")).toBe(false);
    expect(Object.isFrozen(ESCAPE_CANDIDATE_TYPES) || ESCAPE_CANDIDATE_TYPES instanceof Set).toBe(true);
  });
  it("every escape* type a real builder produces is in the set (builders called, plus a scan of scripts/ for literal types)", () => {
    const deps = { markerOf: () => ({ escapeDC: 20 }) };
    const produced = new Set([
      ...escapeMistCandidates({}, deps), ...escapeRuneCandidates({}, deps), ...escapeWebCandidates({}, deps),
    ].map((c) => c.type));
    expect([...produced].sort()).toEqual(["escapeMist", "escapeRune", "escapeWeb"]);
    for (const t of produced) expect(ESCAPE_CANDIDATE_TYPES.has(t)).toBe(true);
    const literals = new Set();
    for (const f of readdirSync(scriptsDir).filter((n) => n.endsWith(".mjs"))) {
      for (const m of readFileSync(path.join(scriptsDir, f), "utf8").matchAll(/\btype:\s*["'](escape[A-Z]\w*)["']/g)) literals.add(m[1]);
    }
    expect([...literals].sort()).toEqual([...SIX].sort());
    for (const t of literals) expect(ESCAPE_CANDIDATE_TYPES.has(t), `${t} is a produced Escape type`).toBe(true);
  });
  it("isEscapeCandidate tolerates null and unknown shapes", () => {
    expect(isEscapeCandidate(null)).toBe(false);
    expect(isEscapeCandidate({})).toBe(false);
    expect(isEscapeCandidate({ type: "escapeWeb" })).toBe(true);
  });
});

describe.each([["plain", ["attack"]], ["live-shaped (a Set of traits)", new Set(["attack"])]])("isAttackCandidate, %s traits", (_n, traits) => {
  it.each(SIX)("%s is an attack candidate", (type) => {
    expect(isAttackCandidate({ type, cost: 1, traits })).toBe(true);
    expect(isAttackCandidate({ type, cost: 1 })).toBe(true);
  });
  it("an ended-by Interact and a null candidate are not", () => {
    expect(isAttackCandidate({ type: "endedByInteract", cost: 1, traits })).toBe(false);
    expect(isAttackCandidate(null)).toBe(false);
  });
});

describe.each(SIX)("the finisher rule through buildCandidateList: %s", (type) => {
  const vocab = [{ type, slug: `${type}-slug`, name: "Escape", cost: 1, summary: "s", grabberId: "g", attackerId: "a" }];
  const build = (finisherUsed) => buildCandidateList({
    opponents: [], readyActions: [], npcSummonVocabulary: vocab,
    maneuverPicks: [{ type, slug: `${type}-slug`, rationale: "r" }],
    turnState: { ...initAgentTurnState(), finisherUsed },
  });
  it("is offered before a finisher and gone after one", () => {
    expect(build(false).some((c) => c.type === type)).toBe(true);
    expect(build(true).some((c) => c.type === type)).toBe(false);
    expect(build(true).some((c) => c.type === "endTurn")).toBe(true);
  });
  it("marks an attack used (#1686)", () => {
    expect(applyCandidateToTurnState({ ...initAgentTurnState(), actionsRemaining: 3 }, { type, cost: 1 })).toMatchObject({ actionsRemaining: 2, attackActionUsed: true });
  });
});

// ---- the real path: a held creature through getPendingAgentTurn ----
let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ version: 1, entries: [] }) }));
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setEndedByTable(null));
afterEach(() => { setEndedByTable(null); vi.restoreAllMocks(); });

async function heldBoard({ type = "npc", withMist = false } = {}) {
  const s = endedBoard({ ability: "hair", live: true, foes: [{ id: "foe", gx: 1, type }] });
  const foe = s.byId("foe");
  const actor = foe.actor;
  actor.type = type;
  actor.hasPlayerOwner = false;
  if (type === "character") actor.items = new (await import("./helpers/ended-by-fixture.mjs")).Collection([]);
  actor.conditions = new FakeCollection([["c-grabbed", { id: "c-grabbed", type: "condition", slug: "grabbed", value: 1, actor }]]);
  actor.skills = { athletics: { mod: 9, roll: vi.fn() }, acrobatics: { mod: 2, roll: vi.fn() } };
  s.src.actor.type = "npc";
  s.src.actor.getStatistic = (slug) => (slug === "athletics" ? { mod: 12, dc: { value: 22 } } : null);
  s.src.actor.skills = { athletics: { mod: 12, dc: { value: 22 } } };
  const flags = s.combat.flags ?? {};
  const rawSet = s.combat.setFlag;
  s.combat.setFlag = async (m, k, v) => (["grabs", "escapeGrabBlocked"].includes(k) ? (flags[k] = v && typeof v === "object" ? mergeFlag(flags[k], v) : v, undefined) : rawSet(m, k, v));
  const rawGet = s.combat.getFlag;
  s.combat.getFlag = (m, k) => (["grabs", "escapeGrabBlocked"].includes(k) ? flags[k] : rawGet(m, k));
  flags.grabs = { src: { targets: [{ targetId: "foe", targetActorUuid: "Actor.foe", limb: "claw", round: 1, condition: "grabbed" }] } };
  if (withMist) foe.token.getFlag = () => ({ zoneRegionId: "reg0", escapeDC: 20 });
  s.combat.combatant = foe;
  s.combat.turn = 1;
  return { s };
}
const seed = (s, extra) => s.combat.setFlag(MODULE_ID, "agentTurnState", {
  combatantId: "foe", round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, counter: 2,
  maneuverPicks: [{ type: "escapeGrab", slug: "escape-grab-src", rationale: "r" }, { type: "escapeMist", slug: "escape-the-mist", rationale: "r" }], ...extra,
});
const escapes = async (s) => (await api.getPendingAgentTurn(s.combat)).candidates.filter((c) => c.type.startsWith("escape")).map((c) => c.type).sort();

describe.each([["npc"], ["character"]])("a held %s through the real getPendingAgentTurn", (type) => {
  it("is offered Escape (grab and mist) before a finisher and none after one", async () => {
    const { s } = await heldBoard({ type, withMist: true });
    await seed(s, { finisherUsed: false });
    expect(await escapes(s)).toEqual(["escapeGrab", "escapeMist"]);
    await seed(s, { finisherUsed: true, counter: 3 });
    expect(await escapes(s)).toEqual([]);
  });
  it("a creature that already attacked this turn: the Escape is offered and its roll takes the MAP", async () => {
    const { s } = await heldBoard({ type });
    await seed(s, { mapIncrement: 1, attackActionUsed: true });
    const cand = (await api.getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "escapeGrab");
    expect(cand).toBeTruthy();
    const next = applyCandidateToTurnState({ ...initAgentTurnState(), mapIncrement: 1, actionsRemaining: 3 }, cand);
    expect(next.mapIncrement).toBe(2);
    expect(next.attackActionUsed).toBe(true);
  });
});
