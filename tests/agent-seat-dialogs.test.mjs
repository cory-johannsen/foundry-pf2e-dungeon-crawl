import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../scripts/data-loader.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  loadEncounterMaps: vi.fn(async () => []),
}));
vi.mock("../scripts/ui/dungeon-app.mjs", () => ({ skillLabel: (s) => s }));

const { promptChooseAbility, promptChooseOption, promptChooseMany, promptKeepOne } = await import("../scripts/choice-prompts.mjs");
const { chooseEncounterForces, defaultEncounterResult, defaultForce, normalizeForce } = await import("../scripts/encounter-forces-dialog.mjs");
const { wireTraitPickerButtons } = await import("../scripts/trait-picker.mjs");
const { pickCreature } = await import("../scripts/creature-picker-dialog.mjs");
const { showRoomDescriptionPopup } = await import("../scripts/room-description.mjs");

const agent = { id: "u-agent", name: "Agent", isGM: true };
const human = { id: "u-gm", name: "Cory", isGM: true };
let wait;
let logSpy;

/** `seat` true: the Agent user during a hosted run; false: a human GM during the same run. */
function setWorld({ seat }) {
  wait = vi.fn(async () => "shown-result");
  globalThis.foundry = {
    applications: { api: { DialogV2: { wait, prompt: vi.fn(async () => "p"), confirm: vi.fn(async () => true) } } },
    utils: { escapeHTML: (s) => String(s).replace(/</g, "&lt;"), randomID: () => "id" },
  };
  globalThis.game = {
    user: seat ? agent : human,
    users: [agent, human],
    i18n: { localize: (k) => k, format: (k) => k },
    settings: { get: (_m, k) => (k === "dungeonRuns" ? { s1: { hostUserId: "u-p", completed: false } } : "") },
  };
  globalThis.ui = { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } };
}

beforeEach(() => {
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  delete globalThis.game;
  delete globalThis.foundry;
  delete globalThis.ui;
});

const card = { name: "The Tower" };
const OPTS = [
  { value: "a", label: "A", detail: "da" },
  { value: "b", label: "B", detail: "db" },
  { value: "c", label: "C", detail: "dc" },
];

describe("#1269 choice-prompts on the Agent seat (audit: reachable only when the seat owns the card)", () => {
  beforeEach(() => setWorld({ seat: true }));
  it("choose ability -> first ability, no dialog", async () => {
    expect(await promptChooseAbility(card, 2)).toBe("str");
    expect(wait).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith('[pf2e-dungeon-crawl] auto-resolved dialog "The Tower"');
  });
  it("choose option -> first option value", async () => {
    expect(await promptChooseOption(card, "p", OPTS)).toBe("a");
    expect(wait).not.toHaveBeenCalled();
  });
  it("choose many -> the first `count` values", async () => {
    expect(await promptChooseMany(card, "p", OPTS, 2)).toEqual(["a", "b"]);
    expect(await promptChooseMany(card, "p", OPTS, 9)).toEqual(["a", "b", "c"]);
    expect(wait).not.toHaveBeenCalled();
  });
  it("empty option lists resolve to the null / empty contract", async () => {
    expect(await promptChooseOption(card, "p", [])).toBeNull();
    expect(await promptChooseMany(card, "p", [], 2)).toEqual([]);
  });
  it("keep one is destructive (discards the other card): declines with null for the GM-side fallback", async () => {
    expect(await promptKeepOne(card, "p", OPTS)).toBeNull();
    expect(wait).not.toHaveBeenCalled();
  });
});

describe("#1269 choice-prompts off the seat behave exactly as before", () => {
  beforeEach(() => setWorld({ seat: false }));
  it("each dialog renders once via DialogV2.wait with an unchanged config and returns its result", async () => {
    const configs = [];
    wait.mockImplementation(async (c) => (configs.push(c), "R"));
    expect(await promptChooseAbility(card, 2)).toBe("R");
    expect(await promptChooseOption(card, "pick", OPTS)).toBe("R");
    expect(await promptChooseMany(card, "pick", OPTS, 2)).toBe("R");
    expect(await promptKeepOne(card, "pick", OPTS)).toBe("R");
    expect(wait).toHaveBeenCalledTimes(4);
    expect(configs).toMatchSnapshot();
    expect(logSpy).not.toHaveBeenCalled();
  });
  it("a player's own screen, with a run going, is never silenced", async () => {
    globalThis.game.user = { id: "u-p", name: "Agent2", isGM: false };
    await promptChooseOption(card, "p", OPTS);
    expect(wait).toHaveBeenCalledTimes(1);
  });
  it("the Agent user with NO active run is not the seat", async () => {
    globalThis.game.user = agent;
    globalThis.game.settings.get = () => ({});
    await promptChooseOption(card, "p", OPTS);
    expect(wait).toHaveBeenCalledTimes(1);
  });
});

describe("#1269 chooseEncounterForces", () => {
  const api = () => ({ listCreatureTraits: vi.fn(async () => ["undead"]), partyLevel: vi.fn(async () => 3) });
  it("the default result is what an untouched dialog submits", () => {
    expect(defaultEncounterResult()).toEqual({
      difficulty: "moderate",
      budgetMode: "split",
      environments: [],
      scene: { enabled: false, mapId: null, start: "manual" },
      forces: [normalizeForce(defaultForce(0), 0)],
      loot: { items: [], coins: { pp: 0, gp: 0, sp: 0, cp: 0 }, includeNpcGear: false }, // #1562
    });
  });
  it("on the seat: returns the default without touching the api or rendering (relay Generate Encounter proceeds)", async () => {
    setWorld({ seat: true });
    const a = api();
    const out = await chooseEncounterForces({ api: a, scene: null, partySize: 4 });
    expect(out).toEqual(defaultEncounterResult());
    expect(a.listCreatureTraits).not.toHaveBeenCalled();
    expect(wait).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalled();
  });
  it("on the seat each call returns a fresh object", async () => {
    setWorld({ seat: true });
    const a = await chooseEncounterForces({ api: api() });
    const b = await chooseEncounterForces({ api: api() });
    expect(a).not.toBe(b);
    a.forces[0].name = "x";
    expect(b.forces[0].name).toBe("");
  });
  it("off the seat: opens the dialog as before and maps its result", async () => {
    setWorld({ seat: false });
    let config;
    wait.mockImplementation(async (c) => ((config = c), { difficulty: "low", forces: [] }));
    const a = api();
    expect(await chooseEncounterForces({ api: a, scene: null, partySize: 4 })).toEqual({ difficulty: "low", forces: [] });
    expect(a.listCreatureTraits).toHaveBeenCalled();
    expect(config.buttons.map((b) => b.action)).toEqual(["generate", "cancel"]);
    expect(config.rejectClose).toBe(false);
    expect({ ...config, render: typeof config.render, buttons: config.buttons.map((b) => b.action) }).toMatchSnapshot();
    wait.mockImplementation(async () => "cancel");
    expect(await chooseEncounterForces({ api: a, scene: null })).toBeNull();
    wait.mockImplementation(async () => null);
    expect(await chooseEncounterForces({ api: a, scene: null })).toBeNull();
  });
});

describe("#1269 trait picker button", () => {
  function fakeRoot(current) {
    let click;
    const hidden = { value: current.join(",") };
    const summary = { textContent: "" };
    const button = { dataset: { for: "traits", title: "Traits" }, addEventListener: (_e, fn) => (click = fn) };
    const root = {
      querySelectorAll: () => [button],
      querySelector: (sel) => (sel.startsWith('input[type="hidden"]') ? hidden : sel.includes("summary") ? summary : null),
    };
    return { root, hidden, summary, click: () => click() };
  }
  it("on the seat the popup is not opened and the current selection stays", async () => {
    setWorld({ seat: true });
    const f = fakeRoot(["undead"]);
    wireTraitPickerButtons(f.root, ["undead", "fiend"]);
    await f.click();
    expect(wait).not.toHaveBeenCalled();
    expect(f.hidden.value).toBe("undead");
  });
  it("off the seat it opens the popup and writes the picked traits back", async () => {
    setWorld({ seat: false });
    wait.mockImplementation(async () => ["fiend", "undead"]);
    const f = fakeRoot(["undead"]);
    wireTraitPickerButtons(f.root, ["undead", "fiend"]);
    await f.click();
    expect(wait).toHaveBeenCalledTimes(1);
    expect(wait.mock.calls[0][0].window.title).toBe("Traits");
    expect(f.hidden.value).toBe("fiend,undead");
    expect(f.summary.textContent).toBe("fiend, undead");
  });
});

describe("#1269 creature picker", () => {
  const args = { api: { findCreatures: vi.fn() }, traits: [] };
  it("on the seat returns null without a dialog", async () => {
    setWorld({ seat: true });
    expect(await pickCreature(args)).toBeNull();
    expect(wait).not.toHaveBeenCalled();
  });
  it("off the seat opens as before and normalizes a non-object to null", async () => {
    setWorld({ seat: false });
    wait.mockImplementation(async () => "cancel");
    expect(await pickCreature(args)).toBeNull();
    wait.mockImplementation(async () => ({ pack: "p", id: "i" }));
    expect(await pickCreature(args)).toEqual({ pack: "p", id: "i" });
    expect(wait).toHaveBeenCalledTimes(2);
    expect(wait.mock.calls[0][0].buttons.map((b) => b.action)).toEqual(["add", "cancel"]);
  });
});

describe("#1269 room description popup", () => {
  const ARGS = { sceneId: "s", roomId: "r", kind: "narrative" };
  const state = {
    currentRoomId: "r",
    completed: false,
    rooms: { r: { id: "r", kind: "narrative", narrative: { name: "Shrine", playerDescription: "You see.", descriptionShown: false } } },
  };
  it("on the seat it is not shown (information only)", () => {
    setWorld({ seat: true });
    const renderDialog = vi.fn();
    expect(showRoomDescriptionPopup(ARGS, { getRunState: () => state, localize: (k) => k, renderDialog })).toBe(false);
    expect(renderDialog).not.toHaveBeenCalled();
  });
  it("elsewhere it renders exactly as before", () => {
    setWorld({ seat: false });
    const renderDialog = vi.fn();
    expect(showRoomDescriptionPopup(ARGS, { getRunState: () => state, localize: (k) => k, renderDialog })).toBe(true);
    expect(renderDialog).toHaveBeenCalledTimes(1);
    expect(renderDialog.mock.calls[0][0].buttons[0].action).toBe("close");
  });
  it("elsewhere, without an injected renderer, it uses new DialogV2(config).render({force})", () => {
    setWorld({ seat: false });
    const render = vi.fn();
    const Ctor = vi.fn(function (c) { this.config = c; this.render = render; });
    globalThis.foundry.applications.api.DialogV2 = Ctor;
    expect(showRoomDescriptionPopup(ARGS, { getRunState: () => state, localize: (k) => k })).toBe(true);
    expect(Ctor).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledWith({ force: true });
  });
});

describe("#1269 every DialogV2 open in the adopted files goes through seatDialog", () => {
  const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
  const count = (s, re) => (s.match(re) ?? []).length;
  const cases = {
    "choice-prompts.mjs": 4,
    "encounter-forces-dialog.mjs": 3, // the dialog + preset name prompt + preset confirm
    "creature-picker-dialog.mjs": 1,
    "trait-picker.mjs": 1,
    "room-description.mjs": 1,
  };
  for (const [file, n] of Object.entries(cases)) {
    it(`${file}: ${n} seatDialog call(s), imports it, and only touches DialogV2 inside a render seam`, () => {
      const src = read(file);
      expect(src).toMatch(/import \{[^}]*\bseatDialog\b[^}]*\} from ["']\.\/agent-seat\.mjs["']/);
      expect(count(src, /\bseatDialog\(/g)).toBe(n);
      // every real DialogV2 use is a `render: (c) => ...DialogV2...` seam or a lazy `new DialogV2`
      const uses = src.split("\n").filter((l) => /DialogV2\.(wait|prompt|confirm)\(|new DialogV2\(/.test(l) && !/^\s*(\*|\/\/)/.test(l));
      for (const l of uses) expect(l).toMatch(/=>|render/);
    });
  }
  it("the left-alone click-driven dialogs do not use seatDialog", () => {
    for (const f of ["ui/puzzle-stage-dialog.mjs", "ui/trap-disable-dialog.mjs", "ui/skill-challenge-dialog.mjs", "ui/dungeon-app.mjs"]) {
      expect(read(f)).not.toMatch(/seatDialog/);
    }
  });
});
