// #2149: Icy Protection through the REAL cast path: castSpellAndApplySave -> castSpellEntry -> emitOwnSpellCast -> emitOwnEvent ->
// collectOwnEventOptions -> resolveReactions (a decision) -> executeOwnEventReaction -> the effect created on the bodyguard.
// Items and the system effect are the real pf2e 8.7.2 data (tests/fixtures/icy-protection-real.json); the trigger table is the shipped one.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { castSpellAndApplySave, resolveReactions, setOwnEventDeps } from "../scripts/dungeon-combat.mjs";
import { setTriggerTable, validateTriggerTable } from "../scripts/npc-trigger-abilities.mjs";
import { installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const REAL = load("tests/fixtures/icy-protection-real.json");
const TABLE = validateTriggerTable(load("data/npc-trigger-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";

let seen;
let answer;
beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class {} };
  globalThis.foundry.utils.escapeHTML = (s) => s;
  globalThis.fromUuid = vi.fn(async () => ({ toObject: () => structuredClone({ _id: REAL.effect._id, name: REAL.effect.name, type: "effect", img: REAL.effect.img, system: { ...structuredClone(REAL.effect.system), slug: "effect-icy-protection" }, flags: {} }) }));
  setTriggerTable(TABLE);
  seen = [];
  answer = ({ candidates }) => ({ candidateId: candidates.find((c) => /\bb\b/.test(c.summary ?? ""))?.id ?? candidates[0].id });
  setOwnEventDeps({
    resolveReactions: (combat, event, execute) => resolveReactions(combat, event, execute, {
      requestDecisionFor: () => async (req) => { seen.push(req); return answer(req); },
    }),
  });
});
afterEach(() => { setTriggerTable(null); setOwnEventDeps(null); });

function ally(id, gx, { effects = [], disposition = -1 } = {}) {
  const c = makeCombatant({ id, gx, gy: 1, disposition });
  c.actor.itemTypes.effect = effects;
  c.actor.hasCondition = () => false;
  c.actor.system.attributes.hp = { value: 30, max: 30 };
  c.toggleDefeated = vi.fn();
  return c;
}

function scene({ key = "High Matriarch", traits = ["cold"], extra = [] } = {}) {
  const szv = ally("szv", 1);
  const item = { id: "icy1", type: "action", ...structuredClone(REAL.items[key]), uuid: "Actor.szv.Item.icy1", toMessage: vi.fn(async () => {}), update: vi.fn() };
  szv.actor.items = [item];
  szv.actor.uuid = "Actor.szv";
  szv.actor.itemTypes.action = [item];
  const a = ally("a", 2), b = ally("b", 3), foe = ally("foe", 6, { disposition: 1 });
  for (const c of [a, b, szv]) c.actor.uuid = `Actor.${c.id}`;
  foe.actor.saves = { reflex: { roll: async () => game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }) } };
  const combat = makeCombat(szv, [a, b, foe, ...extra], { picks: {} });
  for (const c of [szv, a, b, foe, ...extra]) c.parent = c.combat = combat;
  const spell = { id: "spell1", system: { damage: {}, traits: { value: traits } }, rollDamage: async () => ({ total: 4, instances: [{ type: "cold" }], alter: async () => ({}) }) };
  szv.actor.spellcasting = { contents: [{ id: "entry1", statistic: { dc: { value: 30 } }, cast: vi.fn(async () => {}), spells: { contents: [spell] } }] };
  return { szv, a, b, foe, combat };
}
const cast = (s) => castSpellAndApplySave(s.szv, s.foe, "spell1", "entry1", "reflex");
const created = (c) => c.actor.createEmbeddedDocuments.mock.calls.map((x) => x[1][0]);

describe("Icy Protection on a cold-trait cast (#2149)", () => {
  it("asks once, offers each bodyguard and Decline, and grants resistance 5 to the one chosen", async () => {
    const s = scene();
    await cast(s);
    expect(seen).toHaveLength(1);
    expect(seen[0].candidates.map((c) => c.summary)).toEqual(expect.arrayContaining(["Grant a resistance to cold 5", "Grant b resistance to cold 5"]));
    expect(seen[0].candidates.some((c) => c.id === "decline")).toBe(true);
    expect(created(s.b)).toHaveLength(1);
    expect(created(s.b)[0].system.rules).toEqual([{ key: "Resistance", type: "cold", value: 5 }]);
    expect(created(s.b)[0].system.duration).toMatchObject({ expiry: "turn-start", unit: "rounds", value: 1 });
    expect(created(s.b)[0].system.context.origin.actor).toBe("Actor.szv"); // the effect counts from HER turn
    expect(created(s.a)).toHaveLength(0);
    expect(created(s.szv)).toHaveLength(0);
  });
  it("the Matriarch grants 3", async () => {
    const s = scene({ key: "Matriarch" });
    await cast(s);
    expect(created(s.b)[0].system.rules[0].value).toBe(3);
  });
  it("declining grants nothing", async () => {
    const s = scene();
    answer = () => ({ candidateId: "decline" });
    await cast(s);
    expect(seen).toHaveLength(1);
    expect(created(s.a)).toHaveLength(0);
    expect(created(s.b)).toHaveLength(0);
  });
  it("a fire-trait cast does not ask", async () => {
    const s = scene({ traits: ["fire"] });
    await cast(s);
    expect(seen).toEqual([]);
    expect(created(s.b)).toHaveLength(0);
  });
  it("a bodyguard's previous Icy Protection is replaced, so resistance never sums", async () => {
    const s = scene();
    const old = { id: "old", type: "effect", slug: "effect-icy-protection", name: "Effect: Icy Protection" };
    s.b.actor.itemTypes.effect = [old];
    await cast(s);
    expect(s.b.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["old"]);
    expect(created(s.b)).toHaveLength(1);
  });
  it("no eligible bodyguard (all out of range) does not ask", async () => {
    const s = scene();
    s.a.token.x = 40 * 100; s.b.token.x = 40 * 100;
    await cast(s);
    expect(seen).toEqual([]);
  });
  it("a token flagged bodyguard narrows the offer to it", async () => {
    const s = scene();
    s.a.token.getFlag = (m, k) => (m === MODULE && k === "bodyguard" ? true : undefined);
    s.combat.scene.tokens.push(s.a.token);
    answer = ({ candidates }) => ({ candidateId: candidates[0].id });
    await cast(s);
    expect(seen[0].candidates.filter((c) => c.id !== "decline")).toHaveLength(1);
    expect(created(s.a)).toHaveLength(1);
    expect(created(s.b)).toHaveLength(0);
  });
});
