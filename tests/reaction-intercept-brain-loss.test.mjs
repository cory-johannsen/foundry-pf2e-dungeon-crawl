// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  rollSave: vi.fn(async () => "failure"),
  activeGm: vi.fn(() => true),
}));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  attackReactionContext: () => ({}),
  attackReactionsInFlight: new Map(),
  collectConditionReactionOptions: () => [],
  collectDefensiveReactionOptions: () => [],
  collectSaveReactionOptions: () => [],
  commitSaveRerollReaction: async () => true,
  executeAcBonusReaction: async () => ({}),
  executeConditionReaction: async () => ({}),
  executeShieldBlock: async () => ({}),
  getReactionUsed: () => false,
  isActiveGmClient: () => mocks.activeGm(),
  isExcludedFromAutoPlay: () => true,
  isModuleApplyingCondition: () => false,
  isModuleCombat: () => true,
  partyActorIds: () => new Set(),
  resolveAllyProtection: async () => ({ resistance: 0, negate: false, after: null }),
  applyDamageWithProtection: vi.fn(async (actor, args) => actor.applyDamage(args)),
  rollNpcSelfSave: mocks.rollSave,
}));
vi.mock("../scripts/dungeon-critical-deck.mjs", () => ({ naturalD20: () => 12 }));
const mod = await import("../scripts/reaction-intercept.mjs");

// #1062: Brain Loss at the damage seam, on the real jah-tohl passives.
const passives = JSON.parse(readFileSync(resolve(process.cwd(), "tests/fixtures/npc-brain-passives.json"), "utf8"));
const MODULE = "pf2e-dungeon-crawl";

let state;
let jah;
let combat;
let original;
let wrapped;
const install = (impl = async () => undefined) => {
  original = vi.fn(impl);
  const documentClass = { prototype: { applyDamage: original } };
  mod.installApplyDamageWrapper({ documentClass });
  wrapped = documentClass.prototype.applyDamage;
};
const critRoll = (total, instances = []) => ({ total, instances });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rollSave.mockImplementation(async () => "failure");
  mocks.activeGm.mockReturnValue(true);
  state = { filled: 7, destroyed: 0, heldBrain: null };
  const conditions = [];
  jah = {
    id: "a-j", name: "Jah-Tohl", type: "npc",
    items: [passives["jah-tohl"]["Brain Blisters"], passives["jah-tohl"]["Brain Loss"], ...conditions],
    system: { attributes: { hp: { value: 50, max: 60 } } },
    getFlag: vi.fn((m, k) => (m === MODULE && k === "brainState" ? state : undefined)),
    setFlag: vi.fn(async (m, k, v) => { state = v; }),
    increaseCondition: vi.fn(async () => {}),
    decreaseCondition: vi.fn(async () => {}),
  };
  const combatant = { id: "cj", name: "Jah-Tohl", tokenId: "tok-j", token: { x: 0, y: 0 }, isDefeated: false, actor: jah };
  combat = { id: "cmb", round: 1, scene: { id: "sc", grid: { size: 100, distance: 5 } }, combatants: [combatant], getFlag: vi.fn(), setFlag: vi.fn() };
  globalThis.game = {
    combats: { contents: [combat] },
    settings: { get: vi.fn(() => true) },
    users: {}, user: { isGM: true }, system: { version: "8.5.0" },
  };
  globalThis.foundry = { utils: { randomID: () => "x", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  mod.resetInterceptionState({ verified: true });
});

describe("Brain Loss wrapper (#1062)", () => {
  it("a 30-damage critical hit rolls a DC 26 Fortitude save; a failure destroys a filled blister", async () => {
    install();
    await wrapped.call(jah, { damage: critRoll(30), token: { id: "tok-j" }, outcome: "criticalSuccess" });
    expect(mocks.rollSave).toHaveBeenCalledTimes(1);
    expect(mocks.rollSave.mock.calls[0].slice(1, 3)).toEqual(["fortitude", 26]);
    expect(state).toEqual({ filled: 6, destroyed: 1, heldBrain: null });
    expect(ChatMessage.create).toHaveBeenCalledWith({ content: expect.stringContaining("blister") });
  });

  it("a hit below the thresholds never prompts a save (29 critical, 24 mental)", async () => {
    install();
    await wrapped.call(jah, { damage: critRoll(29), token: { id: "tok-j" }, outcome: "criticalSuccess" });
    await wrapped.call(jah, { damage: critRoll(24, [{ type: "mental", total: 24 }]), token: { id: "tok-j" }, outcome: "success" });
    expect(mocks.rollSave).not.toHaveBeenCalled();
    expect(state.filled).toBe(7);
  });

  it("25 mental damage rolls a Will save; a mental critical rolls both independently", async () => {
    install();
    await wrapped.call(jah, { damage: critRoll(25, [{ type: "mental", total: 25 }]), token: { id: "tok-j" }, outcome: "success" });
    expect(mocks.rollSave.mock.calls.map((c) => c[1])).toEqual(["will"]);
    mocks.rollSave.mockClear();
    await wrapped.call(jah, { damage: critRoll(40, [{ type: "mental", total: 40 }]), token: { id: "tok-j" }, outcome: "criticalSuccess" });
    expect(mocks.rollSave.mock.calls.map((c) => c[1])).toEqual(["fortitude", "will"]);
    expect(state).toEqual({ filled: 4, destroyed: 3, heldBrain: null });
  });

  it("a passed save changes nothing", async () => {
    mocks.rollSave.mockImplementation(async () => "success");
    install();
    await wrapped.call(jah, { damage: critRoll(30), token: { id: "tok-j" }, outcome: "criticalSuccess" });
    expect(jah.setFlag).not.toHaveBeenCalled();
    expect(state.filled).toBe(7);
  });

  it("a target without the Brain Blisters passive is untouched", async () => {
    install();
    const other = { id: "a-o", name: "Goblin", type: "npc", items: [], system: { attributes: { hp: { value: 5, max: 5 } } }, getFlag: vi.fn() };
    await wrapped.call(other, { damage: critRoll(99), token: { id: "tok-o" }, outcome: "criticalSuccess" });
    expect(mocks.rollSave).not.toHaveBeenCalled();
  });

  it("a thrown error in the hook still resolves the original result", async () => {
    mocks.rollSave.mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    install(async () => "applied");
    await expect(wrapped.call(jah, { damage: critRoll(30), token: { id: "tok-j" }, outcome: "criticalSuccess" })).resolves.toBe("applied");
  });

  it("the same damage roll cannot destroy two blisters (re-entrant or repeated application)", async () => {
    let release;
    mocks.rollSave.mockImplementation(() => new Promise((r) => { release = () => r("failure"); }));
    install();
    const args = { damage: critRoll(30), token: { id: "tok-j" }, outcome: "criticalSuccess" };
    const first = wrapped.call(jah, args);
    const second = wrapped.call(jah, args);
    await new Promise((r) => setTimeout(r, 0));
    release();
    await Promise.all([first, second]);
    expect(mocks.rollSave).toHaveBeenCalledTimes(1);
    expect(state).toEqual({ filled: 6, destroyed: 1, heldBrain: null });
  });

  it("does nothing when the jah-tohl was reduced to 0 HP, or on a non-active GM client", async () => {
    install();
    jah.system.attributes.hp.value = 0;
    await wrapped.call(jah, { damage: critRoll(30), token: { id: "tok-j" }, outcome: "criticalSuccess" });
    jah.system.attributes.hp.value = 50;
    mocks.activeGm.mockReturnValue(false);
    await wrapped.call(jah, { damage: critRoll(30), token: { id: "tok-j" }, outcome: "criticalSuccess" });
    expect(mocks.rollSave).not.toHaveBeenCalled();
  });
});
