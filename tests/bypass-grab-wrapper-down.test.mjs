// #4294: a resistance-bypass grab with the #963 applyDamage wrapper NOT installed applies the bypass only (no damage reaction) and says so: one console
// warning per session and a GM-only note on the grab's record line. No safe wrapper-down path is built (the reactor's effect re-prepares the IWR arrays).
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { reactionsSkippedNotice, resetReactionsSkippedNoticeForTests, NOTE_TEXT, applyDamageWithResistanceBypass } from "../scripts/iwr-bypass-damage.mjs";
import { offerEnemyDamageReactions, setDamageReactionsCore } from "../scripts/damage-reactions.mjs";
import { executeNpcSelfCandidate, grabSaveCandidates, applyDamageWithProtection } from "../scripts/dungeon-combat.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { IWR_ARGS_KEY, markDamageWrapperInstalled, isDamageWrapperInstalled, iwrKeysSeen, noteIwrKeySeen, resetDamageWrapperState } from "../scripts/damage-wrapper-state.mjs";
import { applyViewAdjustments } from "../scripts/iwr-adjustments.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

const ADJ = [{ source: "Crush Chitin", stackKey: "Crush Chitin", kind: "resistanceReduction", amount: 5, types: ["physical", "piercing"], appliesTo: "creatures" }];

describe("reactionsSkippedNotice (#4294)", () => {
  beforeEach(resetReactionsSkippedNoticeForTests);
  it("warns once per session and notes every time, with the exact texts", () => {
    const warn = vi.fn();
    const note = vi.fn();
    const a = reactionsSkippedNotice({ warn, note });
    const b = reactionsSkippedNotice({ warn, note });
    a("the applyDamage wrapper is not installed");
    b("the applyDamage wrapper is not installed");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe("pf2e-dungeon-crawl | #4294: damage reactions are skipped for resistance-bypass grabs because the applyDamage wrapper is not installed");
    expect(note).toHaveBeenCalledTimes(2);
    expect(note).toHaveBeenCalledWith("damage reactions skipped: the applyDamage wrapper is not installed");
    expect(NOTE_TEXT).toBe("damage reactions skipped: the applyDamage wrapper is not installed");
  });
  it("a throwing warn or note never throws", () => {
    const f = reactionsSkippedNotice({ warn: () => { throw new Error("w"); }, note: () => { throw new Error("n"); } });
    expect(() => f("x")).not.toThrow();
  });
  it("a note that throws still lets the warning through, and a warning that throws still notes", () => {
    const note = vi.fn();
    reactionsSkippedNotice({ warn: () => { throw new Error("w"); }, note })("x");
    expect(note).toHaveBeenCalledTimes(1);
    resetReactionsSkippedNoticeForTests();
    const warn = vi.fn();
    reactionsSkippedNotice({ warn, note: () => { throw new Error("n"); } })("x");
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("through the helper (#4294)", () => {
  let installed, plain, deps;
  beforeEach(() => {
    resetReactionsSkippedNoticeForTests();
    installed = false;
    plain = vi.fn(async () => {});
    deps = { resolveAllyProtection: vi.fn(async () => ({})), applyDamageWithProtection: vi.fn(async () => {}), bypass: { installed: () => installed, keysSeen: () => 0, key: IWR_ARGS_KEY } };
  });
  const target = { id: "t", actor: { applyDamage: vi.fn() } };
  it("wrapper down: the bypass applies once, no reaction, one warning across two grabs and a note each", async () => {
    const warn = vi.fn();
    const note = vi.fn();
    for (let i = 0; i < 2; i += 1) await offerEnemyDamageReactions({}, {}, target, { damage: { total: 5 } }, deps, { iwrAdjustments: ADJ, plainBypass: plain, onReactionsSkipped: reactionsSkippedNotice({ warn, note }) });
    expect(plain).toHaveBeenCalledTimes(2);
    expect(deps.resolveAllyProtection).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(note).toHaveBeenCalledTimes(2);
  });
  it("wrapper up: neither the warning nor the note", async () => {
    installed = true;
    const warn = vi.fn();
    const note = vi.fn();
    deps.applyDamageWithProtection = vi.fn(async () => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await offerEnemyDamageReactions({}, {}, target, { damage: { total: 5 } }, deps, { iwrAdjustments: ADJ, plainBypass: plain, onReactionsSkipped: reactionsSkippedNotice({ warn, note }) });
    expect(warn).not.toHaveBeenCalled();
    expect(note).not.toHaveBeenCalled();
    expect(plain).not.toHaveBeenCalled();
  });
});

// The real driver: Crush Chitin through executeNpcSelfCandidate; the note reaches the grab's own result (the record line's gmNote), GM-only.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/npc-grab-save-slice.json").entries;
const TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => {
  installGlobals();
  setGrabSaveTable(TABLE);
  resetDamageWrapperState();
  resetReactionsSkippedNoticeForTests();
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = Number(this.f) || 1; return this; } async toMessage() {} };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 10; return this; }
    async alter(m) { const r = new DamageRoll(this.formula); r.total = Math.floor(10 * m); return r; }
    async toMessage() {}
  }];
  globalThis.fromUuid = vi.fn(async () => ({ toObject: () => ({ type: "effect", name: "Effect: Crush Chitin", flags: {}, system: { rules: [], duration: { value: 1, unit: "rounds", expiry: "turn-start" } } }), slug: "effect-crush-chitin" }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { setGrabSaveTable(null); setDamageReactionsCore(null); resetDamageWrapperState(); vi.restoreAllMocks(); });

function world() {
  const store = new Map([["grabbed", { slug: "grabbed", value: 1, system: {} }]]);
  const seen = [];
  const victim = {
    id: "v1", uuid: "Actor.v1", type: "character", flags: {}, items: [], itemTypes: { action: [], effect: [], melee: [], condition: [] },
    system: { attributes: { hp: { value: 60, max: 60, temp: 0 } }, traits: { value: [] } },
    attributes: { resistances: [{ type: "piercing", value: 8, exceptions: [], doubleVs: [] }], weaknesses: [], immunities: [] }, seen,
    get conditions() { return [...store.values()]; }, getCondition: (s) => store.get(s) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => { const c = store.get(slug) ?? { slug, value: 0, system: {}, setFlag: async () => {} }; c.value += value; store.set(slug, c); return c; }),
    applyDamage: vi.fn(async function (args) { let view = null; if (args[IWR_ARGS_KEY]) { noteIwrKeySeen(); view = applyViewAdjustments(victim, args[IWR_ARGS_KEY]); } seen.push(victim.attributes.resistances.map((r) => [r.type, r.value])); await null; view?.restore(); }),
    update: vi.fn(async () => {}), toggleStatusEffect: vi.fn(async () => {}), getRollData: () => ({}), createEmbeddedDocuments: vi.fn(async () => [{ id: "fx" }]), deleteEmbeddedDocuments: vi.fn(async () => {}),
    saves: { fortitude: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); return { total: 18, dice: [] }; }) } },
  };
  const f = SLICE.find((e) => e.name === "Crush Chitin" && e.actor === "Khravgodon");
  const item = { ...structuredClone(f.item), id: "it1", uuid: "Actor.c1.Item.it1", slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
  const npcActor = { id: "c1", uuid: "Actor.c1", type: "npc", flags: {}, items: [item], itemTypes: { action: [item], effect: [], melee: [], condition: [] }, system: { attributes: { hp: { value: 50, max: 50, temp: 0 } }, traits: { value: [] } }, attributes: { resistances: [], weaknesses: [], immunities: [] }, getRollData: () => ({}), update: vi.fn(async () => {}), applyDamage: vi.fn(async () => {}), createEmbeddedDocuments: vi.fn(async () => []), saves: {}, conditions: [], getCondition: () => null };
  const v = { id: "v1", name: "v1", isDefeated: false, actor: victim, toggleDefeated: vi.fn(async () => {}), token: { id: "vt", x: 100, y: 0, width: 1, height: 1, disposition: 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } };
  const npc = { id: "c1", name: "c1", isDefeated: false, actor: npcActor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null }, grabs: { c1: { targets: [{ targetId: "v1", round: 2, limb: "jaws" }] } } };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, v], getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (_m, k, val) => { flags[k] = val; }), unsetFlag: vi.fn(async () => {}) };
  combat.turns = combat.combatants;
  v.combat = combat; npc.combat = combat;
  return { combat, npc, item, victim };
}
const run = async (w) => {
  expect((await grabSaveCandidates(w.combat, w.npc, w.item)).map((l) => l.target.id)).toContain("v1");
  return executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: w.item.id, targetId: "v1" });
};
const core = () => ({ resolveAllyProtection: vi.fn(async () => ({ resistance: 5 })), applyDamageWithProtection, bypass: { installed: isDamageWrapperInstalled, keysSeen: iwrKeysSeen, key: IWR_ARGS_KEY } });

describe("Crush Chitin with the wrapper down, through the real executor (#4294)", () => {
  it("applies the bypass (piercing 8 to 3) once, offers no reaction, warns once, and puts the note on the grab's gmNote", async () => {
    const c = core();
    setDamageReactionsCore(c);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = world();
    const r = await run(w);
    expect(r.performed).toBe(true);
    expect(w.victim.applyDamage).toHaveBeenCalledTimes(1);
    expect(w.victim.seen[0]).toEqual([["piercing", 3]]);
    expect(c.resolveAllyProtection).not.toHaveBeenCalled();
    expect(warn.mock.calls.filter((x) => String(x[0]).includes("#4294"))).toHaveLength(1);
    expect(r.gmNote).toContain("damage reactions skipped: the applyDamage wrapper is not installed");
    expect(r.gmNote.match(/damage reactions skipped/g)).toHaveLength(1);
  });
  it("a gmNote the grab already had is kept beside the skip note", async () => {
    setDamageReactionsCore(core());
    vi.spyOn(console, "warn").mockImplementation(() => {});
    globalThis.fromUuid = vi.fn(async () => { throw new Error("no effect"); });
    const w = world();
    const r = await run(w);
    const lines = String(r.gmNote ?? "").split("\n");
    expect(lines.length, JSON.stringify(r.gmNote)).toBeGreaterThan(1);
    expect(lines).toContain("damage reactions skipped: the applyDamage wrapper is not installed");
  });
  it("wrapper up: no note, no warning, the reaction is asked", async () => {
    markDamageWrapperInstalled();
    const c = core();
    setDamageReactionsCore(c);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = world();
    const r = await run(w);
    expect(c.resolveAllyProtection).toHaveBeenCalledTimes(1);
    expect(String(r.gmNote ?? "")).not.toContain("damage reactions skipped");
    expect(warn.mock.calls.filter((x) => String(x[0]).includes("#4294"))).toHaveLength(0);
  });
});

describe("the limit is written down (#4294)", () => {
  it("the iwr-bypass-damage header and the architecture prose name it", () => {
    expect(readFileSync(new URL("../scripts/iwr-bypass-damage.mjs", import.meta.url), "utf8")).toMatch(/#4294[\s\S]*wrapper[\s\S]*not installed/);
    expect(readFileSync(new URL("../docs/architecture.md", import.meta.url), "utf8")).toMatch(/wrapper is not installed/);
  });
  it("the Crush Chitin call site hands the helper the notice (source pin)", () => {
    expect(readFileSync(new URL("../scripts/combat-npc-abilities.mjs", import.meta.url), "utf8")).toMatch(/onReactionsSkipped: reactionsSkippedNotice\(\{ note: /);
  });
});
