import { describe, it, expect, vi, beforeEach } from "vitest";

// #1444: Document#setFlag MERGES objects, so a key the pure editors `delete`
// never leaves the stored flag unless it is sent as a `-=key` marker.
// mergeFlag emulates Foundry's mergeObject({performDeletions:true}).
const M = "pf2e-dungeon-crawl";
function mergeFlag(stored, update) {
  const out = structuredClone(stored ?? {});
  for (const [k, v] of Object.entries(update)) {
    if (k.startsWith("-=")) delete out[k.slice(2)];
    else if (v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) {
      out[k] = mergeFlag(out[k], v);
    } else out[k] = structuredClone(v);
  }
  return out;
}
function mergingCombat(table) {
  const flags = { forces: structuredClone(table) };
  const combat = {
    id: "c1",
    combatants: [],
    flags: { [M]: flags },
    getFlag: (m, k) => flags[k],
    setFlag: vi.fn(async (m, k, v) => { flags[k] = mergeFlag(flags[k], v); }),
  };
  return combat;
}

import { applyHostilityEdit, forcesWriteValue } from "../scripts/force-hostility.mjs";
import { applyHostilityEditToCombat } from "../scripts/force-hostility-dialog.mjs";
import { setForceAllied, handleCombatantCreatedForAlliedForce } from "../scripts/force-allied.mjs";

const deps = { resolve: async () => null };
const base = () => ({
  party: { hostility: "players", hostileTo: [] },
  f1: { hostility: "players", hostileTo: [], peaceWith: ["f2"] },
  f2: { hostility: "players", hostileTo: [], peaceWith: ["f1"] },
});

beforeEach(() => {
  globalThis.game = { user: { id: "gm", name: "GM", isGM: true }, i18n: { localize: (k) => k, format: (k) => k }, settings: { get: () => ({}) } };
  globalThis.ui = { notifications: { error: vi.fn() } };
  globalThis.ChatMessage = { getWhisperRecipients: () => [{ id: "gm" }], create: vi.fn(async () => {}) };
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s) } };
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("forcesWriteValue", () => {
  it("marks removed keys at every depth and leaves arrays alone", () => {
    const prev = { a: { peaceWith: ["b"], allied: true, flipped: { t1: 0, t2: -1 }, hostileTo: ["b"] }, gone: { hostility: "all" } };
    const next = { a: { hostileTo: [], flipped: { t2: -1 } } };
    expect(forcesWriteValue(prev, next)).toEqual({
      a: { hostileTo: [], flipped: { t2: -1, "-=t1": null }, "-=peaceWith": null, "-=allied": null },
      "-=gone": null,
    });
  });
  it("is the identity when nothing was removed", () => {
    const t = base();
    expect(forcesWriteValue(t, t)).toEqual(t);
  });
});

describe("removals persist through a merging setFlag (#1444)", () => {
  it("the trap: a plain write of the edited table keeps the deleted key", () => {
    const live = base();
    const { forces: next } = applyHostilityEdit(live, { locks: [{ a: "f1", b: "f2", locked: false }] });
    expect("peaceWith" in next.f1).toBe(false);
    expect(mergeFlag(live, next).f1.peaceWith).toEqual(["f2"]);
  });

  it("unlocking peace through the dialog's apply persists", async () => {
    const combat = mergingCombat(base());
    const res = await applyHostilityEditToCombat(combat, { locks: [{ a: "f1", b: "f2", locked: false }] }, deps);
    expect(res.ok).toBe(true);
    const forces = combat.getFlag(M, "forces");
    expect(forces.f1).not.toHaveProperty("peaceWith");
    expect(forces.f2).not.toHaveProperty("peaceWith");
    expect(forces.f1.hostility).toBe("players");
  });

  it("locking then unlocking one of two locks keeps the other", async () => {
    const t = base();
    t.f1.peaceWith = ["f2", "f3"];
    t.f3 = { hostility: "players", hostileTo: [], peaceWith: ["f1"] };
    const combat = mergingCombat(t);
    await applyHostilityEditToCombat(combat, { locks: [{ a: "f1", b: "f2", locked: false }] }, deps);
    const forces = combat.getFlag(M, "forces");
    expect(forces.f1.peaceWith).toEqual(["f3"]);
    expect(forces.f2).not.toHaveProperty("peaceWith");
    expect(forces.f3.peaceWith).toEqual(["f1"]);
  });

  it("un-allying clears allied and flipped (#1443 shares the trap)", async () => {
    const t = { party: { hostility: "players", hostileTo: [] }, g: { hostility: "players", hostileTo: [], allied: true, flipped: { a: -1 } } };
    const combat = mergingCombat(t);
    combat.combatants = [];
    const r = await setForceAllied(combat, "g", false, { isActiveGm: () => true });
    expect(r.ok).toBe(true);
    const g = combat.getFlag(M, "forces").g;
    expect(g).not.toHaveProperty("allied");
    expect(g).not.toHaveProperty("flipped");
  });

  it("a late joiner added to an allied force's flipped map still merges", async () => {
    const t = { party: { hostility: "players", hostileTo: [] }, g: { hostility: "players", hostileTo: [], allied: true, flipped: { a: -1 } } };
    const combat = mergingCombat(t);
    const token = { id: "n", disposition: -1, flags: { [M]: { forceId: "g" } }, update: vi.fn(async () => {}), actor: { update: vi.fn(async () => {}) } };
    await handleCombatantCreatedForAlliedForce({ token, parent: combat }, { isActiveGm: () => true });
    expect(combat.getFlag(M, "forces").g.flipped).toEqual({ a: -1, n: -1 });
  });
});
