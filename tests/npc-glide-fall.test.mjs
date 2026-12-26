// #2316 Task 2: a Desmohund stays aloft only while it Glides, and falls at the end of its turn otherwise, with the
// Glide text's 20 ft (plus Cat Fall's, #2592) off the fall. Real pf2e 8.7.2 items (tests/fixtures/npc-glide-slice.json
// and the Cat Fall feat), plain and live shapes.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { validateGlideTable, setGlideTable, glideFlagValid, mustFall, glideFallReduction, GLIDED_FLAG } from "../scripts/npc-glide.mjs";
import { glideFallAtEndOfTurn } from "../scripts/combat-glide.mjs";
import { resetCatFallDriftWarning } from "../scripts/cat-fall.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-glide-slice.json");
const TABLE = validateGlideTable(load("data/npc-glide-abilities.json")).entries;
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const CAT_FALL = JSON.parse(readFileSync(`${PACKS}/feats/skill/level-1/cat-fall.json`, "utf8"));
const MODULE = "pf2e-dungeon-crawl";

class FakeCollection extends Map { [Symbol.iterator]() { return this.values(); } }
const glideItem = (live) => ({ ...structuredClone(slice.desmohund.glide), id: "g1", slug: live ? "glide" : null });
const leapItem = (live) => ({ ...structuredClone(slice.desmohund.flyingLeap), id: "l1", slug: live ? "flying-leap" : null });
const catFall = () => ({ ...structuredClone(CAT_FALL), slug: "cat-fall", system: { ...structuredClone(CAT_FALL.system), slug: null } });

/** A Desmohund combatant; `live` gives the actor the Foundry shape (items a Collection, itemTypes, a plain-object flag store). */
function desmohund({ elevation = 0, flag, live = false, items, rank = 0, withCatFall = false } = {}) {
  const list = items ?? [glideItem(live), leapItem(live), ...(withCatFall ? [catFall()] : [])];
  const mover = makeCombatant({ id: "dh", gx: 0, gy: 1, disposition: -1 });
  const store = flag === undefined ? {} : { [`${MODULE}.${GLIDED_FLAG}`]: flag };
  mover.actor.items = live ? new FakeCollection(list.map((i, k) => [`i${k}`, i])) : list;
  mover.actor.itemTypes.action = list.filter((i) => i.type === "action");
  mover.actor.skills = { acrobatics: { rank } };
  mover.actor.getFlag = (m, k) => store[`${m}.${k}`];
  mover.actor.unsetFlag = vi.fn(async (m, k) => { delete store[`${m}.${k}`]; });
  mover.token.elevation = elevation;
  mover.name = "Desmohund";
  return { mover, store };
}
const harness = (opts) => {
  const { mover, store } = desmohund(opts);
  const combat = makeCombat(mover, [], { picks: [], actionsRemaining: 3, mapIncrement: 0 });
  combat.round = opts?.round ?? 3;
  combat.turn = 1;
  const core = { applyFallToCombatant: vi.fn(async () => {}), postNote: vi.fn(async () => {}) };
  return { mover, combat, core, store };
};

beforeEach(() => { installGlobals(); resetCatFallDriftWarning(); setGlideTable(TABLE); });
afterEach(() => setGlideTable(null));

describe("glideFlagValid and mustFall", () => {
  it("a flag counts when it names this round, or the round that just ended (the hook may see the advanced turn)", () => {
    expect(glideFlagValid({ round: 3, turn: 1 }, 3)).toBe(true);
    expect(glideFlagValid({ round: 3, turn: 1 }, 4)).toBe(true);
    expect(glideFlagValid({ round: 3, turn: 1 }, 5)).toBe(false);
    expect(glideFlagValid({ round: 3, turn: 1 }, 2)).toBe(false);
    expect(glideFlagValid({ round: 3, turn: 1 }, undefined)).toBe(true);
    expect(glideFlagValid(undefined, 3)).toBe(false);
    expect(glideFlagValid(null, 3)).toBe(false);
    expect(glideFlagValid({}, 3)).toBe(false);
  });
  it("must fall only when above the ground without a valid glide", () => {
    expect(mustFall({ elevation: 5, flag: undefined, round: 3 })).toBe(true);
    expect(mustFall({ elevation: 5, flag: { round: 3, turn: 1 }, round: 3 })).toBe(false);
    expect(mustFall({ elevation: 0, flag: undefined, round: 3 })).toBe(false);
    expect(mustFall({ elevation: undefined, flag: undefined, round: 3 })).toBe(false);
    expect(mustFall({ elevation: 5, flag: { round: 1, turn: 0 }, round: 3 })).toBe(true);
  });
});

describe("glideFallReduction", () => {
  it.each([[false], [true]])("20 ft for a creature holding the reviewed Glide (live shape %s)", (live) => {
    expect(glideFallReduction(desmohund({ live }).mover.actor)).toBe(20);
  });
  it("0 for the Wereant Disciple's Flying Leap, a drifted Glide, an empty table and no actor", () => {
    expect(glideFallReduction(desmohund({ items: [{ ...structuredClone(slice.wereantDisciple.flyingLeap), id: "w" }] }).mover.actor)).toBe(0);
    const drifted = glideItem(false);
    drifted.system.description.value = "<p>Changed.</p>";
    expect(glideFallReduction(desmohund({ items: [drifted] }).mover.actor)).toBe(0);
    expect(glideFallReduction(desmohund().mover.actor, [])).toBe(0);
    expect(glideFallReduction(null)).toBe(0);
    expect(glideFallReduction({})).toBe(0);
  });
  it("0 for Flying Leap alone (the reduction is read from the Glide text)", () => {
    expect(glideFallReduction(desmohund({ items: [leapItem(false)] }).mover.actor)).toBe(0);
  });
});

describe("glideFallAtEndOfTurn", () => {
  it.each([[5], [10]])("at %i ft with no Glide this turn it drops to the ground: no damage, no Prone", async (elevation) => {
    const h = harness({ elevation });
    await glideFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.mover.token.update).toHaveBeenCalledWith({ elevation: 0 }, { pf2edcScripted: true });
    expect(h.mover.token.elevation).toBe(0);
    expect(h.core.applyFallToCombatant).not.toHaveBeenCalled();
    const note = h.core.postNote.mock.calls[0][0];
    expect(note).toMatch(new RegExp(`falls ${elevation} ft`));
    expect(note).toMatch(/20 ft/);
    expect(note).toMatch(/no damage/);
  });
  it("at 40 ft it takes floor((40 - 20) / 2) = 10 bludgeoning and lands Prone, applied through the core's fall applier", async () => {
    const h = harness({ elevation: 40, live: true });
    await glideFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.core.applyFallToCombatant).toHaveBeenCalledWith(h.combat, h.mover, { formula: "10", damage: 10, damageType: "bludgeoning", prone: true });
    expect(h.mover.token.elevation).toBe(0);
    const note = h.core.postNote.mock.calls[0][0];
    expect(note).toMatch(/falls 40 ft/);
    expect(note).toMatch(/treated as 20 ft/);
    expect(note).toMatch(/10 bludgeoning damage and lands Prone/);
  });
  it("a creature that glided this turn keeps its elevation, and the record is consumed", async () => {
    const h = harness({ elevation: 5, flag: { round: 3, turn: 1 } });
    await glideFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.mover.token.update).not.toHaveBeenCalled();
    expect(h.mover.token.elevation).toBe(5);
    expect(h.core.postNote).not.toHaveBeenCalled();
    expect(h.mover.actor.unsetFlag).toHaveBeenCalledWith(MODULE, GLIDED_FLAG);
  });
  it("a hook that sees the already advanced round still honours the glide of the turn that just ended", async () => {
    const h = harness({ elevation: 5, flag: { round: 3, turn: 4 }, round: 4 });
    await glideFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.mover.token.elevation).toBe(5);
  });
  it("a stale record from two rounds ago does not keep it up", async () => {
    const h = harness({ elevation: 5, flag: { round: 1, turn: 0 }, round: 3 });
    await glideFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.mover.token.elevation).toBe(0);
  });
  it("a creature on the ground does nothing", async () => {
    const h = harness({ elevation: 0 });
    await glideFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.mover.token.update).not.toHaveBeenCalled();
    expect(h.core.postNote).not.toHaveBeenCalled();
  });
  it("stacks Cat Fall's reduction with the Glide's: expert Acrobatics (25) + 20 leaves 55 - 45 = 10 ft, 5 damage", async () => {
    const h = harness({ elevation: 55, rank: 2, withCatFall: true });
    await glideFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.core.applyFallToCombatant.mock.calls[0][2]).toMatchObject({ damage: 5, prone: true });
    expect(h.core.postNote.mock.calls[0][0]).toMatch(/Cat Fall/);
  });
  it("a legendary acrobat lands on its feet whatever the height", async () => {
    const h = harness({ elevation: 100, rank: 4, withCatFall: true });
    await glideFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.core.applyFallToCombatant).not.toHaveBeenCalled();
    expect(h.mover.token.elevation).toBe(0);
  });
  it("only a creature with the reviewed Glide is subject to it: the Wereant Disciple, a flier or a PC at elevation is untouched", async () => {
    for (const items of [[{ ...structuredClone(slice.wereantDisciple.flyingLeap), id: "w" }], []]) {
      const h = harness({ elevation: 20, items });
      await glideFallAtEndOfTurn(h.mover, h.combat, h.core);
      expect(h.mover.token.update).not.toHaveBeenCalled();
      expect(h.mover.token.elevation).toBe(20);
    }
  });
  it("a drifted Glide text is no Glide: no forced fall", async () => {
    const drifted = glideItem(false);
    drifted.system.description.value = "<p>Changed.</p>";
    const h = harness({ elevation: 20, items: [drifted] });
    await glideFallAtEndOfTurn(h.mover, h.combat, h.core);
    expect(h.mover.token.elevation).toBe(20);
  });
  it("never throws: a failing fall applier is reported to be done by hand and the token still lands", async () => {
    const h = harness({ elevation: 40 });
    h.core.applyFallToCombatant.mockRejectedValue(new Error("boom"));
    await expect(glideFallAtEndOfTurn(h.mover, h.combat, h.core)).resolves.toBeUndefined();
    expect(h.mover.token.elevation).toBe(0);
    expect(h.core.postNote.mock.calls[0][0]).toMatch(/by hand/);
  });
  it("never throws: a failing token write, note or flag read", async () => {
    const a = harness({ elevation: 10 });
    a.mover.token.update.mockRejectedValue(new Error("no"));
    await expect(glideFallAtEndOfTurn(a.mover, a.combat, a.core)).resolves.toBeUndefined();
    const b = harness({ elevation: 10 });
    b.core.postNote.mockRejectedValue(new Error("no"));
    await expect(glideFallAtEndOfTurn(b.mover, b.combat, b.core)).resolves.toBeUndefined();
    const c = harness({ elevation: 10 });
    c.mover.actor.getFlag = () => { throw new Error("no"); };
    await expect(glideFallAtEndOfTurn(c.mover, c.combat, c.core)).resolves.toBeUndefined();
    await expect(glideFallAtEndOfTurn(null, null, a.core)).resolves.toBeUndefined();
  });
});

describe("wiring: the core's runGlideFallAtEndOfTurn (the real fall applier)", () => {
  it("a 40 ft fall rolls 10 bludgeoning through the actor's applyDamage and the token lands at 0", async () => {
    const { runGlideFallAtEndOfTurn } = await import("../scripts/dungeon-combat.mjs");
    const h = harness({ elevation: 40, live: true });
    h.mover.combat = h.combat;
    class DamageRoll { constructor(formula) { this.formula = formula; } async evaluate() { return this; } }
    globalThis.CONFIG.Dice.rolls = [DamageRoll];
    globalThis.ChatMessage.getWhisperRecipients = () => [{ id: "gm1" }];
    await runGlideFallAtEndOfTurn(h.mover, h.combat);
    expect(h.mover.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(h.mover.actor.applyDamage.mock.calls[0][0].damage.formula).toBe("10[bludgeoning]");
    expect(h.mover.token.elevation).toBe(0);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ whisper: ["gm1"] }));
  });
});

describe("wiring: module.mjs's pf2e.endTurn hook", () => {
  afterEach(() => {
    for (const k of ["Hooks", "foundry"]) delete globalThis[k];
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  it("runs the fall for the combatant whose turn ended, on the active GM client only", async () => {
    vi.resetModules();
    const hooks = { on: {}, once: {} };
    globalThis.Hooks = { on: (n, fn) => ((hooks.on[n] ??= []).push(fn), 1), once: (n, fn) => ((hooks.once[n] ??= []).push(fn), 1), callAll: () => {}, call: () => {} };
    delete globalThis.game;
    globalThis.foundry = {
      applications: { api: { ApplicationV2: class { render() {} }, HandlebarsApplicationMixin: (B) => B, DialogV2: class {} }, apps: {}, ux: {}, sheets: {}, instances: new Map() },
      utils: {}, data: { fields: {} }, documents: {},
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await import("../scripts/module.mjs");
    const h = harness({ elevation: 10 });
    h.mover.combat = h.combat;
    // The module's own copy of npc-glide.mjs starts with no table: the hook's wrapper loads it (served here from disk).
    vi.stubGlobal("fetch", async (url) => ({ ok: true, json: async () => load(String(url).replace(/^modules\/pf2e-dungeon-crawl\//, "")) }));
    const run = async () => { await Promise.allSettled(hooks.on["pf2e.endTurn"].map((fn) => fn(h.mover, h.combat))); await new Promise((r) => setTimeout(r, 50)); };
    globalThis.game = { users: { activeGM: { isSelf: false } }, user: { isGM: false }, settings: { get: () => undefined }, i18n: { localize: (k) => k }, time: { worldTime: 0 } };
    await run();
    expect(h.mover.token.elevation).toBe(10);
    globalThis.game.users.activeGM.isSelf = true;
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
    await run();
    expect(h.mover.token.elevation).toBe(0);
  }, 60_000);
});
