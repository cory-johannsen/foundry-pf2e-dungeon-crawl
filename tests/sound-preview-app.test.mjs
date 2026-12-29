// #600: SoundPreviewApp -- GM-only preview menu. Guards that a preview click
// never broadcasts to players, and that the menu is registered GM-restricted.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

vi.mock("../scripts/audio.mjs", () => ({ playSound: vi.fn() }));
// #2474: pass-through spies so a test can swap the allow-list / name filter (the tag fixtures live under modules/fake-pack/).
vi.mock("../scripts/sound-slots.mjs", async (importOriginal) => {
  const orig = await importOriginal();
  return { ...orig, isAllowedSoundPath: vi.fn(orig.isAllowedSoundPath), shortlistFileMatches: vi.fn(orig.shortlistFileMatches) };
});

const priorFoundry = globalThis.foundry;
globalThis.foundry = {
  applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (Base) => Base } },
};

const { SoundPreviewApp, setBrowseForTests, setPickFileForTests } = await import("../scripts/ui/sound-preview-app.mjs");
const { playSound } = await import("../scripts/audio.mjs");
const { soundPreviewEntries, getSoundOverrides } = await import("../scripts/dungeon-sound.mjs");
const { setSoundPackMapsForTests } = await import("../scripts/sound-pack-maps.mjs");
const { ALLOWED_PREFIXES, SHORTLIST, SHORTLIST_NAME_PATTERNS, isAllowedSoundPath, shortlistFileMatches, SLOT_DEFAULTS, CONDITION_SLUGS, conditionSlotKey, validateOverrides } = await import("../scripts/sound-slots.mjs");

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
// #4165: the heal slot also lists a sound library folder (made-up here: it is empty); these tests drive the PSFX folder only.
const onlyPack = (browse) => async (f) => (f.startsWith(PACK) ? browse(f) : { files: [], dirs: [] });
const A = `${PACK}/a.ogg`;
const B = `${PACK}/b.ogg`;
let stored;
let storedTags;
let isGM;
let set;
function setup() {
  stored = {};
  storedTags = {};
  isGM = true;
  set = vi.fn(async (_m, k, v) => {
    if (k === "soundTags") storedTags = v;
    else stored = v;
  });
  globalThis.game = {
    user: { get isGM() { return isGM; } },
    settings: { get: vi.fn((_m, k) => (k === "soundTags" ? storedTags : stored)), set },
    i18n: { localize: (k) => k, format: (k, d) => `${k} ${JSON.stringify(d ?? {})}` },
  };
  globalThis.ui = { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } };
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
    expect(heal.candidates[0]).toEqual({ path: `${PACK}/f0.ogg`, name: "f0.ogg", tags: [], tagged: false, display: "Cure Wounds · F #0", title: `${PACK}/f0.ogg` }); // #3941: the readable name and the path tooltip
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
    expect(death.candidates).toEqual([{ path: `${F}/Troll_Monster_Death_01.ogg`, name: "Troll_Monster_Death_01.ogg", tags: [], tagged: false, display: "Troll Monster Death #1", title: `${F}/Troll_Monster_Death_01.ogg` }]);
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
    expect(death.candidates).toEqual([{ path: enc("Troll_Monster_Death_01"), name: "Troll_Monster_Death_01.ogg", tags: [], tagged: false, display: "Troll Monster Death #1", title: decodeURIComponent(enc("Troll_Monster_Death_01")) }]);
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
    setBrowseForTests(onlyPack(orig));
    let ctx = await new SoundPreviewApp()._prepareContext();
    expect(ctx.sounds.find((r) => r.key === "heal").candidates.map((c) => c.name)).toEqual(["deep.ogg"]);
    setBrowseForTests(onlyPack(async (f) => {
      const n = (f.slice(PACK.length).match(/\/d/g) ?? []).length;
      return { files: n === 5 ? [`${f}/toodeep.ogg`] : [], dirs: [dirAt(n + 1)] };
    }));
    ctx = await new SoundPreviewApp()._prepareContext();
    expect(ctx.sounds.find((r) => r.key === "heal").candidates).toEqual([]);
  });
  it("caps nested results at 60 and drops disallowed paths from every level", async () => {
    setup();
    setBrowseForTests(onlyPack(async (f) =>
      f === PACK
        ? { files: [], dirs: [`${PACK}/v1`, `${PACK}/v2`] }
        : {
            files: Array.from({ length: 50 }, (_, i) => `${f}/f${i}.ogg`).concat(["modules/evil/x.ogg", `${f}/../y.ogg`]),
            dirs: [],
          },
    ));
    const heal = (await new SoundPreviewApp()._prepareContext()).sounds.find((r) => r.key === "heal");
    expect(heal.candidates).toHaveLength(60);
    expect(heal.candidates.every((c) => c.path.startsWith("modules/psfx/") && !c.path.includes(".."))).toBe(true);
  });
  it("a sub-folder that cannot be listed is skipped, not thrown", async () => {
    setup();
    setBrowseForTests(onlyPack(async (f) => {
      if (f === PACK) return { files: [], dirs: [`${PACK}/bad`, `${PACK}/ok`] };
      if (f.endsWith("/bad")) throw new Error("nope");
      return { files: [`${f}/z.ogg`], dirs: [] };
    }));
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
    const noList = Object.keys(SLOT_DEFAULTS).find((k) => !SHORTLIST[k]); // #4165: strikeCriticalMiss gained a library folder, so a slot with no shortlist is looked up
    expect(noList).toBeDefined();
    const generic = ctx.sounds.find((r) => r.key === noList);
    expect(generic.packMissing).toBe(false);
    expect(SHORTLIST[noList]).toBeUndefined();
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

// ---------------------------------------------------------------------------
// #2474: tags join slot candidates; Import tags / Export overrides.
// Fixtures are made up and live under modules/fake-pack/ (licence); the mocked
// allow-list admits only that prefix inside these tests.
// ---------------------------------------------------------------------------
describe("tags in the preview (#2474)", () => {
  const FP = "modules/fake-pack";
  const ALPHA = `${FP}/Folder A/alpha one.ogg`;
  const ALPHA_ENC = `${FP}/Folder%20A/alpha%20one.ogg`; // live FilePicker.browse shape
  const DELTA = `${FP}/Folder B/delta four.ogg`;
  const EPS = `${FP}/Folder B/eps five.ogg`;
  // live shape: the world setting is a plain Object (JSON round-tripped), as is the file shape
  const TAGS = JSON.parse(JSON.stringify({ version: 1, packs: { "fake-pack": { "Folder A/alpha one.ogg": ["doorOpen", "hit"], "Folder B/delta four.ogg": ["doorOpen"], "Folder B/eps five.ogg": ["heal"] } } }));
  const doorFolder = SHORTLIST.doorOpen[0];
  const origAllowed = isAllowedSoundPath.getMockImplementation();
  const origMatch = shortlistFileMatches.getMockImplementation();
  const allowFake = () => isAllowedSoundPath.mockImplementation((p) => typeof p === "string" && p.startsWith(`${FP}/`));
  const door = async () => (await new SoundPreviewApp()._prepareContext()).sounds.find((r) => r.key === "doorOpen");
  const prep = () => {
    setup();
    storedTags = TAGS;
    allowFake();
    shortlistFileMatches.mockImplementation(() => true);
  };
  afterEach(() => {
    isAllowedSoundPath.mockImplementation(origAllowed);
    shortlistFileMatches.mockImplementation(origMatch);
    setPickFileForTests(null);
    setBrowseForTests(null);
  });

  it("licence guard: every fixture path is under modules/fake-pack/", () => {
    for (const p of [ALPHA, ALPHA_ENC, DELTA, EPS]) expect(p.startsWith("modules/fake-pack/")).toBe(true);
  });

  it("a tagged file joins the slot's candidates once even when the folder also returns it (encoded browse path), with its tags", async () => {
    prep();
    setBrowseForTests(async (f) => (f === doorFolder ? { files: [ALPHA_ENC, `${FP}/Folder%20B/eps%20five.ogg`], dirs: [] } : { files: [], dirs: [] }));
    const row = await door();
    // alpha once (folder's encoded path wins); eps is folder-listed (tagged heal, not this slot); delta only via its tag
    expect(row.candidates.map((c) => c.path)).toEqual([ALPHA_ENC, `${FP}/Folder%20B/eps%20five.ogg`, DELTA]);
    expect(row.candidates[0]).toMatchObject({ name: "alpha one.ogg", tags: ["doorOpen", "hit"], tagged: true });
    expect(row.candidates[2]).toMatchObject({ name: "delta four.ogg", tags: ["doorOpen"], tagged: true });
  });

  it("an untagged folder file shows empty tags; a file tagged only for another slot is not added here", async () => {
    prep();
    setBrowseForTests(async (f) => (f === doorFolder ? { files: [`${FP}/Folder%20B/eps%20five.ogg`], dirs: [] } : { files: [], dirs: [] }));
    const row = await door();
    expect(row.candidates.find((c) => c.name === "eps five.ogg")).toMatchObject({ tags: ["heal"], tagged: false });
    expect(row.candidates.map((c) => c.path)).not.toContain(ALPHA_ENC);
  });

  it("a tagged file is kept although the name filter would drop it", async () => {
    prep();
    shortlistFileMatches.mockImplementation(() => false);
    setBrowseForTests(async (f) => (f === doorFolder ? { files: [`${FP}/Folder%20C/zeta%20six.ogg`], dirs: [] } : { files: [], dirs: [] }));
    const row = await door();
    expect(row.candidates.map((c) => c.path)).toEqual([ALPHA, DELTA]); // folder file filtered out, tagged kept
  });

  it("a slot with no folders still lists its tagged files; a tag no slot uses lists nowhere", async () => {
    prep();
    storedTags = { version: 1, packs: { "fake-pack": { "Folder A/alpha one.ogg": ["reactionShieldBlock", "ambient"] } } };
    setBrowseForTests(async () => ({ files: [], dirs: [] }));
    const ctx = await new SoundPreviewApp()._prepareContext();
    expect(ctx.sounds.find((r) => r.key === "reactionShieldBlock").candidates.map((c) => c.path)).toEqual([ALPHA]);
    expect(ctx.sounds.filter((r) => r.candidates.some((c) => c.path === ALPHA)).map((r) => r.key)).toEqual(["reactionShieldBlock"]);
  });

  it("an empty or malformed soundTags setting changes nothing", async () => {
    for (const v of [{}, "junk", null]) {
      prep();
      storedTags = v;
      setBrowseForTests(async () => ({ files: [], dirs: [] }));
      expect((await door()).candidates).toEqual([]);
    }
  });

  it("the taggedOnly toggle hides untagged candidates and flips back; the row keeps its total", async () => {
    prep();
    setBrowseForTests(async (f) => (f === doorFolder ? { files: [`${FP}/Folder%20B/eps%20five.ogg`], dirs: [] } : { files: [], dirs: [] }));
    const app = new SoundPreviewApp();
    const rowOf = async () => (await app._prepareContext()).sounds.find((r) => r.key === "doorOpen");
    expect((await rowOf()).candidates).toHaveLength(3);
    await act("toggleTaggedOnly", app, { slot: "doorOpen" });
    const filtered = await rowOf();
    expect(filtered.taggedOnly).toBe(true);
    expect(filtered.candidates.map((c) => c.name)).toEqual(["alpha one.ogg", "delta four.ogg"]);
    expect(filtered.totalCandidates).toBe(3);
    await act("toggleTaggedOnly", app, { slot: "doorOpen" });
    expect((await rowOf()).candidates).toHaveLength(3);
  });

  describe("Import tags", () => {
    const file = (text) => ({ text: async () => text });
    const asFile = (obj) => file(JSON.stringify(obj));
    it("a GM import stores the validated object; a second import replaces it", async () => {
      prep();
      storedTags = {};
      setPickFileForTests(async () => asFile(TAGS));
      await act("importTags", new SoundPreviewApp(), {});
      expect(storedTags).toEqual(TAGS);
      const smaller = { version: 1, packs: { "fake-pack": { "Folder B/eps five.ogg": ["heal"] } } };
      setPickFileForTests(async () => asFile(smaller));
      await act("importTags", new SoundPreviewApp(), {});
      expect(storedTags).toEqual(smaller);
      expect(ui.notifications.info).toHaveBeenCalled();
    });
    it("a non-GM changes nothing", async () => {
      prep();
      storedTags = {};
      isGM = false;
      setPickFileForTests(async () => asFile(TAGS));
      await act("importTags", new SoundPreviewApp(), {});
      expect(set).not.toHaveBeenCalled();
    });
    it("malformed JSON, a non-object, a wrong version and a cancelled pick change nothing; each notifies", async () => {
      prep();
      storedTags = TAGS;
      for (const f of [file("{ not json"), file("[1,2]"), file('"x"'), asFile({ version: 9, packs: {} })]) {
        setPickFileForTests(async () => f);
        await act("importTags", new SoundPreviewApp(), {});
      }
      setPickFileForTests(async () => null);
      await act("importTags", new SoundPreviewApp(), {});
      expect(set).not.toHaveBeenCalled();
      expect(storedTags).toEqual(TAGS);
      expect(ui.notifications.warn).toHaveBeenCalledTimes(4);
    });
    it("never touches soundOverrides, SLOT_DEFAULTS or the name patterns, whatever the tags say", async () => {
      prep();
      const saved = JSON.parse(JSON.stringify({ doorOpen: [ALPHA.replace(FP, "modules/psfx")], heal: [A, B] })); // the owner's live Object
      stored = saved;
      const before = JSON.stringify(stored);
      const overridesBefore = JSON.parse(JSON.stringify(getSoundOverrides()));
      const defaultsBefore = JSON.stringify(SLOT_DEFAULTS);
      const patternsBefore = JSON.stringify(Object.entries(SHORTLIST_NAME_PATTERNS).map(([k, re]) => [k, re.source, re.flags]));
      setBrowseForTests(async () => ({ files: [], dirs: [] }));
      setPickFileForTests(async () => asFile({ version: 1, packs: { "fake-pack": { "Folder A/alpha one.ogg": ["doorOpen", "heal", "doorLock"] } } }));
      await act("importTags", new SoundPreviewApp(), {});
      await new SoundPreviewApp()._prepareContext();
      await act("toggleTaggedOnly", new SoundPreviewApp(), { slot: "doorOpen" });
      expect(JSON.stringify(stored)).toBe(before);
      expect(stored).toEqual(saved);
      expect(getSoundOverrides()).toEqual(overridesBefore);
      expect(set.mock.calls.every(([, k]) => k === "soundTags")).toBe(true);
      expect(JSON.stringify(SLOT_DEFAULTS)).toBe(defaultsBefore);
      expect(JSON.stringify(Object.entries(SHORTLIST_NAME_PATTERNS).map(([k, re]) => [k, re.source, re.flags]))).toBe(patternsBefore);
    });
  });

  describe("Export overrides", () => {
    it("a GM downloads { slot: [paths] } from the saved overrides", async () => {
      prep();
      stored = { heal: [A, B] };
      const save = vi.fn();
      globalThis.foundry.utils = { saveDataToFile: save };
      await act("exportOverrides", new SoundPreviewApp(), {});
      expect(save).toHaveBeenCalledTimes(1);
      const [data, type, name] = save.mock.calls[0];
      expect(JSON.parse(data)).toEqual({ heal: [A, B] });
      expect(type).toBe("application/json");
      expect(name).toBe("sound-overrides.json");
      expect(stored).toEqual({ heal: [A, B] });
      delete globalThis.foundry.utils;
    });
    it("a non-GM downloads nothing; no overrides exports {}", async () => {
      prep();
      const save = vi.fn();
      globalThis.foundry.utils = { saveDataToFile: save };
      isGM = false;
      await act("exportOverrides", new SoundPreviewApp(), {});
      expect(save).not.toHaveBeenCalled();
      isGM = true;
      await act("exportOverrides", new SoundPreviewApp(), {});
      expect(JSON.parse(save.mock.calls[0][0])).toEqual({});
      delete globalThis.foundry.utils;
    });
  });

  it("the template and lang carry the new controls", () => {
    const hbs = readFileSync(fileURLToPath(new URL("../templates/sound-preview.hbs", import.meta.url)), "utf8");
    for (const a of ["importTags", "exportOverrides", "toggleTaggedOnly"]) expect(hbs).toContain(`data-action="${a}"`);
    const lang = JSON.parse(readFileSync(fileURLToPath(new URL("../lang/en.json", import.meta.url)), "utf8"));
    for (const k of ["ImportTags", "ExportOverrides", "TaggedOnly", "TagsImported", "TagsInvalid"]) expect(lang[`PF2EDC.SoundPreview.${k}`]).toBeTruthy();
  });
});

describe("sample durations in the window (#3857)", () => {
  const hbs = readFileSync(fileURLToPath(new URL("../templates/sound-preview.hbs", import.meta.url)), "utf8");

  it("the template has an empty duration element for each pool row and each candidate row, and the lang key", () => {
    const els = hbs.match(/<small class="pf2edc-sound-preview__duration" data-sound-path="\{\{this\.path\}\}" title="\{\{localize "PF2EDC\.SoundPreview\.Duration"\}\}"><\/small>/g) ?? [];
    expect(els).toHaveLength(4); // pool rows, candidate rows, (#3922) layer rows and (#4172) the mapped rows of a non-overridden slot (3 before #4172: a count that rises)
    const pool = hbs.slice(hbs.indexOf("__pool"), hbs.indexOf("packMissing"));
    const cands = hbs.slice(hbs.indexOf("__candidates"));
    expect(pool).toContain("__duration");
    expect(cands).toContain("__duration");
    const lang = JSON.parse(readFileSync(fileURLToPath(new URL("../lang/en.json", import.meta.url)), "utf8"));
    expect(lang["PF2EDC.SoundPreview.Duration"]).toBe("Length");
  });

  it("_prepareContext does not touch Audio (it never waits for a length)", async () => {
    setup();
    setBrowseForTests(async () => ({ files: [], dirs: [] }));
    const prior = globalThis.Audio;
    const ctor = vi.fn();
    globalThis.Audio = ctor;
    try {
      await new SoundPreviewApp()._prepareContext();
      expect(ctor).not.toHaveBeenCalled();
    } finally {
      globalThis.Audio = prior;
    }
  });

  it("_onRender fills the pool rows at once and a candidate list when its details opens; _onClose clears the cache", async () => {
    const made = [];
    const prior = globalThis.Audio;
    globalThis.Audio = class {
      constructor() { made.push(this); this.listeners = {}; }
      addEventListener(t, f) { this.listeners[t] = f; }
      removeEventListener() {}
      set src(v) { this._src = v; }
    };
    const el = (p) => ({ dataset: { soundPath: p }, textContent: "", isConnected: true });
    const poolEl = el("modules/fake-pack/pool.ogg");
    const candEl = el("modules/fake-pack/cand.ogg");
    const handlers = {};
    const details = { open: false, addEventListener: (t, f) => { handlers[t] = f; }, querySelectorAll: () => [candEl] };
    const element = {
      querySelectorAll: (sel) => (sel.startsWith("details") ? [details] : sel.includes("__pool") ? [poolEl] : []),
    };
    try {
      const app = new SoundPreviewApp();
      Object.defineProperty(app, "element", { value: element });
      await app._onRender({}, {});
      await Promise.resolve();
      expect(made).toHaveLength(1); // only the pool row loads while the list is closed
      made[0].duration = 2;
      made[0].listeners.loadedmetadata();
      await new Promise((r) => setTimeout(r, 0));
      expect(poolEl.textContent).toBe("0:02");
      expect(candEl.textContent).toBe("");
      details.open = true;
      handlers.toggle();
      await Promise.resolve();
      expect(made).toHaveLength(2);
      made[1].duration = 70;
      made[1].listeners.loadedmetadata();
      await new Promise((r) => setTimeout(r, 0));
      expect(candEl.textContent).toBe("1:10");
      await app._onClose({});
      await app._onRender({}, {}); // after the close the cache is clear: the pool row and the open list load again
      await Promise.resolve();
      expect(made).toHaveLength(4);
    } finally {
      globalThis.Audio = prior;
    }
  });
});

describe("the Library tab (#3920)", () => {
  const fakeRoots = () => {
    const calls = [];
    setBrowseForTests(async (f) => {
      calls.push(f);
      return f === PACK.split("/").slice(0, 2).join("/") ? { files: [A, B], dirs: [] } : { files: [], dirs: [] };
    });
    return calls;
  };
  const settle = async (app) => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); return app._prepareContext(); };
  const row = (path, slot) => ({ closest: () => ({ querySelector: () => ({ value: slot }) }), dataset: { soundPath: path } });

  it("opening the window never builds the library; the Library tab builds it once and caches it", async () => {
    setup();
    const calls = fakeRoots();
    const app = new SoundPreviewApp();
    app.render = vi.fn();
    const first = await app._prepareContext();
    expect(first.showLibrary).toBe(false);
    expect(first.library).toBeUndefined();
    expect(first.tabs.map((t) => [t.id, t.active])).toEqual([["slots", true], ["library", false]]);
    const roots = (c) => c.filter((f) => /^modules\/psfx$/.test(f));
    expect(roots(calls)).toEqual([]);
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.showTab.call(app, {}, { dataset: { tab: "library" } });
    const loading = await app._prepareContext();
    expect(loading.showLibrary).toBe(true);
    expect(loading.library.loading).toBe(true);
    const done = await settle(app);
    expect(done.library.loading).toBe(false);
    expect(done.library.packs.map((p) => p.pack)).toContain("psfx");
    expect(roots(calls)).toHaveLength(1);
    await app._prepareContext();
    await app._prepareContext();
    expect(roots(calls)).toHaveLength(1);
    expect(app.render).toHaveBeenCalled(); // the finished scan re-renders
  });

  it("a folder opens on toggleFolder and its rows carry the marks; the other tab switches back", async () => {
    setup();
    fakeRoots();
    const app = new SoundPreviewApp();
    app.render = vi.fn();
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.showTab.call(app, {}, { dataset: { tab: "library" } });
    await app._prepareContext();
    let ctx = await settle(app);
    const folder = ctx.library.packs.find((p) => p.pack === "psfx").folders[0];
    expect(folder.open).toBe(false);
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.toggleFolder.call(app, {}, { dataset: { folder: folder.folder } });
    ctx = await app._prepareContext();
    const rows = ctx.library.packs.find((p) => p.pack === "psfx").folders[0].rows;
    expect(rows.map((r) => r.name)).toEqual(["a.ogg", "b.ogg"]);
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.toggleFolder.call(app, {}, { dataset: { folder: folder.folder } });
    ctx = await app._prepareContext();
    expect(ctx.library.packs.find((p) => p.pack === "psfx").folders[0].open).toBe(false);
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.showTab.call(app, {}, { dataset: { tab: "slots" } });
    expect((await app._prepareContext()).showLibrary).toBe(false);
  });

  // #4185: one tab per scanned pack. Two packs: the first allowed root and the owner's own library module (made-up file names).
  const LIBP = "modules/pf2e-dungeon-crawl-sounds/made-up";
  const twoPackRoots = () => setBrowseForTests(async (f) => {
    if (f === "modules/psfx") return { files: [A, B], dirs: [] };
    if (f === "modules/pf2e-dungeon-crawl-sounds") return { files: [`${LIBP}/gust.ogg`], dirs: [] };
    return { files: [], dirs: [] };
  });
  const openLibrary = async () => {
    setup();
    twoPackRoots();
    const app = new SoundPreviewApp();
    app.render = vi.fn();
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.showTab.call(app, {}, { dataset: { tab: "library" } });
    await app._prepareContext();
    return { app, ctx: await settle(app) };
  };
  it("the context carries one tab per scanned pack with counts, the first pack with matches active (#4185)", async () => {
    const { ctx } = await openLibrary();
    const mine = ctx.library.tabs.filter((t) => t.total > 0 || t.pack === "pf2e-dungeon-crawl-sounds"); // the other allowed roots scan empty here and keep a dimmed 0 tab
    expect(mine.map((t) => [t.pack, t.total, t.active])).toEqual([["psfx", 2, true], ["pf2e-dungeon-crawl-sounds", 1, false]]);
    expect(ctx.library.tabs.filter((t) => t.total === 0).every((t) => !t.active)).toBe(true);
    expect(ctx.library.packs.map((p) => p.pack)).toEqual(["psfx"]);
  });
  it("showPack switches the drawn pack and keeps the counts; a missing dataset.pack is ignored (#4185)", async () => {
    const { app } = await openLibrary();
    const act = SoundPreviewApp.DEFAULT_OPTIONS.actions.showPack;
    expect(typeof act).toBe("function");
    await act.call(app, {}, { dataset: { pack: "pf2e-dungeon-crawl-sounds" } });
    let ctx = await app._prepareContext();
    expect(ctx.library.activePack).toBe("pf2e-dungeon-crawl-sounds");
    expect(ctx.library.packs.map((p) => p.pack)).toEqual(["pf2e-dungeon-crawl-sounds"]);
    expect(ctx.library.tabs.filter((t) => t.total > 0).map((t) => t.total)).toEqual([2, 1]);
    expect(app.render).toHaveBeenCalled();
    await act.call(app, {}, { dataset: {} });
    await act.call(app, {}, { dataset: { pack: "" } }); // added late: an empty pick never replaces a real one
    await act.call(app, {}, {});
    ctx = await app._prepareContext();
    expect(ctx.library.activePack).toBe("pf2e-dungeon-crawl-sounds");
  });
  it("a picked pack stays selected when a query matches nothing in it; an unpicked window follows the first pack with matches (#4185)", async () => {
    const { app } = await openLibrary();
    vi.useFakeTimers();
    try {
      const input = { value: "", handlers: {}, addEventListener(t, f) { this.handlers[t] = f; }, focus() {}, setSelectionRange() {} };
      const root = { querySelectorAll: () => [], querySelector: (sel) => (sel.includes("library-query") ? input : null) };
      Object.defineProperty(app, "element", { value: root, configurable: true });
      await app._onRender({}, {});
      const type = async (q) => { input.value = q; input.handlers.input(); vi.advanceTimersByTime(250); return app._prepareContext(); };
      expect((await type("gust")).library.activePack).toBe("pf2e-dungeon-crawl-sounds"); // unpicked: follows the match
      expect((await type("")).library.activePack).toBe("psfx");
      await SoundPreviewApp.DEFAULT_OPTIONS.actions.showPack.call(app, {}, { dataset: { pack: "psfx" } });
      const ctx = await type("gust");
      expect(ctx.library.activePack).toBe("psfx"); // picked: stays, though it has no match
      expect(ctx.library.packs[0].folders).toEqual([]);
      expect(ctx.library.tabs.filter((t) => ["psfx", "pf2e-dungeon-crawl-sounds"].includes(t.pack)).map((t) => t.total)).toEqual([0, 1]);
    } finally {
      vi.useRealTimers();
    }
  });
  it("the Library template carries the tablist, one tab per pack and the lang key (#4185)", () => {
    const rd = (u) => readFileSync(fileURLToPath(new URL(u, import.meta.url)), "utf8");
    const lib = rd("../templates/sound-library.hbs");
    for (const a of ['role="tablist"', 'role="tab"', "aria-selected", 'data-action="showPack"', "data-pack=", "library.tabs"]) expect(lib).toContain(a);
    expect(JSON.parse(rd("../lang/en.json"))["PF2EDC.SoundLibrary.PackTabs"]).toBeTruthy();
    expect(lib).not.toContain("pf2edc-sound-library__pack\"");
    expect(lib).toMatch(/\{\{#unless library\.tabs\.length\}\}<p>\{\{localize "PF2EDC\.SoundLibrary\.Empty"\}\}/); // added late: the no-pack text
    expect(lib).toMatch(/\{\{#unless this\.folders\.length\}\}<p>\{\{localize "PF2EDC\.SoundLibrary\.Empty"\}\}/); // added late: the active pack has no matching folder
    expect(lib).toMatch(/\{\{#if this\.capped\}\}[^\n]*PF2EDC\.SoundLibrary\.Capped/); // added late: the capped note
    expect(rd("../styles/dungeon.css")).toContain("pf2edc-sound-library__tabs");
  });
  it("assignUse and assignAdd call the existing handlers with the picked slot; the row's override mark updates at once", async () => {
    setup();
    fakeRoots();
    const app = new SoundPreviewApp();
    app.render = vi.fn();
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.showTab.call(app, {}, { dataset: { tab: "library" } });
    await app._prepareContext();
    await settle(app);
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.toggleFolder.call(app, {}, { dataset: { folder: "modules/psfx" } });
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.assignUse.call(app, {}, row(A, "heal"));
    expect(stored).toEqual({ heal: [A] });
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.assignAdd.call(app, {}, row(B, "heal"));
    expect(stored).toEqual({ heal: [A, B] });
    const ctx = await app._prepareContext();
    const folder = ctx.library.packs.find((p) => p.pack === "psfx").folders[0];
    expect(folder.rows.find((r) => r.name === "a.ogg").override).toEqual(["heal"]);
    expect(folder.rows.find((r) => r.name === "b.ogg").markList.map((m) => m.kind)).toContain("override");
  });

  it("no slot picked changes nothing and warns; a non-GM cannot assign and sees no assign controls", async () => {
    setup();
    fakeRoots();
    const app = new SoundPreviewApp();
    app.render = vi.fn();
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.assignUse.call(app, {}, row(A, ""));
    expect(set).not.toHaveBeenCalled();
    expect(globalThis.ui.notifications.warn).toHaveBeenCalled();
    isGM = false;
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.assignUse.call(app, {}, row(A, "heal"));
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.assignAdd.call(app, {}, row(A, "heal"));
    expect(set).not.toHaveBeenCalled();
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.showTab.call(app, {}, { dataset: { tab: "library" } });
    const ctx = await app._prepareContext();
    expect(ctx.library.canAssign).toBe(false);
    expect(ctx.library.slotGroups).toEqual([]);
  });

  it("a disallowed path and a full pool are refused by the existing handler", async () => {
    setup();
    const app = new SoundPreviewApp();
    app.render = vi.fn();
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.assignUse.call(app, {}, row("modules/other/x.ogg", "heal"));
    expect(set).not.toHaveBeenCalled();
    stored = { heal: Array.from({ length: 40 }, (_, i) => `modules/psfx/s${i}.ogg`) };
    await SoundPreviewApp.DEFAULT_OPTIONS.actions.assignAdd.call(app, {}, row(A, "heal"));
    expect(stored.heal).toHaveLength(40);
  });

  it("the templates carry the tab bar, the library part, the row partial and the lang keys", () => {
    const rd = (u) => readFileSync(fileURLToPath(new URL(u, import.meta.url)), "utf8");
    const hbs = rd("../templates/sound-preview.hbs");
    expect(hbs).toContain('data-action="showTab"');
    expect(hbs).toContain("templates/sound-library.hbs");
    const lib = rd("../templates/sound-library.hbs");
    expect(lib).toContain('data-action="toggleFolder"');
    expect(lib).toContain("templates/partials/sound-sample-row.hbs");
    const row = rd("../templates/partials/sound-sample-row.hbs");
    for (const a of ['data-action="play"', 'data-action="assignUse"', 'data-action="assignAdd"', "pf2edc-sound-preview__duration"]) expect(row).toContain(a);
    expect(row).toMatch(/\{\{#if canAssign\}\}/);
    const lang = JSON.parse(rd("../lang/en.json"));
    const keys = [...(hbs + lib + row).matchAll(/localize "(PF2EDC\.SoundLibrary\.[A-Za-z.]+)"/g)].map((m) => m[1]);
    for (const k of new Set(keys)) expect(lang[k], k).toBeTruthy();
    for (const g of ["door", "strike", "creature", "spell", "heal", "trap", "reaction", "cast", "condition", "other"]) expect(lang[`PF2EDC.SoundLibrary.Group.${g}`], g).toBeTruthy();
    for (const m of ["override", "default", "shortlist", "pattern"]) expect(lang[`PF2EDC.SoundLibrary.Mark.${m}`], m).toBeTruthy();
    for (const k of ["TabSlots", "TabLibrary", "PickSlotFirst"]) expect(lang[`PF2EDC.SoundLibrary.${k}`], k).toBeTruthy();
  });
});

describe("layers in the window (#3922)", () => {
  const L = (n) => `modules/psfx/fake/${n}.ogg`;
  let layersStored;
  const setupLayers = () => {
    setup();
    layersStored = {};
    const base = globalThis.game.settings.get;
    globalThis.game.settings.get = vi.fn((m, k) => (k === "soundLayers" ? layersStored : base(m, k)));
    globalThis.game.settings.set = set = vi.fn(async (_m, k, v) => {
      if (k === "soundTags") storedTags = v;
      else if (k === "soundLayers") layersStored = v;
      else stored = v;
    });
  };
  const A = SoundPreviewApp.DEFAULT_OPTIONS.actions;
  const row = (slotValue, layerValue, path) => ({ closest: () => ({ querySelector: (sel) => ({ value: sel.includes("library-slot") ? slotValue : layerValue }) }), dataset: { soundPath: path } });

  it("addLayer makes a new layer holding the file (defaults offset 0, volume 0.7), up to 4", async () => {
    setupLayers();
    const app = new SoundPreviewApp();
    app.render = vi.fn();
    await act("addLayer", app, { slot: "heal", soundPath: L("a") });
    expect(layersStored).toEqual({ heal: [{ pool: [L("a")], offsetMs: 0, volume: 0.7 }] });
    for (const n of ["b", "c", "d", "e"]) await act("addLayer", app, { slot: "heal", soundPath: L(n) });
    expect(layersStored.heal).toHaveLength(4);
    expect(layersStored.heal.map((l) => l.pool[0])).toEqual([L("a"), L("b"), L("c"), L("d")]);
  });
  it("refuses a disallowed path, an unknown slot and a non-GM", async () => {
    setupLayers();
    const app = new SoundPreviewApp();
    await act("addLayer", app, { slot: "heal", soundPath: "modules/other/x.ogg" });
    await act("addLayer", app, { slot: "nope", soundPath: L("a") });
    isGM = false;
    await act("addLayer", app, { slot: "heal", soundPath: L("a") });
    await act("removeLayer", app, { slot: "heal", layer: "1" });
    expect(set).not.toHaveBeenCalled();
  });
  it("setLayerField sets the offset and volume, clamped by validation; garbage changes nothing", async () => {
    setupLayers();
    layersStored = { heal: [{ pool: [L("a")], offsetMs: 0, volume: 0.7 }] };
    const app = new SoundPreviewApp();
    app.render = vi.fn();
    await A.setLayerField.call(app, {}, { dataset: { slot: "heal", layer: "1", field: "offsetMs" }, value: "9999" });
    expect(layersStored.heal[0].offsetMs).toBe(2000);
    await A.setLayerField.call(app, {}, { dataset: { slot: "heal", layer: "1", field: "volume" }, value: "0.4" });
    expect(layersStored.heal[0].volume).toBe(0.4);
    set.mockClear();
    await A.setLayerField.call(app, {}, { dataset: { slot: "heal", layer: "1", field: "volume" }, value: "loud" });
    await A.setLayerField.call(app, {}, { dataset: { slot: "heal", layer: "1", field: "pool" }, value: "1" });
    await A.setLayerField.call(app, {}, { dataset: { slot: "heal", layer: "7", field: "volume" }, value: "0.5" });
    expect(set).not.toHaveBeenCalled();
  });
  it("removeFromLayer drops one file, the layer when it was the last, the slot when it was the last layer", async () => {
    setupLayers();
    layersStored = { heal: [{ pool: [L("a"), L("b")], offsetMs: 0, volume: 0.7 }, { pool: [L("c")], offsetMs: 0, volume: 0.7 }] };
    const app = new SoundPreviewApp();
    app.render = vi.fn();
    await act("removeFromLayer", app, { slot: "heal", layer: "1", soundPath: L("a") });
    expect(layersStored.heal[0].pool).toEqual([L("b")]);
    await act("removeFromLayer", app, { slot: "heal", layer: "2", soundPath: L("c") });
    expect(layersStored.heal).toHaveLength(1);
    await act("removeLayer", app, { slot: "heal", layer: "1" });
    expect(layersStored).toEqual({});
  });
  it("Reset slot and Clear all clear the layers too", async () => {
    setupLayers();
    stored = { heal: [L("a")] };
    layersStored = { heal: [{ pool: [L("b")], offsetMs: 0, volume: 0.7 }], doorOpen: [{ pool: [L("c")], offsetMs: 0, volume: 0.7 }] };
    const app = new SoundPreviewApp();
    app.render = vi.fn();
    await act("resetSlot", app, { slot: "heal" });
    expect(stored).toEqual({});
    expect(layersStored).toEqual({ doorOpen: [{ pool: [L("c")], offsetMs: 0, volume: 0.7 }] });
    await act("clearAll", app, {});
    expect(layersStored).toEqual({});
  });
  it("the Library's Add as layer: a new layer, or into an existing one; refused for a missing layer, a full set and no slot", async () => {
    setupLayers();
    const app = new SoundPreviewApp();
    app.render = vi.fn();
    await A.addAsLayer.call(app, {}, row("heal", "new", L("a")));
    expect(layersStored.heal).toHaveLength(1);
    await A.addAsLayer.call(app, {}, row("heal", "1", L("b")));
    await A.addAsLayer.call(app, {}, row("heal", "1", L("b"))); // a duplicate changes nothing
    expect(layersStored.heal[0].pool).toEqual([L("a"), L("b")]);
    set.mockClear();
    await A.addAsLayer.call(app, {}, row("heal", "3", L("c"))); // no third layer yet
    expect(set).not.toHaveBeenCalled();
    for (const n of ["d", "e", "f"]) await A.addAsLayer.call(app, {}, row("heal", "new", L(n)));
    set.mockClear();
    await A.addAsLayer.call(app, {}, row("heal", "new", L("g"))); // a fifth is refused
    expect(set).not.toHaveBeenCalled();
    expect(layersStored.heal).toHaveLength(4);
    await A.addAsLayer.call(app, {}, row("", "new", L("h")));
    expect(set).not.toHaveBeenCalled();
    expect(globalThis.ui.notifications.warn).toHaveBeenCalled();
  });
  it("_prepareContext lists each slot's layers with pool rows; the Library row marks a layered file", async () => {
    setupLayers();
    layersStored = { heal: [{ pool: [L("a")], offsetMs: 250, volume: 0.5 }] };
    setBrowseForTests(async (f) => (f === "modules/psfx" ? { files: [L("a")], dirs: [] } : { files: [], dirs: [] }));
    const app = new SoundPreviewApp();
    app.render = vi.fn();
    const ctx = await app._prepareContext();
    const heal = ctx.sounds.find((r) => r.key === "heal");
    expect(heal.layers).toEqual([{ slot: "heal", number: 1, offsetMs: 250, volume: 0.5, poolRows: [{ path: L("a"), name: "a.ogg", slot: "heal", layer: 1, display: expect.any(String), title: L("a") }] }]);
    expect(heal.canAddLayer).toBe(true);
    expect(heal.resettable).toBe(true);
    await A.showTab.call(app, {}, { dataset: { tab: "library" } });
    await app._prepareContext();
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    await A.toggleFolder.call(app, {}, { dataset: { folder: "modules/psfx" } });
    const lib = await app._prepareContext();
    const r = lib.library.packs.find((p) => p.pack === "psfx").folders[0].rows[0];
    expect(r.markList.find((m) => m.kind === "layer").slotText).toBe("heal (layer 1)");
    expect(lib.library.layerOptions.map((o) => o.value)).toEqual(["new", "1", "2", "3", "4"]);
  });
  it("Export overrides carries a `layers` key only when there are layers (an old export is unchanged)", async () => {
    setupLayers();
    const save = vi.fn();
    globalThis.foundry.utils = { saveDataToFile: save };
    stored = { heal: [L("a")] };
    await act("exportOverrides", new SoundPreviewApp(), {});
    expect(JSON.parse(save.mock.calls[0][0])).toEqual({ heal: [L("a")] });
    layersStored = { heal: [{ pool: [L("b")], offsetMs: 0, volume: 0.7 }] };
    await act("exportOverrides", new SoundPreviewApp(), {});
    expect(JSON.parse(save.mock.calls[1][0])).toEqual({ heal: [L("a")], layers: layersStored });
    delete globalThis.foundry.utils;
  });
  it("the templates carry the layers section (read-only fields for a non-GM), the add-as-layer buttons and the lang keys", () => {
    const rd = (u) => readFileSync(fileURLToPath(new URL(u, import.meta.url)), "utf8");
    const hbs = rd("../templates/sound-preview.hbs");
    for (const a of ['data-action="removeLayer"', 'data-action="removeFromLayer"', 'data-action="addLayer"', 'data-role="layer-field"']) expect(hbs).toContain(a);
    expect(hbs).toMatch(/\{\{#unless @root\.isGM\}\} disabled\{\{\/unless\}\}/);
    expect(hbs).toContain("pf2edc-sound-preview__layers");
    const part = rd("../templates/partials/sound-sample-row.hbs");
    expect(part).toContain('data-action="addAsLayer"');
    expect(part).toContain('data-role="library-layer"');
    const lang = JSON.parse(rd("../lang/en.json"));
    const keys = [...(hbs + part).matchAll(/localize "(PF2EDC\.SoundLayers\.[A-Za-z]+)"/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of new Set([...keys, "PF2EDC.SoundLayers.NewLayer", "PF2EDC.SoundLibrary.Mark.layer"])) expect(lang[k], k).toBeTruthy();
  });
});

// #4172: a supported module's mapped sounds are part of a slot's default pool in the window (made-up paths).
describe("mapped sounds in the preview window (#4172)", () => {
  const FP = "modules/fake-pack/";
  const M1 = `${FP}m/one.ogg`;
  beforeAll(() => { if (!ALLOWED_PREFIXES.includes(FP)) ALLOWED_PREFIXES.push(FP); });
  afterAll(() => {
    const i = ALLOWED_PREFIXES.indexOf(FP);
    if (i >= 0) ALLOWED_PREFIXES.splice(i, 1);
    setSoundPackMapsForTests(null);
  });
  afterEach(() => setSoundPackMapsForTests(null));
  const rowOf = async (key) => (await new SoundPreviewApp()._prepareContext()).sounds.find((r) => r.key === key);

  it("with nothing mapped the row is what it was: defaults are SLOT_DEFAULTS, no mapped rows", async () => {
    setup();
    setBrowseForTests(async () => ({ files: [], dirs: [] }));
    const row = await rowOf("doorOpen");
    expect(row.defaults).toEqual(SLOT_DEFAULTS.doorOpen);
    expect(row.mappedRows).toEqual([]);
    expect(row.poolRows.every((r) => !r.fromModule)).toBe(true);
  });
  it("a non-overridden slot's defaults are its own plus the mapped file, and that pool row names its module", async () => {
    setup();
    setBrowseForTests(async () => ({ files: [], dirs: [] }));
    setSoundPackMapsForTests({ "fake-pack": { doorOpen: [M1] } });
    const row = await rowOf("doorOpen");
    expect(row.defaults).toEqual([...SLOT_DEFAULTS.doorOpen, M1]);
    expect(row.overridden).toBe(false);
    expect(row.poolRows.map((r) => r.path)).toEqual([...SLOT_DEFAULTS.doorOpen, M1]);
    expect(row.poolRows.find((r) => r.path === M1).fromModule).toBe("fake-pack");
    expect(row.poolRows.find((r) => r.path === SLOT_DEFAULTS.doorOpen[0]).fromModule).toBeUndefined();
    expect(row.mappedRows.map((r) => r.path)).toEqual([M1]);
  });
  it("an overridden slot's pool is the override only: no mapped row", async () => {
    setup();
    setBrowseForTests(async () => ({ files: [], dirs: [] }));
    setSoundPackMapsForTests({ "fake-pack": { doorOpen: [M1] } });
    const OV = "modules/psfx/library/doors/clean/a.ogg";
    stored = { doorOpen: [OV] };
    const row = await rowOf("doorOpen");
    expect(row.pool).toEqual([OV]);
    expect(row.poolRows.map((r) => r.path)).toEqual([OV]);
    expect(row.mappedRows).toEqual([]);
    stored = { doorOpen: [M1] }; // an override that names a mapped file is the owner's pool, not the module's
    expect((await rowOf("doorOpen")).poolRows.every((r) => !r.fromModule)).toBe(true);
  });
  it("an empty-default slot shows only the mapped sounds, and the template renders them", async () => {
    setup();
    setBrowseForTests(async () => ({ files: [], dirs: [] }));
    setSoundPackMapsForTests({ "fake-pack": { "condition.blinded": [M1] } });
    const row = await rowOf("condition.blinded");
    expect(row.defaults).toEqual([M1]);
    expect(row.mappedRows.map((r) => r.path)).toEqual([M1]);
    const tpl = readFileSync(fileURLToPath(new URL("../templates/sound-preview.hbs", import.meta.url)), "utf8");
    expect(tpl).toMatch(/\{\{#each this\.mappedRows\}\}/);
    expect(tpl).toMatch(/\{\{this\.fromModule\}\}/);
  });
});

