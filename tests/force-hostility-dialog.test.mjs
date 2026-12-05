import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const LANG = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const loc = (k) => LANG[k] ?? k;
const fmt = (k, d = {}) => loc(k).replace(/\{(\w+)\}/g, (_, n) => d[n] ?? "");

const sideStatus = vi.fn(() => ({ hostilesDefeated: false, partyDefeated: false }));
const autoResolve = vi.fn(async () => null);
const setForceAllied = vi.fn(async () => ({ ok: true, flipped: [] }));
vi.mock("../scripts/force-allied.mjs", () => ({ setForceAllied: (...a) => setForceAllied(...a) }));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  combatSideStatus: (...a) => sideStatus(...a),
  autoResolveIfDecided: (...a) => autoResolve(...a),
}));

const {
  hostilityFormHtml, readHostilityForm, applyFormLocks, applyHostilityEditToCombat, wouldEndCombat,
  openForceHostilityDialog, openAndApplyForceHostility, forceHostilityMenuItem, forceNamesFor,
} = await import("../scripts/force-hostility-dialog.mjs");

const M = "pf2e-dungeon-crawl";
const table = () => ({
  u: { hostility: "all", hostileTo: [] },
  g: { hostility: "players", hostileTo: [], retaliation: "attackerOnly" },
  b: { hostility: "players", hostileTo: ["x"], retaliation: "victimOnly" },
  x: { hostility: "players", hostileTo: ["b"] },
});
const names = { u: "Undead", g: "Goblins", b: "Ban<dits>", x: "Xs" };
const labels = {
  partyOnly: "Party only", everyone: "Everyone", mode: "Mode", pairs: "Pairs",
  locked: "{force} is hostile to everyone; set it to Party only to edit this pair",
  partyNote: "Party: always hostile (not editable)", endWarning: "This would end the combat",
};

function mkCombat(t, { grudges } = {}) {
  const flags = { forces: t, ...(grudges ? { grudges } : {}) };
  return {
    id: "c1",
    combatants: [],
    getFlag: vi.fn((m, k) => flags[k]),
    setFlag: vi.fn(async (m, k, v) => { flags[k] = v; }),
    _flags: flags,
  };
}

let created, errors;
beforeEach(() => {
  created = [];
  errors = [];
  sideStatus.mockReturnValue({ hostilesDefeated: false, partyDefeated: false });
  autoResolve.mockReset();
  setForceAllied.mockReset();
  setForceAllied.mockResolvedValue({ ok: true, flipped: [] });
  autoResolve.mockResolvedValue(null);
  globalThis.game = { user: { id: "gm", name: "GM", isGM: true }, i18n: { localize: loc, format: fmt }, settings: { get: () => ({}) } };
  globalThis.ui = { notifications: { error: vi.fn((m) => errors.push(m)) } };
  globalThis.ChatMessage = { getWhisperRecipients: () => [{ id: "gm" }], create: vi.fn(async (d) => { created.push(d); }) };
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s).replace(/</g, "&lt;").replace(/>/g, "&gt;") }, applications: { api: { DialogV2: { wait: vi.fn(async () => null) } } } };
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("hostilityFormHtml", () => {
  it("renders a row per force, checked existing pairs, locked cells with the explanation, escaped names", () => {
    const html = hostilityFormHtml({ forces: table(), names, labels });
    expect(html).toContain('name="mode-g"');
    expect(html).toContain("Ban&lt;dits&gt;");
    expect(html).not.toContain("Ban<dits>");
    // b-x already hostile (retaliation) -> checked, enabled
    expect(html).toMatch(/<input[^>]*data-a="b"[^>]*data-b="x"[^>]*checked(?![^>]*disabled)[^>]*>|<input[^>]*data-b="x"[^>]*data-a="b"[^>]*checked/);
    // u is `all` -> its pairs disabled, with the note
    expect(html).toMatch(/<input[^>]*data-a="u"[^>]*data-b="g"[^>]*disabled/);
    expect(html).toContain("Undead is hostile to everyone; set it to Party only to edit this pair");
    expect(html).toContain(labels.partyNote);
    expect(html).not.toContain(labels.endWarning);
    expect(hostilityFormHtml({ forces: table(), names, labels, endWarning: true })).toContain(labels.endWarning);
  });
});

/** Minimal DOM stand-in for a rendered form. */
function fakeRoot({ modes = {}, pairs = [], allied = [], locks = [] }) {
  const lockBoxes = locks.map(({ a, b, checked, initial, disabled = false }) => ({
    dataset: { lockA: a, lockB: b, initial: initial ? "1" : "0" }, checked, disabled, title: "",
  }));
  const selects = Object.entries(modes).map(([id, value]) => ({ dataset: { force: id }, value, disabled: false, title: "" }));
  const alliedBoxes = allied.map(({ id, checked, initial }) => ({ dataset: { allied: id, initial: initial ? "1" : "0" }, checked }));
  const boxes = pairs.map(({ a, b, checked, initial, disabled = false }) => ({
    dataset: { a, b, initial: initial ? "1" : "0" }, checked, disabled, title: "",
  }));
  const notes = [];
  return {
    selects, boxes, notes, alliedBoxes, lockBoxes,
    querySelectorAll: (sel) => (sel.includes("data-lock-a") ? lockBoxes : sel.includes("data-allied") ? alliedBoxes : sel.includes("select") ? selects : sel.includes("checkbox") ? boxes : notes),
  };
}

describe("readHostilityForm", () => {
  it("emits only changed modes and pairs (untouched fields never clobber a concurrent write)", () => {
    const root = fakeRoot({
      modes: { u: "all", g: "all", b: "players", x: "players" },
      pairs: [
        { a: "g", b: "b", checked: true, initial: false },
        { a: "b", b: "x", checked: true, initial: true },
        { a: "g", b: "x", checked: false, initial: false },
        { a: "u", b: "g", checked: true, initial: false, disabled: true },
      ],
    });
    expect(readHostilityForm(root, table())).toEqual({
      modes: { g: "all" },
      pairs: [{ a: "g", b: "b", hostile: true }],
    });
  });
  it("emits an unchecked retaliation pair as a removal", () => {
    const root = fakeRoot({ modes: {}, pairs: [{ a: "b", b: "x", checked: false, initial: true }] });
    expect(readHostilityForm(root, table()).pairs).toEqual([{ a: "b", b: "x", hostile: false }]);
  });
});

describe("applyFormLocks", () => {
  it("re-evaluates locks from the form's pending modes", () => {
    const root = fakeRoot({
      modes: { u: "players", g: "all", b: "players", x: "players" },
      pairs: [{ a: "u", b: "g", checked: false, initial: false }, { a: "b", b: "x", checked: true, initial: true }, { a: "u", b: "b", checked: false, initial: false, disabled: true }],
    });
    applyFormLocks(root, table(), { names, labels });
    expect(root.boxes[0].disabled).toBe(true); // g now all
    expect(root.boxes[0].title).toContain("Goblins is hostile to everyone");
    expect(root.boxes[1].disabled).toBe(false);
    expect(root.boxes[2].disabled).toBe(false); // u switched to players -> unlocked
  });
});

describe("wouldEndCombat", () => {
  it("mirrors combatSideStatus", () => {
    expect(wouldEndCombat({})).toBe(false);
    sideStatus.mockReturnValue({ hostilesDefeated: true, partyDefeated: false });
    expect(wouldEndCombat({})).toBe(true);
    sideStatus.mockReturnValue({ hostilesDefeated: false, partyDefeated: true });
    expect(wouldEndCombat({})).toBe(true);
  });
});

describe("applyHostilityEditToCombat", () => {
  it("re-reads the live table, applies only the GM's edit, one write; retaliation and grudges untouched", async () => {
    const t = table();
    const grudges = [["token:a", "token:b"]];
    const combat = mkCombat(t, { grudges });
    // a retaliation pairing lands while the dialog is open
    combat._flags.forces = { ...t, g: { ...t.g, hostileTo: ["x"] }, x: { ...t.x, hostileTo: ["b", "g"] } };
    const res = await applyHostilityEditToCombat(combat, { modes: { u: "players" }, pairs: [{ a: "b", b: "x", hostile: false }] });
    expect(res.ok).toBe(true);
    expect(combat.setFlag).toHaveBeenCalledTimes(1);
    const [mod, key, written] = combat.setFlag.mock.calls[0];
    expect([mod, key]).toEqual([M, "forces"]);
    expect(written.g.hostileTo).toEqual(["x"]); // concurrent pair survives
    expect(written.x.hostileTo).toEqual(["g"]);
    expect(written.u.hostility).toBe("players");
    expect(written.g.retaliation).toBe("attackerOnly");
    expect(written.b.retaliation).toBe("victimOnly");
    expect(combat.setFlag.mock.calls.every((c) => c[1] !== "grudges")).toBe(true);
    expect(combat._flags.grudges).toEqual([["token:a", "token:b"]]);
  });

  it("skips the write when nothing changes, and does not run the combat-end check", async () => {
    const combat = mkCombat(table());
    const res = await applyHostilityEditToCombat(combat, { modes: { g: "players" }, pairs: [] });
    expect(res).toMatchObject({ ok: true, changed: false });
    expect(combat.setFlag).not.toHaveBeenCalled();
    expect(autoResolve).not.toHaveBeenCalled();
    expect(created).toEqual([]);
  });

  it("whispers the GM a one-line record", async () => {
    const combat = mkCombat(table());
    await applyHostilityEditToCombat(combat, { modes: { u: "players" }, pairs: [{ a: "g", b: "b", hostile: true }] }, { nameOf: (id) => names[id] });
    expect(created).toHaveLength(1);
    expect(created[0].whisper).toEqual(["gm"]);
    expect(created[0].content).toContain("Undead -&gt; Party only; Goblins-Ban&lt;dits&gt; now hostile");
  });

  it("runs the combat-end check after the write and hands the result to the caller", async () => {
    const combat = mkCombat(table());
    const result = { outcome: "victory", dungeonSlot: 2, scene: {} };
    autoResolve.mockResolvedValue(result);
    const onResolved = vi.fn();
    const order = [];
    combat.setFlag.mockImplementation(async () => { order.push("write"); });
    autoResolve.mockImplementation(async () => { order.push("check"); return result; });
    await applyHostilityEditToCombat(combat, { modes: { u: "players" } }, { onResolved });
    expect(order).toEqual(["write", "check"]);
    expect(autoResolve).toHaveBeenCalledWith(combat, { anyGm: true });
    expect(onResolved).toHaveBeenCalledWith(result);
  });

  it("a rejected setFlag notifies, leaves the table, no whisper and no combat-end check", async () => {
    const combat = mkCombat(table());
    combat.setFlag.mockRejectedValue(new Error("nope"));
    const res = await applyHostilityEditToCombat(combat, { modes: { u: "players" } });
    expect(res).toMatchObject({ ok: false, reason: "write-failed" });
    expect(errors).toHaveLength(1);
    expect(created).toEqual([]);
    expect(autoResolve).not.toHaveBeenCalled();
    expect(combat._flags.forces).toEqual(table());
  });

  it("is a no-op returning no-table for a missing or malformed table", async () => {
    for (const bad of [null, undefined, [], "x"]) {
      const combat = mkCombat(bad);
      expect(await applyHostilityEditToCombat(combat, { modes: { u: "all" } })).toEqual({ ok: false, reason: "no-table" });
      expect(combat.setFlag).not.toHaveBeenCalled();
    }
  });
});

describe("forceNamesFor", () => {
  it("uses the forceName token flag, else the id", () => {
    const combat = {
      combatants: [{ token: { disposition: -1, flags: { [M]: { forceId: "g", forceName: "Goblins" } } } }],
    };
    expect(forceNamesFor(combat, ["g", "zz"])).toEqual({ g: "Goblins", zz: "zz" });
  });
});

describe("openForceHostilityDialog / seat", () => {
  it("opens a DialogV2 off the seat; Cancel/close returns null and writes nothing", async () => {
    const combat = mkCombat(table());
    const render = vi.fn(async () => null);
    const res = await openForceHostilityDialog(combat, { render, isSeat: () => false });
    expect(res).toBeNull();
    expect(render).toHaveBeenCalledTimes(1);
    const cfg = render.mock.calls[0][0];
    expect(cfg.buttons.map((b) => b.action)).toEqual(["apply", "cancel"]);
    expect(cfg.content).toContain("mode-g");
    expect(combat.setFlag).not.toHaveBeenCalled();
  });
  it("on the agent seat it does not render and returns null", async () => {
    const combat = mkCombat(table());
    const render = vi.fn(async () => "x");
    expect(await openForceHostilityDialog(combat, { render, isSeat: () => true })).toBeNull();
    expect(render).not.toHaveBeenCalled();
    expect(globalThis.foundry.applications.api.DialogV2.wait).not.toHaveBeenCalled();
  });
  it("the apply button reads the form into an edit", async () => {
    const combat = mkCombat(table());
    const render = vi.fn(async (cfg) => cfg.buttons[0].callback({}, {}, { element: fakeRoot({ modes: { g: "all" }, pairs: [] }) }));
    const edit = await openForceHostilityDialog(combat, { render, isSeat: () => false });
    expect(edit).toEqual({ modes: { g: "all" }, pairs: [] });
  });
});

describe("openAndApplyForceHostility + menu entry", () => {
  it("applies the dialog's edit; a null edit does nothing", async () => {
    const combat = mkCombat(table());
    await openAndApplyForceHostility(combat, { open: async () => null });
    expect(combat.setFlag).not.toHaveBeenCalled();
    await openAndApplyForceHostility(combat, { open: async () => ({ modes: { u: "players" }, pairs: [] }) });
    expect(combat.setFlag).toHaveBeenCalledTimes(1);
  });
  it("entry condition: GM + table + >=1 non-party force (#1443)", () => {
    const item = forceHostilityMenuItem({ getGame: () => globalThis.game, onResolved: vi.fn() });
    expect(item.name).toBe("PF2EDC.Dungeon.Combat.ForceHostility.Entry");
    expect(item.icon).toContain("fa-people-arrows");
    globalThis.game.combat = mkCombat(table());
    expect(item.condition()).toBe(true);
    globalThis.game.user.isGM = false;
    expect(item.condition()).toBe(false);
    globalThis.game.user.isGM = true;
    globalThis.game.combat = mkCombat(null);
    expect(item.condition()).toBe(false);
    globalThis.game.combat = mkCombat({ g: { hostility: "players", hostileTo: [] } });
    expect(item.condition()).toBe(true);
    globalThis.game.combat = mkCombat({ party: { hostility: "players", hostileTo: [] } });
    expect(item.condition()).toBe(false);
    globalThis.game.combat = undefined;
    expect(item.condition()).toBe(false);
  });
});

describe("lang keys", () => {
  it("defines every ForceHostility string", async () => {
    const { readFileSync } = await import("node:fs");
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (const k of ["Title", "Entry", "Mode", "PartyOnly", "Everyone", "Pairs", "Locked", "PartyNote", "EndWarning", "Apply", "Cancel", "WhisperPrefix", "ApplyFailed", "NowHostile", "NowPeace", "Skipped", "Allied", "AlliedNote", "AlliedChange", "NoLongerAllied", "AlliedFailed", "LockPeace", "LockPeaceNote", "LockPeaceAllNote", "LockPeaceAlliedNote", "LockPeaceHostileNote", "PeaceLocked", "PeaceUnlocked"]) {
      expect(lang[`PF2EDC.Dungeon.Combat.ForceHostility.${k}`], k).toBeTruthy();
    }
  });
});

// ---- #1443: allied control ---------------------------------------------------
const alliedLabels = { ...labels, allied: "Allied with party", alliedNote: "Allied: hostility settings are off" };
const alliedTable = () => ({ ...table(), g: { ...table().g, allied: true, flipped: { t1: -1 } } });

describe("#1443 forceNamesFor with friendly tokens", () => {
  it("names a force whose tokens are all friendly (allied)", () => {
    const combat = { combatants: [{ token: { disposition: 1, flags: { [M]: { forceId: "g", forceName: "Goblins" } } } }] };
    expect(forceNamesFor(combat, ["g"])).toEqual({ g: "Goblins" });
  });
});

describe("#1443 hostilityFormHtml allied control", () => {
  it("shows an Allied with party checkbox per non-party force, checked when allied", () => {
    const html = hostilityFormHtml({ forces: alliedTable(), names, labels: alliedLabels });
    for (const id of ["u", "g", "b", "x"]) expect(html).toMatch(new RegExp(`<input[^>]*data-allied="${id}"`));
    expect(html).toContain("Allied with party");
    expect(html).toMatch(/<input[^>]*data-allied="g"[^>]*checked/);
    expect(html).not.toMatch(/<input[^>]*data-allied="b"[^>]*checked/);
  });
  it("disables the mode select and pair boxes of an allied force with the note; the allied box stays enabled", () => {
    const html = hostilityFormHtml({ forces: alliedTable(), names, labels: alliedLabels });
    expect(html).toMatch(/<select[^>]*name="mode-g"[^>]*disabled/);
    expect(html).not.toMatch(/<select[^>]*name="mode-b"[^>]*disabled/);
    expect(html).toMatch(/<input[^>]*data-a="g"[^>]*data-b="b"[^>]*disabled/);
    expect(html).toContain("Allied: hostility settings are off");
    expect(html).not.toMatch(/<input[^>]*data-allied="g"[^>]*disabled/);
  });
  it("renders for a single non-party force", () => {
    const html = hostilityFormHtml({ forces: { g: { hostility: "players", hostileTo: [] } }, names, labels: alliedLabels });
    expect(html).toMatch(/<input[^>]*data-allied="g"/);
  });
});

describe("#1443 readHostilityForm allied", () => {
  it("emits only changed allied checkboxes, and omits the key when none changed", () => {
    const root = fakeRoot({ modes: {}, pairs: [], allied: [{ id: "g", checked: true, initial: false }, { id: "b", checked: false, initial: false }] });
    expect(readHostilityForm(root, table())).toEqual({ modes: {}, pairs: [], allied: { g: true } });
    const none = fakeRoot({ modes: {}, pairs: [], allied: [{ id: "g", checked: false, initial: false }] });
    expect(readHostilityForm(none, table())).toEqual({ modes: {}, pairs: [] });
  });
  it("emits an un-allying", () => {
    const root = fakeRoot({ modes: {}, pairs: [], allied: [{ id: "g", checked: false, initial: true }] });
    expect(readHostilityForm(root, alliedTable()).allied).toEqual({ g: false });
  });
  it("skips a disabled mode select", () => {
    const root = fakeRoot({ modes: { g: "all" }, pairs: [] });
    root.selects[0].disabled = true;
    expect(readHostilityForm(root, table()).modes).toEqual({});
  });
});

describe("#1443 applyFormLocks with allied", () => {
  it("locks the mode select and pairs of a force pending allied, and unlocks them when unchecked", () => {
    const root = fakeRoot({
      modes: { g: "players", b: "players" },
      pairs: [{ a: "g", b: "b", checked: false, initial: false }, { a: "b", b: "x", checked: true, initial: true }],
      allied: [{ id: "g", checked: true, initial: false }],
    });
    applyFormLocks(root, table(), { names, labels: alliedLabels });
    expect(root.selects[0].disabled).toBe(true);
    expect(root.selects[1].disabled).toBe(false);
    expect(root.boxes[0].disabled).toBe(true);
    expect(root.boxes[1].disabled).toBe(false);
    root.alliedBoxes[0].checked = false;
    applyFormLocks(root, alliedTable(), { names, labels: alliedLabels });
    expect(root.selects[0].disabled).toBe(false);
    expect(root.boxes[0].disabled).toBe(false);
  });
});

describe("#1443 applyHostilityEditToCombat allied", () => {
  const oneHostile = () => ({
    g: { hostility: "players", hostileTo: [] },
    h: { hostility: "players", hostileTo: [] },
  });
  it("calls setForceAllied once, whispers a line, and runs resolve", async () => {
    const combat = mkCombat(table());
    const res = await applyHostilityEditToCombat(combat, { allied: { g: true } }, { nameOf: (id) => names[id] });
    expect(setForceAllied).toHaveBeenCalledTimes(1);
    expect(setForceAllied).toHaveBeenCalledWith(combat, "g", true);
    expect(res).toMatchObject({ ok: true, changed: true });
    expect(res.changes).toEqual([{ kind: "allied", id: "g", allied: true }]);
    expect(created).toHaveLength(1);
    expect(created[0].content).toContain("Goblins");
    expect(created[0].content).toContain(loc("PF2EDC.Dungeon.Combat.ForceHostility.AlliedChange"));
    expect(autoResolve).toHaveBeenCalledWith(combat, { anyGm: true });
  });
  it("applies mode/pair edits first, then allied, then the combat-end check last", async () => {
    const combat = mkCombat(table());
    const order = [];
    combat.setFlag.mockImplementation(async () => { order.push("write"); });
    setForceAllied.mockImplementation(async () => { order.push("allied"); return { ok: true, flipped: [] }; });
    autoResolve.mockImplementation(async () => { order.push("check"); return null; });
    await applyHostilityEditToCombat(combat, { modes: { u: "players" }, allied: { g: true } });
    expect(order).toEqual(["write", "allied", "check"]);
  });
  it("flipping the last hostile force ends in victory: resolve runs after the flip and its result is handed on", async () => {
    const combat = mkCombat(oneHostile());
    const result = { outcome: "victory", dungeonSlot: 1, scene: {} };
    const order = [];
    setForceAllied.mockImplementation(async () => { order.push("allied"); return { ok: true, flipped: ["t"] }; });
    autoResolve.mockImplementation(async () => { order.push("check"); return result; });
    const onResolved = vi.fn();
    const res = await applyHostilityEditToCombat(combat, { allied: { g: true, h: true } }, { onResolved });
    expect(order).toEqual(["allied", "allied", "check"]);
    expect(res.resolved).toBe(result);
    expect(onResolved).toHaveBeenCalledWith(result);
  });
  it("un-allying calls setForceAllied(false); a no-op allied entry is skipped", async () => {
    const combat = mkCombat(alliedTable());
    await applyHostilityEditToCombat(combat, { allied: { g: false, b: false } });
    expect(setForceAllied).toHaveBeenCalledTimes(1);
    expect(setForceAllied).toHaveBeenCalledWith(combat, "g", false);
  });
  it("skips the party and unknown forces", async () => {
    const combat = mkCombat(table());
    const res = await applyHostilityEditToCombat(combat, { allied: { party: true, zzz: true } });
    expect(setForceAllied).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ok: true, changed: false });
  });
  it("a failed setForceAllied notifies, records no change line and still resolves other edits", async () => {
    const combat = mkCombat(table());
    setForceAllied.mockResolvedValue({ ok: false, flipped: [], reason: "not-gm" });
    const res = await applyHostilityEditToCombat(combat, { allied: { g: true } });
    expect(errors).toHaveLength(1);
    expect(res.changes).toEqual([]);
    expect(created).toEqual([]);
    expect(autoResolve).not.toHaveBeenCalled();
  });
});

describe("#1443 wouldEndCombat with a pending allied edit", () => {
  const mkTok = (id, disposition, forceId) => ({ id, disposition, flags: { [M]: { forceId } } });
  const mkCombatant = (id, token, isDefeated = false) => ({ id, token, isDefeated, getFlag: () => undefined });
  it("evaluates combatSideStatus on the table and tokens as if the allied edit applied", () => {
    const g1 = mkCombatant("c1", mkTok("t1", -1, "g"));
    const p1 = mkCombatant("c2", { id: "tp", disposition: 1, flags: {} });
    const combat = { combatants: [g1, p1], getFlag: (m, k) => (k === "forces" ? { g: { hostility: "players", hostileTo: [] } } : undefined) };
    let seen;
    sideStatus.mockImplementation((c) => {
      seen = c;
      const hostile = [...c.combatants].filter((x) => x.token.disposition === -1);
      return { hostilesDefeated: hostile.length > 0 && hostile.every((x) => x.isDefeated), partyDefeated: false };
    });
    expect(wouldEndCombat(combat)).toBe(false);
    // the only living hostile is allied -> no hostile remains standing -> the fight ends
    g1.isDefeated = false;
    sideStatus.mockImplementation((c) => {
      seen = c;
      const hostile = [...c.combatants].filter((x) => x.token.disposition === -1);
      return { hostilesDefeated: hostile.length === 0, partyDefeated: false };
    });
    expect(wouldEndCombat(combat, { allied: { g: true } })).toBe(true);
    expect([...seen.combatants].find((x) => x.id === "c1").token.disposition).toBe(1);
    expect(seen.getFlag(M, "forces").g.allied).toBe(true);
    // original objects are untouched
    expect(g1.token.disposition).toBe(-1);
  });
});

// ---- #1444: lock peace control -------------------------------------------------
const lockLabels = {
  ...alliedLabels, lockPeace: "Lock peace", lockPeaceNote: "Attacks here won't make them hostile.",
  lockPeaceAllNote: "A force hostile to everyone cannot be locked.", lockPeaceAlliedNote: "An allied force cannot be locked.",
  lockPeaceHostileNote: "Only a pair at peace can be locked.",
};
const lockedTable = () => {
  const t = table();
  t.g.peaceWith = ["b"]; t.b.peaceWith = ["g"];
  return t;
};
const lockBoxTag = (html, a, b) => html.match(new RegExp(`<input[^>]*data-lock-a="${a}"[^>]*data-lock-b="${b}"[^>]*>`))?.[0];
const pairBoxTag = (html, a, b) => html.match(new RegExp(`<input[^>]*data-a="${a}"[^>]*data-b="${b}"[^>]*>`))?.[0];

describe("#1444 hostilityFormHtml lock control", () => {
  it("a pair at peace has an enabled unchecked lock box titled with the note", () => {
    const tag = lockBoxTag(hostilityFormHtml({ forces: table(), names, labels: lockLabels }), "g", "x");
    expect(tag).toBeTruthy();
    expect(tag).not.toMatch(/disabled|checked/);
    expect(tag).toContain('title="Attacks here won&#39;t make them hostile."'.replace("&#39;", "'"));
  });
  it("a locked pair renders the lock box checked and the hostile box disabled", () => {
    const html = hostilityFormHtml({ forces: lockedTable(), names, labels: lockLabels });
    expect(lockBoxTag(html, "g", "b")).toMatch(/checked/);
    expect(lockBoxTag(html, "g", "b")).not.toMatch(/disabled/);
    expect(pairBoxTag(html, "g", "b")).toMatch(/disabled/);
  });
  it("a hostile pair renders the lock box disabled with the hostile note", () => {
    const tag = lockBoxTag(hostilityFormHtml({ forces: table(), names, labels: lockLabels }), "b", "x");
    expect(tag).toMatch(/disabled/);
    expect(tag).toContain("Only a pair at peace can be locked.");
  });
  it("a pair with an all force renders the lock box disabled with the all note", () => {
    const tag = lockBoxTag(hostilityFormHtml({ forces: table(), names, labels: lockLabels }), "u", "g");
    expect(tag).toMatch(/disabled/);
    expect(tag).toContain("A force hostile to everyone cannot be locked.");
  });
  it("a pair with an allied force renders the lock box disabled with the allied note", () => {
    const tag = lockBoxTag(hostilityFormHtml({ forces: alliedTable(), names, labels: lockLabels }), "g", "x");
    expect(tag).toMatch(/disabled/);
    expect(tag).toContain("An allied force cannot be locked.");
  });
  it("a stored but inert lock shows checked and disabled", () => {
    const t = lockedTable(); t.g.allied = true;
    const tag = lockBoxTag(hostilityFormHtml({ forces: t, names, labels: lockLabels }), "g", "b");
    expect(tag).toMatch(/checked/);
    expect(tag).toMatch(/disabled/);
  });
});

describe("#1444 readHostilityForm locks", () => {
  it("emits locks only for a changed lock box", () => {
    const root = fakeRoot({ modes: {}, pairs: [], locks: [
      { a: "g", b: "x", checked: true, initial: false },
      { a: "g", b: "b", checked: true, initial: true },
      { a: "b", b: "x", checked: true, initial: false, disabled: true },
    ] });
    expect(readHostilityForm(root, table())).toEqual({ modes: {}, pairs: [], locks: [{ a: "g", b: "x", locked: true }] });
  });
  it("emits an unlock and omits the key when nothing changed", () => {
    const root = fakeRoot({ modes: {}, pairs: [], locks: [{ a: "g", b: "b", checked: false, initial: true }] });
    expect(readHostilityForm(root, lockedTable()).locks).toEqual([{ a: "g", b: "b", locked: false }]);
    const none = fakeRoot({ modes: {}, pairs: [], locks: [{ a: "g", b: "x", checked: false, initial: false }] });
    expect(readHostilityForm(none, table())).toEqual({ modes: {}, pairs: [] });
  });
});

describe("#1444 applyFormLocks with lock boxes", () => {
  const rootFor = ({ hostile, lock }) => fakeRoot({
    modes: { g: "players", x: "players" },
    pairs: [{ a: "g", b: "x", checked: hostile, initial: false }],
    locks: [{ a: "g", b: "x", checked: lock, initial: false }],
  });
  it("disables the lock box when the hostile box is ticked", () => {
    const root = rootFor({ hostile: true, lock: false });
    applyFormLocks(root, table(), { names, labels: lockLabels });
    expect(root.lockBoxes[0].disabled).toBe(true);
    expect(root.lockBoxes[0].title).toBe(lockLabels.lockPeaceHostileNote);
    expect(root.boxes[0].disabled).toBe(false);
  });
  it("disables the hostile box when the lock box is ticked", () => {
    const root = rootFor({ hostile: false, lock: true });
    applyFormLocks(root, table(), { names, labels: lockLabels });
    expect(root.boxes[0].disabled).toBe(true);
    expect(root.lockBoxes[0].disabled).toBe(false);
  });
  it("leaves both enabled when neither is ticked, and disables the lock for a pending all force", () => {
    const root = rootFor({ hostile: false, lock: false });
    applyFormLocks(root, table(), { names, labels: lockLabels });
    expect(root.boxes[0].disabled).toBe(false);
    expect(root.lockBoxes[0].disabled).toBe(false);
    root.selects[0].value = "all";
    applyFormLocks(root, table(), { names, labels: lockLabels });
    expect(root.lockBoxes[0].disabled).toBe(true);
    expect(root.lockBoxes[0].title).toBe(lockLabels.lockPeaceAllNote);
  });
  it("disables the lock box for a pending allied force", () => {
    const root = rootFor({ hostile: false, lock: false });
    root.alliedBoxes.push({ dataset: { allied: "g", initial: "0" }, checked: true });
    applyFormLocks(root, table(), { names, labels: lockLabels });
    expect(root.lockBoxes[0].disabled).toBe(true);
    expect(root.lockBoxes[0].title).toBe(lockLabels.lockPeaceAlliedNote);
  });
});

describe("#1444 applyHostilityEditToCombat lock", () => {
  it("writes peaceWith on both entries and whispers peace locked", async () => {
    const combat = mkCombat(table());
    const res = await applyHostilityEditToCombat(combat, { locks: [{ a: "g", b: "x", locked: true }] }, { nameOf: (id) => names[id] });
    expect(res.changed).toBe(true);
    const written = combat._flags.forces;
    expect(written.g.peaceWith).toEqual(["x"]);
    expect(written.x.peaceWith).toEqual(["g"]);
    expect(written.g.retaliation).toBe("attackerOnly");
    expect(created[0].content).toContain("peace locked");
  });
  it("whispers peace unlocked", async () => {
    const combat = mkCombat(lockedTable());
    await applyHostilityEditToCombat(combat, { locks: [{ a: "g", b: "b", locked: false }] }, { nameOf: (id) => names[id] });
    expect(combat._flags.forces.g).not.toHaveProperty("peaceWith");
    expect(created[0].content).toContain("peace unlocked");
  });
});
