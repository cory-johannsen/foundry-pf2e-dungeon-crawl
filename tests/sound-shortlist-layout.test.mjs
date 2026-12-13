// #2200: the shortlist folders exist in the REAL PSFX layout. Directory/name checks only; no audio file is ever opened.
import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { SHORTLIST, shortlistFileMatches } from "../scripts/sound-slots.mjs";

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
  it.each(bundleSlots.map(([slot]) => slot))("%s: every bundle folder it lists contributes a match", async (slot) => {
    let total = 0;
    for (const folder of SHORTLIST[slot].filter((f) => f.startsWith("modules/gAudioBundle-"))) {
      if (!existsSync(`${ROOT}/${folder}`)) continue; // that bundle is not installed here
      const matches = (await listAudioPaths(folder)).filter((p) => shortlistFileMatches(slot, p));
      expect(matches.length, `${slot}: ${folder}`).toBeGreaterThan(0);
      total += matches.length;
    }
    if (SHORTLIST[slot].some((f) => f.startsWith("modules/gAudioBundle-") && existsSync(`${ROOT}/${f}`))) expect(total).toBeGreaterThan(0);
  });
  it("creatureDeath: every matching name independently contains a death word", async () => {
    for (const folder of SHORTLIST.creatureDeath) {
      if (!existsSync(`${ROOT}/${folder}`)) continue;
      for (const p of (await listAudioPaths(folder)).filter((x) => shortlistFileMatches("creatureDeath", x))) {
        expect(/dea|die|dyi|kill|slain/i.test(decodeURIComponent(p.split("/").pop())), p).toBe(true);
      }
    }
  });
});
