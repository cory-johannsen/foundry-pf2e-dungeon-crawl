// @vitest-environment jsdom
// #1841: untick hostile + tick Lock peace in ONE Apply.  Ticking Lock peace
// disables the pair's hostile box (applyFormLocks), and readHostilityForm used
// to skip every disabled box, so the "no longer hostile" edit was lost and the
// lock was refused against a still-hostile pair.  The earlier tests fed
// readHostilityForm plain objects; this one drives the real form markup in a
// real DOM, with real clicks and the dialog's own change handler.
import { describe, it, expect, vi } from "vitest";

vi.mock("../scripts/force-allied.mjs", () => ({ setForceAllied: vi.fn() }));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  combatSideStatus: () => ({ hostilesDefeated: false, partyDefeated: false }),
  autoResolveIfDecided: async () => null,
}));

const { hostilityFormHtml, readHostilityForm, applyFormLocks } = await import("../scripts/force-hostility-dialog.mjs");
const { applyHostilityEdit } = await import("../scripts/force-hostility.mjs");

const labels = {
  partyOnly: "Party only", everyone: "Everyone", mode: "Mode", pairs: "Pairs", allied: "Allied",
  lockPeace: "Lock peace", lockPeaceNote: "Peace is locked", alliedNote: "Allied with the party",
  locked: "{force} is hostile to everyone", partyNote: "Party", endWarning: "ends",
};
const names = { f1: "F1", f2: "F2", f3: "F3" };

const table = (over = {}) => ({
  f1: { hostility: "players", hostileTo: ["f2"] },
  f2: { hostility: "players", hostileTo: ["f1"] },
  f3: { hostility: "players", hostileTo: [] },
  ...over,
});

/** The form in a real DOM; every click runs the dialog's change handler. */
function openForm(forces) {
  document.body.innerHTML = hostilityFormHtml({ forces, names, labels });
  const root = document.body;
  root.addEventListener("change", () => applyFormLocks(root, forces, { names, labels }));
  const hostile = (a, b) => root.querySelector(`input[data-a="${a}"][data-b="${b}"]`) ?? root.querySelector(`input[data-a="${b}"][data-b="${a}"]`);
  const lock = (a, b) => root.querySelector(`input[data-lock-a="${a}"][data-lock-b="${b}"]`) ?? root.querySelector(`input[data-lock-a="${b}"][data-lock-b="${a}"]`);
  return { root, hostile, lock };
}

describe("untick hostile and tick Lock peace in one Apply (#1841)", () => {
  it("real clicks: the form emits the pair edit AND the lock", () => {
    const forces = table();
    const f = openForm(forces);
    expect(f.hostile("f1", "f2").checked).toBe(true);
    expect(f.lock("f1", "f2").disabled).toBe(true); // hostile: lock unavailable
    f.hostile("f1", "f2").click(); // untick hostile
    expect(f.lock("f1", "f2").disabled).toBe(false);
    f.lock("f1", "f2").click(); // tick Lock peace
    expect(f.hostile("f1", "f2").disabled).toBe(true); // the premise of the bug

    const edit = readHostilityForm(f.root, forces);
    expect(edit.pairs).toEqual([{ a: expect.any(String), b: expect.any(String), hostile: false }]);
    expect(edit.locks).toEqual([{ a: expect.any(String), b: expect.any(String), locked: true }]);

    const { forces: next, changes } = applyHostilityEdit(forces, edit);
    expect(changes.map((c) => c.kind)).toEqual(["pair", "lock"]);
    expect(next.f1.hostileTo).not.toContain("f2");
    expect(next.f2.hostileTo).not.toContain("f1");
    const peers = [...(next.f1.peaceWith ?? []), ...(next.f2.peaceWith ?? [])];
    expect(peers).toEqual(expect.arrayContaining(["f1", "f2"]));
  });

  it("ticking Lock peace on an already-peaceful pair emits only the lock", () => {
    const forces = table();
    const f = openForm(forces);
    f.lock("f1", "f3").click();
    const edit = readHostilityForm(f.root, forces);
    expect(edit.pairs).toEqual([]);
    expect(edit.locks).toEqual([{ a: expect.any(String), b: expect.any(String), locked: true }]);
  });

  it("re-ticking hostile before applying drops the lock-driven disabled state (no stale edit)", () => {
    const forces = table();
    const f = openForm(forces);
    f.hostile("f1", "f2").click();
    f.lock("f1", "f2").click();
    f.lock("f1", "f2").click(); // untick the lock again
    expect(f.hostile("f1", "f2").disabled).toBe(false);
    f.hostile("f1", "f2").click(); // back to hostile
    expect(readHostilityForm(f.root, forces)).toEqual({ modes: {}, pairs: [] });
  });

  it("a box disabled because the force is Everyone is still skipped", () => {
    const forces = table({ f3: { hostility: "all", hostileTo: [] } });
    const f = openForm(forces);
    const box = f.hostile("f1", "f3");
    expect(box.disabled).toBe(true);
    box.checked = true; // a forced value must not leak out of a hard-disabled box
    expect(readHostilityForm(f.root, forces).pairs.some((p) => [p.a, p.b].includes("f3"))).toBe(false);
  });

  it("a box disabled because a force is allied with the party is still skipped", () => {
    const forces = table({ f1: { hostility: "players", hostileTo: ["f2"], allied: true }, f2: { hostility: "players", hostileTo: ["f1"] } });
    const f = openForm(forces);
    const box = f.hostile("f1", "f2");
    expect(box.disabled).toBe(true);
    box.checked = false;
    expect(readHostilityForm(f.root, forces).pairs).toEqual([]);
  });
});
