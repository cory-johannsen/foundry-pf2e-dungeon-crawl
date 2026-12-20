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

describe("#3197 the mist and attach default Escape skill rolls open no dialog", () => {
  it("mistDeps(...).rollSkill through executeEscapeMist rolls Athletics with skipDialog or suppressed, MAP modifiers kept", async () => {
    const c = combatant({ type: "npc", skills: skillsOf(), system: {} });
    const deps = { ...mistDeps({ id: "cb" }), markerOf: () => ({ escapeDC: 21 }), free: async () => {} };
    await executeEscapeMist(c, deps, { mapIncrement: 1 });
    expect(calls).toHaveLength(1);
    expect(calls[0].opts).toMatchObject({ dc: { value: 21 }, createMessage: true });
    expect(calls[0].opts.modifiers).toHaveLength(1);
    expect(violations).toEqual([]);
  });
  it("mistDeps rollSkill without MAP, on a player character (skills as an object with .roll)", async () => {
    const c = combatant({ type: "character", skills: skillsOf(), system: {} });
    await mistDeps({ id: "cb" }).rollSkill(c, "acrobatics", 17);
    expect(calls[0].opts).toMatchObject({ dc: { value: 17 }, createMessage: true });
    expect(calls[0].opts.modifiers).toBeUndefined();
    expect(violations).toEqual([]);
  });
  it("liveAttachDeps(...).rollSkill rolls with skipDialog or suppressed, with and without MAP", async () => {
    const c = combatant({ type: "npc", skills: skillsOf(), system: {} });
    const deps = liveAttachDeps({ id: "cb" });
    await deps.rollSkill(c, "athletics", 19);
    await deps.rollSkill(c, "athletics", 19, [{ label: "MAP", modifier: -5 }]);
    expect(calls).toHaveLength(2);
    expect(calls[1].opts.modifiers).toEqual([{ label: "MAP", modifier: -5 }]);
    expect(violations).toEqual([]);
  });
  it("a null actor does not throw and rolls nothing", async () => {
    await mistDeps({ id: "cb" }).rollSkill({ id: "x", actor: null }, "athletics", 10);
    await liveAttachDeps({ id: "cb" }).rollSkill({ id: "x", actor: null }, "athletics", 10);
    expect(calls).toEqual([]);
  });
});

