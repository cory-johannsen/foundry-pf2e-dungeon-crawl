import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const LANG = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const loc = (k) => LANG[k] ?? k;
const fmt = (k, d = {}) => loc(k).replace(/\{(\w+)\}/g, (_, n) => d[n] ?? "");

const sideStatus = vi.fn(() => ({ hostilesDefeated: false, partyDefeated: false }));
const autoResolve = vi.fn(async () => null);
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
function fakeRoot({ modes = {}, pairs = [] }) {
  const selects = Object.entries(modes).map(([id, value]) => ({ dataset: { force: id }, value }));
  const boxes = pairs.map(({ a, b, checked, initial, disabled = false }) => ({
    dataset: { a, b, initial: initial ? "1" : "0" }, checked, disabled, title: "",
  }));
  const notes = [];
  return {
    selects, boxes, notes,
    querySelectorAll: (sel) => (sel.includes("select") ? selects : sel.includes("checkbox") ? boxes : notes),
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
    expect(autoResolve).toHaveBeenCalledWith(combat);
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
  it("entry condition: GM + table + >=2 non-party forces", () => {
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
    expect(item.condition()).toBe(false);
    globalThis.game.combat = undefined;
    expect(item.condition()).toBe(false);
  });
});

describe("lang keys", () => {
  it("defines every ForceHostility string", async () => {
    const { readFileSync } = await import("node:fs");
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (const k of ["Title", "Entry", "Mode", "PartyOnly", "Everyone", "Pairs", "Locked", "PartyNote", "EndWarning", "Apply", "Cancel", "WhisperPrefix", "ApplyFailed", "NowHostile", "NowPeace", "Skipped"]) {
      expect(lang[`PF2EDC.Dungeon.Combat.ForceHostility.${k}`], k).toBeTruthy();
    }
  });
});
