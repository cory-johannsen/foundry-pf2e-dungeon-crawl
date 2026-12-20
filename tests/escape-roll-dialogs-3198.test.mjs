// The Escape rolls that ran unsuppressed and could open pf2e's check dialog on the GM client.
// The recording stub below stands in for a statistic's / strike variant's `roll`: it records the options passed (the live call shape:
// `{ dc: { value }, createMessage: true, modifiers? }`) and flags a violation when it is called with neither `skipDialog: true` nor
// inside `withDialogsSuppressed` (the user's showCheckDialogs flag false). Nothing else is stubbed beyond the game globals and the actor.
// Live shapes: `actor.skills` an object keyed by slug whose entry has `mod` and `roll`; a strike's `variants` is an Array of `{ roll }`;
// a character's strike is in `system.actions`; `game.user.flags.pf2e.settings.showCheckDialogs` is the flag withDialogsSuppressed flips.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeEscapeMist } from "../scripts/area-move.mjs";
import { mistDeps } from "../scripts/combat-leaves-2.mjs";
import { liveAttachDeps } from "../scripts/attach-rider.mjs";
import { rollUnarmedEscape } from "../scripts/unarmed-escape.mjs";

let calls;
let violations;
const suppressed = () => globalThis.game?.user?.flags?.pf2e?.settings?.showCheckDialogs === false;
/** A roll that records its options and a violation when a dialog could open. */
const recordingRoll = (label, result = { total: 25, degreeOfSuccess: 3, dice: [] }) => vi.fn(async (opts = {}) => {
  calls.push({ label, opts });
  if (opts.skipDialog !== true && !suppressed()) violations.push(label);
  return result;
});
const userFlags = () => ({ pf2e: { settings: { showCheckDialogs: true, showDamageDialogs: true } } });

beforeEach(() => {
  calls = [];
  violations = [];
  const user = { id: "gm1", isGM: true, flags: userFlags() };
  user.update = async (patch) => {
    for (const [k, v] of Object.entries(patch)) {
      const key = k.split(".").pop();
      user.flags.pf2e.settings[key] = v;
    }
  };
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s } };
  globalThis.game = { pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } }, user, users: { activeGM: { isSelf: true } }, messages: { contents: [] }, combats: { contents: [] }, settings: { get: () => ({}) }, i18n: { format: (k) => k, localize: (k) => k } };
});
afterEach(() => { delete globalThis.game; delete globalThis.foundry; });

const skillsOf = (extra = {}) => ({ athletics: { mod: 9, roll: recordingRoll("athletics") }, acrobatics: { mod: 5, roll: recordingRoll("acrobatics") }, ...extra });
const unarmedStrike = (label = "variant", total = 20) => ({
  type: "strike", slug: "fist", totalModifier: 7, modifiers: [], weaponTraits: [{ name: "unarmed" }],
  item: { category: "unarmed" }, variants: [{ roll: recordingRoll(label, { total, dice: [] }) }],
});
const combatant = (actor, id = "c1") => ({ id, name: id, actor, isDefeated: false });

describe("#3198 the unarmed Escape variant roll opens no dialog", () => {
  it("rollUnarmedEscape on a character strike (variants Array) rolls with skipDialog or suppressed", async () => {
    const s = unarmedStrike();
    const c = combatant({ type: "character", system: { actions: [s] } });
    const degree = await rollUnarmedEscape(c, 15, []);
    expect(degree).toBe("success");
    expect(calls[0].opts).toMatchObject({ createMessage: true });
    expect(violations).toEqual([]);
  });
  it("with MAP modifiers they are still passed", async () => {
    const c = combatant({ type: "npc", system: { actions: [unarmedStrike()] } });
    await rollUnarmedEscape(c, 15, [{ label: "MAP", modifier: -5 }]);
    expect(calls[0].opts.modifiers).toEqual([{ label: "MAP", modifier: -5 }]);
    expect(violations).toEqual([]);
  });
  it("the mist and attach defaults reach it when the unarmed Strike is the best statistic", async () => {
    const mk = () => combatant({ type: "npc", skills: { athletics: { mod: 1, roll: recordingRoll("athletics") } }, system: { actions: [unarmedStrike("unarmed")] } });
    const deps = { ...mistDeps({ id: "cb" }), markerOf: () => ({ escapeDC: 15 }), free: async () => {} };
    await executeEscapeMist(mk(), deps);
    await executeEscapeMist(mk(), { ...liveAttachDeps({ id: "cb" }), markerOf: () => ({ escapeDC: 15 }), free: async () => {} });
    expect(calls.map((c) => c.label)).toEqual(["unarmed", "unarmed"]);
    expect(violations).toEqual([]);
  });
  it("a null actor yields null with no roll", async () => {
    expect(await rollUnarmedEscape({ id: "x", actor: null }, 10, [])).toBeNull();
    expect(calls).toEqual([]);
  });
});
