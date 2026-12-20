// @vitest-environment jsdom
// #2208 Task 4: "Set loot..." for hand-started fights: menu entry, dialog form, and the flag writes it makes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";

const LANG = JSON.parse(readFileSync(join(process.cwd(), "lang/en.json"), "utf8"));
const loc = (k) => LANG[k] ?? k;

const {
  canSetLoot, setLootFormHtml, readSetLootForm, applyLootEdit, openSetLootDialog, openAndApplySetLoot, setLootMenuItem,
} = await import("../scripts/set-loot-dialog.mjs");
const { payEncounterLoot, lootPaysOnVictory } = await import("../scripts/force-loot.mjs");
const { normalizeLoot, forceLootOf } = await import("../scripts/encounter-loot.mjs");

const M = "pf2e-dungeon-crawl";
const rope = { name: "Rope", type: "equipment", uuid: "Item.r" };
const gem = { name: "Gem", type: "treasure", uuid: "Item.g" };
const L1 = { items: [{ source: rope, quantity: 2 }], coins: { gp: 4 }, includeNpcGear: true };
const L2 = { items: [{ source: gem, quantity: 1 }], coins: { sp: 9 }, includeNpcGear: false };

// Foundry's setFlag/unsetFlag semantics: objects MERGE, `-=key` deletes, unsetFlag removes the key.
function mergeFlag(stored, update) {
  const out = structuredClone(stored ?? {});
  for (const [k, v] of Object.entries(update)) {
    if (k.startsWith("-=")) delete out[k.slice(2)];
    else if (v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) out[k] = mergeFlag(out[k], v);
    else out[k] = structuredClone(v);
  }
  return out;
}
const liveForces = () => ({
  f1: { hostility: "players", hostileTo: [], retaliation: "force", loot: normalizeLoot(L1) },
  f2: { hostility: "all", hostileTo: [], retaliation: "force", allied: true, flipped: { t: -1 } },
});
function mkCombat(flags = {}, { combatants = [], scene = null, id = "c1" } = {}) {
  const f = structuredClone(flags);
  return {
    id,
    combatants,
    scene,
    deleted: false,
    getFlag: vi.fn((m, k) => (m === M ? f[k] : undefined)),
    setFlag: vi.fn(async (m, k, v) => { f[k] = k === "forces" ? mergeFlag(f[k], v) : structuredClone(v); }),
    unsetFlag: vi.fn(async (m, k) => { delete f[k]; }),
    _f: f,
  };
}

beforeEach(() => {
  globalThis.game = { user: { id: "gm", isGM: true }, i18n: { localize: loc, format: (k, d = {}) => loc(k).replace(/\{(\w+)\}/g, (_, n) => d[n] ?? "") } };
  globalThis.ui = { notifications: { error: vi.fn(), warn: vi.fn() } };
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s).replace(/</g, "&lt;").replace(/>/g, "&gt;") }, applications: { api: { DialogV2: { wait: vi.fn(async () => null) } } } };
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("canSetLoot / the menu entry (#2208)", () => {
  it("shows for the GM on a live combat only", () => {
    const c = mkCombat();
    expect(canSetLoot(c, { isGM: true })).toBe(true);
    expect(canSetLoot(c, { isGM: false })).toBe(false);
    expect(canSetLoot(c, null)).toBe(false);
    expect(canSetLoot(undefined, { isGM: true })).toBe(false);
    expect(canSetLoot(null, { isGM: true })).toBe(false);
    expect(canSetLoot({ ...c, deleted: true }, { isGM: true })).toBe(false);
  });
  it("a staged (not started) combat counts", () => {
    expect(canSetLoot({ ...mkCombat(), started: false }, { isGM: true })).toBe(true);
  });
  it("is hidden for a dungeon-room fight on a scene that never pays loot", () => {
    const room = mkCombat({ dungeonSlot: 1 }, { scene: { getFlag: () => undefined } });
    expect(lootPaysOnVictory(room)).toBe(false);
    expect(canSetLoot(room, { isGM: true })).toBe(false);
    const onEnc = mkCombat({ dungeonSlot: 1 }, { scene: { getFlag: (m, k) => (k === "encounterScene" ? { originSceneId: "o" } : undefined) } });
    expect(lootPaysOnVictory(onEnc)).toBe(true);
    expect(lootPaysOnVictory(mkCombat({ encounterId: "e" }))).toBe(true);
  });
  it("setLootMenuItem: name, icon, condition and callback follow the live game", () => {
    const open = vi.fn(async () => null);
    const item = setLootMenuItem({ getGame: () => globalThis.game, open });
    expect(item.name).toBe("PF2EDC.Dungeon.Combat.SetLoot.Entry");
    expect(LANG[item.name]).toBe("Set loot...");
    expect(item.icon).toContain("fa-");
    globalThis.game.combat = mkCombat();
    expect(item.condition()).toBe(true);
    item.callback();
    expect(open).toHaveBeenCalledWith(globalThis.game.combat);
    open.mockClear();
    globalThis.game.user.isGM = false;
    expect(item.condition()).toBe(false);
    item.callback();
    expect(open).not.toHaveBeenCalled();
    globalThis.game.user.isGM = true;
    globalThis.game.combat = undefined;
    expect(item.condition()).toBe(false);
  });
});

describe("setLootFormHtml (#2208)", () => {
  const labels = { title: "Encounter loot", forceTitle: "Force loot", lootLabels: { title: "t", dropHint: "d", quantity: "q", remove: "r", includeGear: "g", coins: { pp: "pp", gp: "gp", sp: "sp", cp: "cp" } } };
  const mount = (flags, names = {}) => {
    const combat = mkCombat(flags);
    document.body.innerHTML = setLootFormHtml({ global: normalizeLoot(flags.loot), forces: flags.forces ?? null, names, labels });
    return combat;
  };
  it("pre-fills the encounter-wide list and each force's list from the flags", () => {
    mount({ loot: L2, forces: liveForces() }, { f1: "Goblins" });
    expect(document.querySelector('[name="force-__encounter__-lootSp"]').value).toBe("9");
    expect(document.querySelector('[name="force-f1-lootGp"]').value).toBe("4");
    expect(document.querySelector('[name="force-f1-lootQty0"]').value).toBe("2");
    expect(document.querySelector('[name="force-f1-lootIncludeGear"]').checked).toBe(true);
    expect(document.body.textContent).toContain("Goblins");
    expect(document.body.textContent).toContain("f2"); // no name: the id
  });
  it("a combat with no forces table shows only the encounter-wide section", () => {
    mount({ loot: L2 });
    expect(document.querySelectorAll("[data-force]")).toHaveLength(1);
    expect(document.querySelector("[data-force]").dataset.force).toBe("__encounter__");
  });
  it("a malformed table and the party entry show no force sections", () => {
    for (const forces of [[], "junk", { party: { hostility: "players", hostileTo: [] } }]) {
      document.body.innerHTML = setLootFormHtml({ global: normalizeLoot(), forces, names: {}, labels });
      expect(document.querySelectorAll("[data-force]")).toHaveLength(1);
    }
  });
  it("escapes a force name", () => {
    mount({ forces: liveForces() }, { f1: "<b>x</b>" });
    expect(document.body.innerHTML).not.toContain("<b>x</b>");
  });
  it("readSetLootForm reads each section back (the dropped rows come from the items map)", () => {
    mount({ loot: L2, forces: liveForces() });
    document.querySelector('[name="force-f1-lootGp"]').value = "11";
    document.querySelector('[name="force-f1-lootQty0"]').value = "6";
    const r = readSetLootForm(document.body, { f1: L1.items, __encounter__: L2.items }, ["f1", "f2"]);
    expect(r.global).toEqual(normalizeLoot(L2));
    expect(r.perForce.f1).toEqual(normalizeLoot({ ...L1, coins: { gp: 11 }, items: [{ source: rope, quantity: 6 }] }));
    expect(r.perForce.f2).toEqual(normalizeLoot());
  });
});

describe("applyLootEdit (#2208)", () => {
  const E = normalizeLoot();
  it("writes a new encounter-wide list and a new force list, one setFlag each", async () => {
    const c = mkCombat({ forces: liveForces() });
    const r = await applyLootEdit(c, { global: normalizeLoot(L2), perForce: { f2: normalizeLoot(L1) } });
    expect(r).toMatchObject({ ok: true, changed: true });
    expect(c.setFlag).toHaveBeenCalledTimes(2);
    expect(c._f.loot).toEqual(normalizeLoot(L2));
    expect(forceLootOf(c._f.forces, "f2")).toEqual(normalizeLoot(L1));
  });
  it("replaces an existing list", async () => {
    const c = mkCombat({ loot: L1, forces: liveForces() });
    await applyLootEdit(c, { global: normalizeLoot(L2), perForce: { f1: normalizeLoot(L2) } });
    expect(c._f.loot).toEqual(normalizeLoot(L2));
    expect(forceLootOf(c._f.forces, "f1")).toEqual(normalizeLoot(L2));
  });
  it("clears an emptied list: unsetFlag for loot, a -=loot marker for a force", async () => {
    const c = mkCombat({ loot: L1, forces: liveForces() });
    await applyLootEdit(c, { global: E, perForce: { f1: E } });
    expect(c.unsetFlag).toHaveBeenCalledWith(M, "loot");
    expect(c._f).not.toHaveProperty("loot");
    expect(c.setFlag.mock.calls.filter((a) => a[1] === "forces")).toHaveLength(1);
    expect(c.setFlag.mock.calls.find((a) => a[1] === "forces")[2].f1).toEqual({ "-=loot": null, hostility: "players", hostileTo: [], retaliation: "force" });
    expect(c._f.forces.f1).not.toHaveProperty("loot");
  });
  it("the checkbox alone is not a list: emptied means cleared", async () => {
    const c = mkCombat({ forces: liveForces() });
    await applyLootEdit(c, { global: { ...E, includeNpcGear: true }, perForce: { f1: { ...E, includeNpcGear: true } } });
    expect(c._f.forces.f1).not.toHaveProperty("loot");
    expect(c._f).not.toHaveProperty("loot");
  });
  it("skips a no-op edit: nothing is written", async () => {
    const c = mkCombat({ loot: L1, forces: liveForces() });
    const r = await applyLootEdit(c, { global: normalizeLoot(L1), perForce: { f1: normalizeLoot(L1), f2: E } });
    expect(r).toMatchObject({ ok: true, changed: false });
    expect(c.setFlag).not.toHaveBeenCalled();
    expect(c.unsetFlag).not.toHaveBeenCalled();
  });
  it("an empty edit on a combat with no list writes nothing (no unsetFlag of a missing flag)", async () => {
    const c = mkCombat({});
    await applyLootEdit(c, { global: E, perForce: {} });
    expect(c.unsetFlag).not.toHaveBeenCalled();
    expect(c.setFlag).not.toHaveBeenCalled();
  });
  it("leaves the other force keys intact and ignores unknown forces and the party", async () => {
    const c = mkCombat({ forces: liveForces() });
    await applyLootEdit(c, { global: E, perForce: { f2: normalizeLoot(L2), nope: normalizeLoot(L1), party: normalizeLoot(L1) } });
    expect(c._f.forces.f2).toMatchObject({ hostility: "all", hostileTo: [], retaliation: "force", allied: true, flipped: { t: -1 } });
    expect(Object.keys(c._f.forces).sort()).toEqual(["f1", "f2"]);
    expect(c._f.forces.f1.loot).toEqual(normalizeLoot(L1)); // untouched
  });
  it("reads the LIVE table at apply time (a retaliation written while the dialog was open survives)", async () => {
    const c = mkCombat({ forces: liveForces() });
    c._f.forces.f1.hostileTo = ["f2"]; // changed after the dialog opened
    await applyLootEdit(c, { global: E, perForce: { f1: normalizeLoot(L2) } });
    expect(c._f.forces.f1.hostileTo).toEqual(["f2"]);
  });
  it("a combat with no forces table: a perForce edit is ignored, the encounter list is written", async () => {
    const c = mkCombat({});
    await applyLootEdit(c, { global: normalizeLoot(L1), perForce: { f1: normalizeLoot(L2) } });
    expect(c._f.loot).toEqual(normalizeLoot(L1));
    expect(c._f).not.toHaveProperty("forces");
  });
  it("a failed write reports ok:false, tells the GM and does not throw", async () => {
    const c = mkCombat({ forces: liveForces() });
    c.setFlag = vi.fn(async () => { throw new Error("x"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await applyLootEdit(c, { global: normalizeLoot(L1), perForce: {} });
    err.mockRestore();
    expect(r.ok).toBe(false);
    expect(ui.notifications.error).toHaveBeenCalledWith(loc("PF2EDC.Dungeon.Combat.SetLoot.ApplyFailed"));
  });
  it("junk edits do nothing", async () => {
    const c = mkCombat({ loot: L1 });
    for (const e of [null, undefined, "x", {}]) await applyLootEdit(c, e);
    expect(c.setFlag).not.toHaveBeenCalled();
    expect(c.unsetFlag).not.toHaveBeenCalled();
  });
});

describe("openSetLootDialog / openAndApplySetLoot (#2208)", () => {
  it("opens through DialogV2 with the pre-filled form and resolves to the form's edit", async () => {
    const c = mkCombat({ loot: L2, forces: liveForces() });
    let cfg;
    const render = vi.fn(async (config) => { cfg = config; return { global: normalizeLoot(L1), perForce: {} }; });
    const edit = await openSetLootDialog(c, { render, isSeat: () => false });
    expect(edit).toEqual({ global: normalizeLoot(L1), perForce: {} });
    expect(cfg.window.title).toBe(loc("PF2EDC.Dungeon.Combat.SetLoot.Title"));
    expect(cfg.content).toContain("force-f1-lootGp");
    expect(cfg.content).toContain('value="9"');
    expect(cfg.buttons.map((b) => b.action)).toEqual(["apply", "cancel"]);
  });
  it("the Agent seat gets no dialog", async () => {
    const render = vi.fn();
    expect(await openSetLootDialog(mkCombat({}), { render, isSeat: () => true })).toBe(null);
    expect(render).not.toHaveBeenCalled();
  });
  it("cancel writes nothing; apply writes what the dialog returned", async () => {
    const c = mkCombat({});
    await openAndApplySetLoot(c, { open: async () => null });
    expect(c.setFlag).not.toHaveBeenCalled();
    await openAndApplySetLoot(c, { open: async () => ({ global: normalizeLoot(L1), perForce: {} }) });
    expect(c._f.loot).toEqual(normalizeLoot(L1));
  });
  it("a missing combat does nothing", async () => {
    expect(await openAndApplySetLoot(null, { open: async () => ({}) })).toBe(null);
  });
});

describe("end to end: the written flags are what payEncounterLoot pays (#2208)", () => {
  const M2 = M;
  const mk = (forceId, alive = false) => {
    const flags = { [M2]: { forceId } };
    return { id: `c-${forceId}${alive}`, isDefeated: !alive, token: { disposition: -1, flags, getFlag: (m, k) => flags[m]?.[k] }, actor: { id: `a-${forceId}${alive}`, system: { attributes: { hp: { value: alive ? 3 : 0 } } } }, getFlag: () => undefined };
  };
  it("a hand-set encounter list and force list pay on a victory; a cleared one does not", async () => {
    const a = mk("f1"), b = mk("f2");
    const combat = mkCombat({ forces: { f1: { hostility: "players", hostileTo: [], retaliation: "force" }, f2: { hostility: "players", hostileTo: [], retaliation: "force" } } }, { combatants: [a, b] });
    await applyLootEdit(combat, { global: normalizeLoot({ coins: { gp: 1 } }), perForce: { f1: normalizeLoot({ coins: { gp: 2 } }), f2: normalizeLoot({ coins: { gp: 3 } }) } });
    const move = vi.fn(async () => ({ items: 0, coins: true, coinText: "1 gp" }));
    await payEncounterLoot(combat, [a, b], { id: "party" }, { move });
    expect(move.mock.calls.map((c) => c[2].loot.coins.gp)).toEqual([1, 2, 3]);
    await applyLootEdit(combat, { global: normalizeLoot(), perForce: { f1: normalizeLoot(), f2: normalizeLoot() } });
    move.mockClear();
    await payEncounterLoot(combat, [a, b], { id: "party" }, { move });
    expect(move.mock.calls).toEqual([[[a, b], { id: "party" }, undefined]]); // today's single call
  });
});
