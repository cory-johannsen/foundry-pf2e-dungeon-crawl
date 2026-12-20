// The Escape rolls that ran unsuppressed and could open pf2e's check dialog on the GM client.
// The recording stub below stands in for a statistic's / strike variant's `roll`: it records the options passed (the live call shape:
// `{ dc: { value }, createMessage: true, modifiers? }`) and flags a violation when it is called with neither `skipDialog: true` nor
// inside `withDialogsSuppressed` (the user's showCheckDialogs flag false). Nothing else is stubbed beyond the game globals and the actor.
// Live shapes: `actor.skills` an object keyed by slug whose entry has `mod` and `roll`; a strike's `variants` is an Array of `{ roll }`;
// a character's strike is in `system.actions`; `game.user.flags.pf2e.settings.showCheckDialogs` is the flag withDialogsSuppressed flips.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { attemptEscapeFromGrab } from "../scripts/dungeon-combat.mjs";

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

describe("#3196 Liberating Step's default Escape roll opens no dialog", () => {
  it("attemptEscapeFromGrab with no injected roll rolls the better skill with skipDialog or suppressed", async () => {
    const ally = combatant({ type: "character", skills: skillsOf(), itemTypes: {}, items: [], system: {} }, "ally");
    const orc = combatant({ type: "npc", skills: { athletics: { mod: 8, dc: { value: 18 } } } }, "orc");
    const combat = { combatants: [ally, orc] };
    await attemptEscapeFromGrab(combat, ally, { grabberId: "orc", escapeDc: 20 }, {});
    expect(calls.map((c) => c.label)).toEqual(["athletics"]);
    expect(calls[0].opts).toMatchObject({ dc: { value: 20 }, createMessage: true });
    expect(violations).toEqual([]);
  });
  it("a null actor skills slot is handled (no roll, no violation)", async () => {
    const ally = combatant({ type: "character", skills: {}, itemTypes: {}, items: [], system: {} }, "ally");
    const res = await attemptEscapeFromGrab({ combatants: [ally] }, ally, { grabberId: "orc", escapeDc: 20 }, {});
    expect(res.freed).toBe(false);
    expect(violations).toEqual([]);
  });
});

