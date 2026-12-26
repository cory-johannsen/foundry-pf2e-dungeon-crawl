// #3743 WIRING (lesson #2663): Infested Shadow through the REAL entry points: computeNpcSelfEntries offers it from the real Otari item (with the real placement reads),
// executeNpcSelfCandidate runs it through the real Strike path (the system's variant.roll, recorded) and the real applyExposure with the shipped affliction table.
// Otari's token is displaced (token.move, the v14 shape) to a stand-in square and back; the host gets the real filth fever marker; the target the real Off-Guard.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { buildNpcSelfVocabulary } from "../scripts/agent-candidates.mjs";
import { validateShadowTable, setShadowTable } from "../scripts/infested-shadow.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID, G } from "./helpers/feat-execution-fixture.mjs";
import { meleeStrike } from "./helpers/word-of-advice-fixture.mjs";
import { attackRoll, damageRoll } from "./helpers/paired-shots-fixture.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const OTARI = JSON.parse(readFileSync(`${check.packsDir}/abomination-vaults-bestiary/book-1-ruins-of-gauntlight/otari-ilvashti.json`, "utf8"));
const TABLE = validateShadowTable(JSON.parse(readFileSync(new URL("../data/npc-infested-shadow.json", import.meta.url), "utf8"))).entries;
const AFFLICTIONS = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const realItem = (name, id) => ({ ...structuredClone(OTARI.items.find((i) => i.name === name)), id, uuid: `Actor.otari.Item.${id}`, slug: null });

let rolled;
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { setShadowTable(null); vi.restoreAllMocks(); });

/** Otari at (0,1); foes at the given cells (row 1 by default). `outcomes`: the Strike's outcome by Strike order. */
function world({ foes = { host: [4, 1], target: [5, 1] }, outcomes = ["success"], actions = 3, map = 0 } = {}) {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(o) { Object.assign(this, o); } } };
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => AFFLICTIONS }));
  setShadowTable(TABLE);
  rolled = [];
  const shadow = realItem("Infested Shadow", "shadow");
  const filth = realItem("Filth Fever", "filth");
  const strike = meleeStrike("ghostly-hand");
  strike.variants.forEach((variant, v) => {
    variant.roll = vi.fn(async () => {
      const n = rolled.length;
      rolled.push({ variant: v, at: { x: otari.token.x, y: otari.token.y } });
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes[Math.min(n, outcomes.length - 1)] } } }, rolls: [attackRoll()] });
    });
  });
  strike.damage = vi.fn(async () => damageRoll([{ type: "void", total: 8 }], { live: true }));
  strike.critical = vi.fn(async () => damageRoll([{ type: "void", total: 16 }], { live: true }));
  const otari = makeCombatant({ id: "otari", gx: 0, gy: 1, disposition: -1, actions: [strike], action: [shadow] });
  otari.name = "Otari Ilvashti";
  otari.actor.name = "Otari Ilvashti";
  otari.actor.items = [shadow, filth];
  otari.actor.system.details = { level: { value: 9 } };
  const foeCs = Object.entries(foes).map(([id, [gx, gy]]) => {
    const c = makeCombatant({ id, gx, gy, disposition: 1, type: "character" });
    c.name = id;
    c.actor.name = id;
    c.actor.attributes = { hp: { value: 100, temp: 0 }, resistances: [], immunities: [] };
    c.actor.applyDamage = vi.fn(async () => {});
    c.actor.rollOptions = {};
    return c;
  });
  const combat = makeCombat(otari, foeCs, { picks: [], actionsRemaining: actions, mapIncrement: map, width: 30 });
  combat.turns = [otari, ...foeCs];
  const flagWrites = [];
  const set = combat.setFlag;
  combat.setFlag = async (m, k, v) => { flagWrites.push(k); return set(m, k, v); };
  return { combat, otari, shadow, foes: Object.fromEntries(foeCs.map((c) => [c.id, c])), strike, flagWrites };
}
const offered = (w, n = 3) => computeNpcSelfEntries(w.combat, w.otari, n);
const shadowOf = (list) => list.find((e) => e.family === "infestedShadow");

describe("the real turn builder offers Infested Shadow (#3743)", () => {
  it("is offered at cost 2 for a foe host 20 feet away with a second foe beside it", async () => {
    const w = world();
    const e = shadowOf(await offered(w));
    expect(e).toMatchObject({ name: "Infested Shadow", cost: 2, targetId: "target", hostId: "host" });
  });
  it("is not offered with one foe, with fewer than 2 actions, or when its text changed", async () => {
    expect(shadowOf(await offered(world({ foes: { only: [4, 1] } })))).toBeUndefined();
    expect(shadowOf(await offered(world(), 1))).toBeUndefined();
    const w = world();
    w.shadow.system.description.value = w.shadow.system.description.value.replace("30 feet", "40 feet");
    expect(shadowOf(await offered(w))).toBeUndefined();
  });
});

describe("the real executor runs it (#3743)", () => {
  const run = async (w) => {
    const e = shadowOf(await offered(w));
    return executeNpcSelfCandidate(w.combat, w.otari, { type: "npcSelf", family: e.family, itemId: e.itemId, targetId: e.targetId, hostId: e.hostId });
  };
  it("a hit: the Strike is made from a square beside the host, Otari ends on his exact start, the host carries the filth fever marker", async () => {
    const w = world({ map: 1 });
    const start = { x: w.otari.token.x, y: w.otari.token.y };
    const r = await run(w);
    expect(r).toMatchObject({ performed: true, attacks: 1 });
    expect(rolled).toHaveLength(1);
    expect(rolled[0].variant).toBe(1); // the turn's MAP
    expect(Math.abs(rolled[0].at.x / G - 4)).toBeLessThanOrEqual(1); // beside the host (4, 1)
    expect(rolled[0].at.x !== start.x || rolled[0].at.y !== start.y).toBe(true);
    expect({ x: w.otari.token.x, y: w.otari.token.y }).toEqual(start);
    expect(w.otari.token.move).toHaveBeenCalledTimes(2);
    expect(w.foes.host.actor.itemTypes.effect.some((e) => e.flags?.[MODULE_ID]?.affliction?.slug === "filth-fever-dc25")).toBe(true);
    expect(w.foes.target.actor.itemTypes.effect.some((e) => e.flags?.[MODULE_ID]?.affliction)).toBe(false);
    expect(w.flagWrites).not.toContain("never");
    expect(turnState(w.combat).actionsRemaining).toBe(3); // the caller spends the cost, not the executor
  });
  it("a miss still exposes the host and puts Otari back", async () => {
    const w = world({ outcomes: ["failure"] });
    const start = { x: w.otari.token.x, y: w.otari.token.y };
    await run(w);
    expect({ x: w.otari.token.x, y: w.otari.token.y }).toEqual(start);
    expect(w.foes.host.actor.itemTypes.effect.some((e) => e.flags?.[MODULE_ID]?.affliction?.slug === "filth-fever-dc25")).toBe(true);
  });
});

// #3743 live failure: the executor's candidate is the entry as the model-facing vocabulary PROJECTS it (agent-candidates.mjs buildNpcSelfVocabulary copies a
// whitelist of fields), not the raw offer entry. hostId is not on the whitelist, so the executor must take the host from what the projection keeps.
describe("through the REAL vocabulary projection (the live candidate shape)", () => {
  const projected = async (w) => {
    const raw = shadowOf(await offered(w));
    const [candidate] = buildNpcSelfVocabulary({ npcSelfEntries: [raw] });
    return { raw, candidate };
  };
  it("the projection drops hostId and keeps affectedIds (the live shape)", async () => {
    const { raw, candidate } = await projected(world());
    expect(raw.hostId).toBe("host");
    expect(candidate.hostId).toBeUndefined();
    expect(candidate.affectedIds).toEqual(["host", "target"]);
  });
  it("the projected candidate performs: Otari strikes from beside the host, returns to his start, the host is exposed", async () => {
    const w = world();
    const start = { x: w.otari.token.x, y: w.otari.token.y };
    const { candidate } = await projected(w);
    const r = await executeNpcSelfCandidate(w.combat, w.otari, candidate);
    expect(r).toMatchObject({ performed: true, attacks: 1 });
    expect({ x: w.otari.token.x, y: w.otari.token.y }).toEqual(start);
    expect(w.foes.host.actor.itemTypes.effect.some((e) => e.flags?.[MODULE_ID]?.affliction?.slug === "filth-fever-dc25")).toBe(true);
  });
  it("a projected candidate naming a target that is not the offered pair is still declined (nothing moves)", async () => {
    const w = world();
    const start = { x: w.otari.token.x, y: w.otari.token.y };
    const { candidate } = await projected(w);
    const r = await executeNpcSelfCandidate(w.combat, w.otari, { ...candidate, targetId: "nobody", affectedIds: ["host", "nobody"] });
    expect(r.performed).toBe(false);
    expect({ x: w.otari.token.x, y: w.otari.token.y }).toEqual(start);
    expect(w.otari.token.move).not.toHaveBeenCalled();
  });
});
