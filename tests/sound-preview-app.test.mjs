// #600: SoundPreviewApp -- GM-only preview menu. Guards that a preview click
// never broadcasts to players, and that the menu is registered GM-restricted.
import { describe, it, expect, vi, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

vi.mock("../scripts/audio.mjs", () => ({ playSound: vi.fn() }));

const priorFoundry = globalThis.foundry;
globalThis.foundry = {
  applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (Base) => Base } },
};

const { SoundPreviewApp, setBrowseForTests } = await import("../scripts/ui/sound-preview-app.mjs");
const { playSound } = await import("../scripts/audio.mjs");
const { soundPreviewEntries } = await import("../scripts/dungeon-sound.mjs");
const { SHORTLIST, SLOT_DEFAULTS, CONDITION_SLUGS, conditionSlotKey, validateOverrides } = await import("../scripts/sound-slots.mjs");

const priorGame = globalThis.game;
afterAll(() => {
  globalThis.foundry = priorFoundry;
  globalThis.game = priorGame;
});

describe("SoundPreviewApp", () => {
  const path = "modules/pf2e-dungeon-crawl/assets/sounds/door-open.ogg";

  it("play action plays the clicked path locally, never broadcast to players", () => {
    playSound.mockClear();
    SoundPreviewApp.DEFAULT_OPTIONS.actions.play({}, { dataset: { soundPath: path } });
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound).toHaveBeenCalledWith(path, { broadcast: false });
  });

  it("play action does nothing without a sound path", () => {
    playSound.mockClear();
    SoundPreviewApp.DEFAULT_OPTIONS.actions.play({}, { dataset: {} });
    SoundPreviewApp.DEFAULT_OPTIONS.actions.play({}, undefined);
    expect(playSound).not.toHaveBeenCalled();
  });

  it("_prepareContext lists every previewable sound with its pool, default and candidates (#2120)", async () => {
    const ctx = await new SoundPreviewApp()._prepareContext();
    const entries = soundPreviewEntries();
    expect(ctx.sounds.map((r) => r.key)).toEqual(entries.map((r) => r.key));
    expect(ctx.sounds).toHaveLength(Object.keys(SLOT_DEFAULTS).length); // computed: other tickets add slots
    const heal = ctx.sounds.find((r) => r.key === "heal");
    expect(heal.path).toBe(entries.find((r) => r.key === "heal").path);
    expect(heal.defaults).toEqual([heal.path]);
    expect(heal.pool).toEqual([heal.path]);
    expect(heal.overridden).toBe(false);
  });
});

describe("reaction slots in the preview (#2236)", () => {
  it("lists the three reaction slots and renders an empty-pool named slot without throwing", async () => {
    setup();
    setBrowseForTests(async () => ({ files: [], dirs: [] }));
    const ctx = await new SoundPreviewApp()._prepareContext();
    for (const k of ["reactionUsed", "reactionShieldBlock", "reactionReactiveStrike"]) expect(ctx.sounds.some((r) => r.key === k)).toBe(true);
    const named = ctx.sounds.find((r) => r.key === "reactionShieldBlock");
    expect(named.defaults).toEqual([]);
    expect(named.pool).toEqual([]);
    expect(named.poolRows).toEqual([]);
    expect(named.overridden).toBe(false);
    expect(ctx.sounds.find((r) => r.key === "reactionUsed").pool).toHaveLength(1);
  });
});

describe("condition slots in the preview (#2235)", () => {
  const ctxOf = async () => {
    setup();
    setBrowseForTests(async () => ({ files: [], dirs: [] }));
    return new SoundPreviewApp()._prepareContext();
  };
  it("has two groups: the existing rows unchanged, then one Conditions row per condition slot (count computed)", async () => {
    const ctx = await ctxOf();
    expect(ctx.groups).toHaveLength(2);
    const [main, conds] = ctx.groups;
    expect(main.label).toBe("");
    expect(conds.rows).toHaveLength(CONDITION_SLUGS.length);
    expect(conds.rows.map((r) => r.key)).toEqual(CONDITION_SLUGS.map(conditionSlotKey));
    expect(main.rows.some((r) => r.key.startsWith("condition."))).toBe(false);
    expect(main.rows.length + conds.rows.length).toBe(ctx.sounds.length);
    expect(main.rows.map((r) => r.key)).toEqual(soundPreviewEntries().filter((r) => r.group !== "conditions").map((r) => r.key));
  });
  it("a condition row has no path (no Play button) and no pool; other rows keep theirs", async () => {
    const ctx = await ctxOf();
    const prone = ctx.sounds.find((r) => r.key === "condition.prone");
    expect(prone.path).toBeUndefined();
    expect(prone.poolRows).toEqual([]);
    expect(prone.overridden).toBe(false);
    expect(ctx.sounds.find((r) => r.key === "heal").path).toBeTruthy();
  });
  it("candidates exist only for the shortlisted conditions", async () => {
    setup();
    setBrowseForTests(async (f) => ({ files: [`${f}/a.ogg`], dirs: [] }));
    const ctx = await new SoundPreviewApp()._prepareContext();
    expect(ctx.sounds.find((r) => r.key === "condition.prone").candidates).toEqual([]);
    expect(ctx.sounds.find((r) => r.key === "condition.quickened").candidates).toHaveLength(1);
    expect(ctx.sounds.find((r) => r.key === "condition.blinded").candidates).toHaveLength(1);
  });
  it("useThis and addToPool on condition.prone store the override and keep the dotted key through validateOverrides", async () => {
    setup();
    const C = "modules/psfx/library/conditions/boon/a.ogg";
    const D = "modules/psfx/library/conditions/boon/b.ogg";
    await act("useThis", new SoundPreviewApp(), { slot: "condition.prone", soundPath: C });
    expect(stored).toEqual({ "condition.prone": [C] });
    await act("addToPool", new SoundPreviewApp(), { slot: "condition.prone", soundPath: D });
    expect(stored).toEqual({ "condition.prone": [C, D] });
    expect(validateOverrides(JSON.parse(JSON.stringify(stored))).overrides).toEqual({ "condition.prone": [C, D] });
    const row = (await new SoundPreviewApp()._prepareContext()).sounds.find((r) => r.key === "condition.prone");
    expect(row.overridden).toBe(true);
    expect(row.poolRows.map((r) => r.path)).toEqual([C, D]);
  });
});

const PACK = "modules/psfx/library/1st-level-spells/cure-wounds";
const A = `${PACK}/a.ogg`;
const B = `${PACK}/b.ogg`;
let stored;
let isGM;
let set;
function setup() {
  stored = {};
  isGM = true;
  set = vi.fn(async (_m, _k, v) => {
    stored = v;
  });
  globalThis.game = {
    user: { get isGM() { return isGM; } },
    settings: { get: vi.fn(() => stored), set },
  };
  setBrowseForTests(null);
}
const act = (name, app, dataset) => SoundPreviewApp.DEFAULT_OPTIONS.actions[name].call(app, {}, { dataset });

describe("override actions (#2120)", () => {
  it("useThis stores a single-file override", async () => {
    setup();
    await act("useThis", new SoundPreviewApp(), { slot: "heal", soundPath: A });
    expect(stored).toEqual({ heal: [A] });
  });
  it("addToPool builds a pool, ignoring duplicates and disallowed paths", async () => {
    setup();
    const app = new SoundPreviewApp();
    await act("addToPool", app, { slot: "heal", soundPath: A });
    await act("addToPool", app, { slot: "heal", soundPath: B });
    await act("addToPool", app, { slot: "heal", soundPath: A });
    await act("addToPool", app, { slot: "heal", soundPath: "modules/other/x.ogg" });
    await act("addToPool", app, { slot: "nope", soundPath: A });
    expect(stored).toEqual({ heal: [A, B] });
  });
  it("addToPool stops at 40 paths", async () => {
    setup();
    stored = { heal: Array.from({ length: 40 }, (_, i) => `modules/psfx/s${i}.ogg`) };
    await act("addToPool", new SoundPreviewApp(), { slot: "heal", soundPath: A });
    expect(stored.heal).toHaveLength(40);
    expect(stored.heal).not.toContain(A);
  });
  it("removeFromPool drops one path, and the slot when it was the last", async () => {
    setup();
    stored = { heal: [A, B] };
    await act("removeFromPool", new SoundPreviewApp(), { slot: "heal", soundPath: A });
    expect(stored).toEqual({ heal: [B] });
    await act("removeFromPool", new SoundPreviewApp(), { slot: "heal", soundPath: B });
    expect(stored).toEqual({});
  });
  it("resetSlot removes only that slot; clearAll empties the setting", async () => {
    setup();
    stored = { heal: [A], doorOpen: [B] };
    await act("resetSlot", new SoundPreviewApp(), { slot: "heal" });
    expect(stored).toEqual({ doorOpen: [B] });
    await act("clearAll", new SoundPreviewApp(), {});
    expect(stored).toEqual({});
  });
  it("a non-GM changes nothing", async () => {
    setup();
    isGM = false;
    stored = { doorOpen: [B] };
    for (const name of ["useThis", "addToPool", "removeFromPool", "resetSlot", "clearAll"]) {
      await act(name, new SoundPreviewApp(), { slot: "heal", soundPath: A });
    }
    expect(set).not.toHaveBeenCalled();
  });
  it("play still never broadcasts", () => {
    setup();
    playSound.mockClear();
    SoundPreviewApp.DEFAULT_OPTIONS.actions.play({}, { dataset: { soundPath: A } });
    expect(playSound).toHaveBeenCalledWith(A, { broadcast: false });
  });
});

describe("candidates (#2120)", () => {
  it("lists browsed file names for a shortlisted slot, capped at 60 per folder, audio files only", async () => {
    setup();
    const files = Array.from({ length: 80 }, (_, i) => `${PACK}/f${i}.ogg`).concat([`${PACK}/readme.txt`]);
    const browse = vi.fn(async (folder) => ({ files: folder === PACK ? files : [], dirs: [] }));
    setBrowseForTests(browse);
    const ctx = await new SoundPreviewApp()._prepareContext();
    const heal = ctx.sounds.find((r) => r.key === "heal");
    expect(browse).toHaveBeenCalledWith(PACK);
    expect(heal.candidates).toHaveLength(60);
    expect(heal.candidates[0]).toEqual({ path: `${PACK}/f0.ogg`, name: "f0.ogg" });
    expect(heal.packMissing).toBe(false);
  });
  it("browses a bundle folder whose name has a space and lists its files (#2326)", async () => {
    setup();
    const F = "modules/gAudioBundle-3/src/Monsters";
    const browse = vi.fn(async (f) => (f === F ? { files: [`${F}/Troll_Monster_Death_01.ogg`, `${F}/notes.txt`], dirs: [] } : { files: [], dirs: [] }));
    setBrowseForTests(browse);
    const ctx = await new SoundPreviewApp()._prepareContext();
    expect(browse).toHaveBeenCalledWith(F);
    const death = ctx.sounds.find((r) => r.key === "creatureDeath");
    expect(death.candidates).toEqual([{ path: `${F}/Troll_Monster_Death_01.ogg`, name: "Troll_Monster_Death_01.ogg" }]);
    expect(death.packMissing).toBe(false);
  });
  it("filters bundle candidates by the slot's name pattern, with the live URL-encoded browse shape (#2326)", async () => {
    setup();
    const F = "modules/gAudioBundle-3/src/Monsters";
    const names = ["Troll_Monster_Death_01", "Troll_Monster_Growl_Long_05", "Zombie_Groan_Pitched_Down_6", "Monster_Yeti_Breathe_05"];
    const enc = (n) => `${F}/${encodeURIComponent(n)}.ogg`;
    setBrowseForTests(async (f) => (f === F ? { files: names.map(enc), dirs: [] } : { files: [], dirs: [] }));
    const ctx = await new SoundPreviewApp()._prepareContext();
    const death = ctx.sounds.find((r) => r.key === "creatureDeath");
    expect(death.candidates).toEqual([{ path: enc("Troll_Monster_Death_01"), name: "Troll_Monster_Death_01.ogg" }]);
    expect(death.packMissing).toBe(false);
  });
  it("a bundle folder whose files all fail the pattern lists nothing but is not 'missing'", async () => {
    setup();
    const F = "modules/gAudioBundle-3/src/Monsters";
    setBrowseForTests(async (f) => (f === F ? { files: [`${F}/Monster_Yeti_Breathe_05.ogg`], dirs: [] } : { files: [], dirs: [] }));
    const ctx = await new SoundPreviewApp()._prepareContext();
    const death = ctx.sounds.find((r) => r.key === "creatureDeath");
    expect(death.candidates).toEqual([]);
    expect(death.packMissing).toBe(false);
  });
  it("recurses into nested sub-folders (impacts/slashing -> v1/, doors/clean -> wooden/)", async () => {
    setup();
    const L = "modules/psfx/library";
    const tree = {
      [`${L}/impacts/slashing`]: { files: [], dirs: [`${L}/impacts/slashing/v1`] },
      [`${L}/impacts/slashing/v1`]: { files: [`${L}/impacts/slashing/v1/a.ogg`, `${L}/impacts/slashing/v1/n.txt`], dirs: [] },
      [`${L}/weapon-attacks/sword`]: { files: [], dirs: [] },
      [`${L}/doors/clean`]: { files: [], dirs: [`${L}/doors/clean/wooden`] },
      [`${L}/doors/clean/wooden`]: { files: [`${L}/doors/clean/wooden/b.ogg`], dirs: [] },
    };
    setBrowseForTests(async (f) => tree[f] ?? { files: [], dirs: [] });
    const ctx = await new SoundPreviewApp()._prepareContext();
    expect(ctx.sounds.find((r) => r.key === "strikeHitSlashing").candidates.map((c) => c.path)).toEqual([
      `${L}/impacts/slashing/v1/a.ogg`,
    ]);
    const door = ctx.sounds.find((r) => r.key === "doorOpen");
    expect(door.candidates.map((c) => c.path)).toEqual([`${L}/doors/clean/wooden/b.ogg`]);
    expect(door.packMissing).toBe(false);
  });
  it("stops recursing past 4 sub-folder levels", async () => {
    setup();
    const dirAt = (n) => `${PACK}${"/d".repeat(n)}`;
    // files at the folder itself stop the descent, so make the top folder empty
    const orig = async (f) => {
      const n = (f.slice(PACK.length).match(/\/d/g) ?? []).length;
      return { files: n === 4 ? [`${f}/deep.ogg`] : [], dirs: [dirAt(n + 1)] };
    };
    setBrowseForTests(orig);
    let ctx = await new SoundPreviewApp()._prepareContext();
    expect(ctx.sounds.find((r) => r.key === "heal").candidates.map((c) => c.name)).toEqual(["deep.ogg"]);
    setBrowseForTests(async (f) => {
      const n = (f.slice(PACK.length).match(/\/d/g) ?? []).length;
      return { files: n === 5 ? [`${f}/toodeep.ogg`] : [], dirs: [dirAt(n + 1)] };
    });
    ctx = await new SoundPreviewApp()._prepareContext();
    expect(ctx.sounds.find((r) => r.key === "heal").candidates).toEqual([]);
  });
  it("caps nested results at 60 and drops disallowed paths from every level", async () => {
    setup();
    setBrowseForTests(async (f) =>
      f === PACK
        ? { files: [], dirs: [`${PACK}/v1`, `${PACK}/v2`] }
        : {
            files: Array.from({ length: 50 }, (_, i) => `${f}/f${i}.ogg`).concat(["modules/evil/x.ogg", `${f}/../y.ogg`]),
            dirs: [],
          },
    );
    const heal = (await new SoundPreviewApp()._prepareContext()).sounds.find((r) => r.key === "heal");
    expect(heal.candidates).toHaveLength(60);
    expect(heal.candidates.every((c) => c.path.startsWith("modules/psfx/") && !c.path.includes(".."))).toBe(true);
  });
  it("a sub-folder that cannot be listed is skipped, not thrown", async () => {
    setup();
    setBrowseForTests(async (f) => {
      if (f === PACK) return { files: [], dirs: [`${PACK}/bad`, `${PACK}/ok`] };
      if (f.endsWith("/bad")) throw new Error("nope");
      return { files: [`${f}/z.ogg`], dirs: [] };
    });
    const heal = (await new SoundPreviewApp()._prepareContext()).sounds.find((r) => r.key === "heal");
    expect(heal.candidates.map((c) => c.name)).toEqual(["z.ogg"]);
  });
  it("an empty folder reports packMissing (no sounds found), not only a throwing browse", async () => {
    setup();
    setBrowseForTests(async () => ({ files: [], dirs: [] }));
    const heal = (await new SoundPreviewApp()._prepareContext()).sounds.find((r) => r.key === "heal");
    expect(heal.packMissing).toBe(true);
  });
  it("the packMissing text no longer claims the pack is not installed", () => {
    const lang = JSON.parse(readFileSync(fileURLToPath(new URL("../lang/en.json", import.meta.url)), "utf8"));
    const t = lang["PF2EDC.SoundPreview.PackNotInstalled"];
    expect(t).toMatch(/no sounds found at the shortlisted folders/i);
    expect(t).not.toMatch(/not installed/i);
  });
  it("a failing browse gives no candidates and packMissing, never an exception", async () => {
    setup();
    setBrowseForTests(async () => {
      throw new Error("no such folder");
    });
    const ctx = await new SoundPreviewApp()._prepareContext();
    const heal = ctx.sounds.find((r) => r.key === "heal");
    expect(heal.candidates).toEqual([]);
    expect(heal.packMissing).toBe(true);
    const generic = ctx.sounds.find((r) => r.key === "strikeCriticalMiss");
    expect(generic.packMissing).toBe(false);
    expect(SHORTLIST.strikeCriticalMiss).toBeUndefined();
  });
  it("shows the current override as the pool and flags it", async () => {
    setup();
    setBrowseForTests(async () => ({ files: [], dirs: [] }));
    stored = { heal: [A, B] };
    const ctx = await new SoundPreviewApp()._prepareContext();
    const heal = ctx.sounds.find((r) => r.key === "heal");
    expect(heal.pool).toEqual([A, B]);
    expect(heal.overridden).toBe(true);
    expect(ctx.isGM).toBe(true);
  });
});

describe("settings-menu registration", () => {
  it("module.mjs registers the soundPreview menu GM-restricted with SoundPreviewApp", () => {
    const src = readFileSync(
      fileURLToPath(new URL("../scripts/module.mjs", import.meta.url)),
      "utf8",
    );
    const start = src.indexOf('registerMenu(MODULE_ID, "soundPreview"');
    expect(start).toBeGreaterThan(-1);
    const block = src.slice(start, src.indexOf("});", start));
    expect(block).toContain("restricted: true");
    expect(block).toContain("type: SoundPreviewApp");
  });
});
