// #2200: the shortlist folders exist in the REAL PSFX layout. Directory/name checks only; no audio file is ever opened.
import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { SHORTLIST, SLOT_DEFAULTS, shortlistFileMatches, isHitSlot, isMissSlot } from "../scripts/sound-slots.mjs";

const ROOT = "/srv/foundry/data/Data";
const AUDIO = /\.(ogg|mp3|wav|flac|webm|m4a)$/i;

async function hasAudioName(dir, depth = 6) {
  if (depth < 0) return false;
  for (const name of await readdir(dir)) {
    if (AUDIO.test(name)) return true;
    const p = `${dir}/${name}`;
    if (!AUDIO.test(name) && (await stat(p)).isDirectory() && (await hasAudioName(p, depth - 1))) return true;
  }
  return false;
}

describe.skipIf(!existsSync(`${ROOT}/modules/psfx`))("shortlist against the installed PSFX layout (#2200)", () => {
  const folders = [...new Set(Object.values(SHORTLIST).flat())].filter((f) => f.startsWith("modules/psfx/"));
  it("covers every distinct PSFX folder in the shortlist (computed, so the order tickets land in does not matter)", () => {
    expect(folders.length).toBe(new Set(Object.values(SHORTLIST).flat().filter((f) => f.startsWith("modules/psfx/"))).size);
    expect(folders.length).toBeGreaterThanOrEqual(29);
  });
  it("#2235: the condition slots' PSFX folders are in the audited set (computed from the table)", () => {
    const cond = Object.entries(SHORTLIST).filter(([k]) => k.startsWith("condition.")).flatMap(([, fs]) => fs);
    expect(cond.length).toBeGreaterThan(0);
    for (const f of cond) expect(folders).toContain(f);
  });
  it.each(folders)("%s is a directory holding an audio file name", async (folder) => {
    const dir = `${ROOT}/${folder}`;
    expect((await stat(dir)).isDirectory()).toBe(true);
    expect(await hasAudioName(dir)).toBe(true);
  });
});

// #2326: the Game Audio Bundle folders (names with spaces); each bundle is skipped, not failed, when not installed.
for (const n of [1, 2, 3, 4]) {
  const prefix = `modules/gAudioBundle-${n}/`;
  describe.skipIf(!existsSync(`${ROOT}/modules/gAudioBundle-${n}`))(`shortlist against the installed Game Audio Bundle ${n} (#2326)`, () => {
    const folders = [...new Set(Object.values(SHORTLIST).flat())].filter((f) => f.startsWith(prefix));
    it.skipIf(folders.length === 0)("is a directory holding an audio file name", async () => {
      for (const folder of folders) {
        const dir = `${ROOT}/${folder}`;
        expect((await stat(dir)).isDirectory(), folder).toBe(true);
        expect(await hasAudioName(dir), folder).toBe(true);
      }
    });
  });
}

// #2326/#2238: the name filter against the REAL installed file names (readdir/stat only; no audio is opened).
async function listAudioPaths(folder, rel = "", depth = 6) {
  const out = [];
  if (depth < 0) return out;
  for (const name of await readdir(`${ROOT}/${folder}${rel ? `/${rel}` : ""}`)) {
    const sub = rel ? `${rel}/${name}` : name;
    if (AUDIO.test(name)) out.push(`${folder}/${sub}`);
    else if ((await stat(`${ROOT}/${folder}/${sub}`)).isDirectory()) out.push(...(await listAudioPaths(folder, sub, depth - 1)));
  }
  return out;
}

const bundleSlots = Object.entries(SHORTLIST).filter(([, fs]) => fs.some((f) => f.startsWith("modules/gAudioBundle-")));
describe("shortlist name filter against the installed bundle file names (#2326, #2238)", () => {
  // #4195: a miss slot lists a hit-shared folder only under whoosh/swoosh/swipe names, so such a folder may legitimately contribute nothing to it.
  const hitFolderSet = new Set(Object.entries(SHORTLIST).filter(([k]) => isHitSlot(k)).flatMap(([, fs]) => fs));
  it.each(bundleSlots.map(([slot]) => slot))("%s: every bundle folder it lists contributes a match", async (slot) => {
    let total = 0;
    let required = false;
    for (const folder of SHORTLIST[slot].filter((f) => f.startsWith("modules/gAudioBundle-"))) {
      if (!existsSync(`${ROOT}/${folder}`)) continue; // that bundle is not installed here
      const matches = (await listAudioPaths(folder)).filter((p) => shortlistFileMatches(slot, p));
      if (isMissSlot(slot) && hitFolderSet.has(folder)) {
        for (const p of matches) expect(MISS_FAMILY_NAME.test(foldName(p)), `${slot}: ${p}`).toBe(true);
        continue;
      }
      required = true;
      expect(matches.length, `${slot}: ${folder}`).toBeGreaterThan(0);
      total += matches.length;
    }
    if (required) expect(total).toBeGreaterThan(0);
  });
  it("creatureDeath: every matching name independently contains a death word", async () => {
    // #4172: only the bundle folders are name-filtered; the sound library module's folders (#4165) are curated by purpose and listed unfiltered, so a death word is not required of their names.
    for (const folder of SHORTLIST.creatureDeath.filter((f) => f.startsWith("modules/gAudioBundle-"))) {
      if (!existsSync(`${ROOT}/${folder}`)) continue;
      for (const p of (await listAudioPaths(folder)).filter((x) => shortlistFileMatches("creatureDeath", x))) {
        expect(/dea|die|dyi|kill|slain/i.test(decodeURIComponent(p.split("/").pop())), p).toBe(true);
      }
    }
  });
});

// #2456: whoosh, swoosh and swipe names are MISS sounds. Against the REAL install (readdir/stat only): no hit slot's candidate list holds one.
const MISS_FAMILY_NAME = /\b(whooshe?s?|swooshe?s?|swipes?)\b/i;
const foldName = (p) => decodeURIComponent(p.split("/").pop()).replace(AUDIO, "").replace(/[\s_.-]+/g, " ").trim();
const HIT_SLOTS = [
  ...Object.keys(SLOT_DEFAULTS).filter((k) => /^(strikeHit|spellHit)/.test(k)),
  "strikeCriticalHit",
  "strikeSneakAttack",
  "strikeBlocked",
  "reactionShieldBlock",
  "reactionReactiveStrike",
];
describe("hit slots against the installed packs (#2456)", () => {
  async function candidates(slot) {
    const out = [];
    for (const folder of SHORTLIST[slot] ?? []) {
      if (!existsSync(`${ROOT}/${folder}`)) continue;
      out.push(...(await listAudioPaths(folder)).filter((p) => shortlistFileMatches(slot, p)));
    }
    return out;
  }
  it.each(HIT_SLOTS)("%s: no candidate name contains whoosh, swoosh or swipe", async (slot) => {
    const found = (await candidates(slot)).filter((p) => MISS_FAMILY_NAME.test(foldName(p)));
    expect(found.length, slot).toBe(0);
  });
  it("sanity: the miss slots still see miss-family names in the install (when the packs are installed)", async () => {
    if (!existsSync(`${ROOT}/modules/gAudioBundle-4`)) return;
    expect((await candidates("strikeMiss")).filter((p) => MISS_FAMILY_NAME.test(foldName(p))).length).toBeGreaterThan(0);
  });
  it("strikeHitThrown has real candidates or none (never miss-family)", async () => {
    const c = await candidates("strikeHitThrown");
    for (const p of c) expect(MISS_FAMILY_NAME.test(foldName(p))).toBe(false);
  });
});

// #4165: the library module's folders exist in a real install (directory and name checks only; no audio is opened, no name is printed).
describe.skipIf(!existsSync(`${ROOT}/modules/pf2e-dungeon-crawl-sounds`))("shortlist against the installed sound library (#4165)", () => {
  const folders = [...new Set(Object.values(SHORTLIST).flat())].filter((f) => f.startsWith("modules/pf2e-dungeon-crawl-sounds/"));
  it("lists at least the 16 shortlisted library folders", () => {
    expect(folders.length).toBeGreaterThanOrEqual(16);
  });
  it.each(folders)("%s is a directory holding an audio file name", async (folder) => {
    const dir = `${ROOT}/${folder}`;
    expect((await stat(dir)).isDirectory()).toBe(true);
    expect(await hasAudioName(dir)).toBe(true);
  });
});
