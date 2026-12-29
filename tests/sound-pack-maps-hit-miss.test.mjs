// #4195 Task 3: a sound map keeps a sound on one side of hit and miss. Fake pack only (modules/fake-pack); no real sound names.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { ALLOWED_PREFIXES } from "../scripts/sound-slots.mjs";
import { expandSoundMap, loadSoundPackMaps, mappedPool, setSoundPackMapsForTests } from "../scripts/sound-pack-maps.mjs";

const M = "modules/fake-pack";
let added = false;
beforeAll(() => {
  if (!ALLOWED_PREFIXES.includes(`${M}/`)) { ALLOWED_PREFIXES.push(`${M}/`); added = true; }
});
afterAll(() => {
  if (added) ALLOWED_PREFIXES.splice(ALLOWED_PREFIXES.indexOf(`${M}/`), 1);
});
const browseOf = (tree) => async (folder) => {
  const node = tree[folder];
  if (!node) throw new Error("no such folder");
  return { files: node.files ?? [], dirs: node.dirs ?? [] };
};

describe("expandSoundMap hit/miss overlap", () => {
  it("a path on a hit slot and a miss slot stays on the hit slot and is dropped from the miss slot with a problem naming both", async () => {
    const out = await expandSoundMap({
      strikeHitBludgeoning: [`${M}/a/thud.ogg`, `${M}/a/only-hit.ogg`],
      strikeMiss: [`${M}/a/thud.ogg`, `${M}/a/only-miss.ogg`],
    });
    expect(out.slots.strikeHitBludgeoning).toEqual([`${M}/a/thud.ogg`, `${M}/a/only-hit.ogg`]);
    expect(out.slots.strikeMiss).toEqual([`${M}/a/only-miss.ogg`]);
    expect(out.problems).toEqual([`slot "strikeMiss": "${M}/a/thud.ogg" is also on hit slot "strikeHitBludgeoning"; dropped`]);
  });
  it("a path only under a miss slot is kept, and a miss slot left empty is removed", async () => {
    const kept = await expandSoundMap({ strikeMiss: [`${M}/a/x.ogg`], strikeHitSlashing: [`${M}/a/y.ogg`] });
    expect(kept.slots.strikeMiss).toEqual([`${M}/a/x.ogg`]);
    expect(kept.problems).toEqual([]);
    const emptied = await expandSoundMap({ spellMissFire: [`${M}/a/x.ogg`], spellHitFire: [`${M}/a/x.ogg`] });
    expect(emptied.slots.spellMissFire).toBeUndefined();
    expect(emptied.slots.spellHitFire).toEqual([`${M}/a/x.ogg`]);
  });
  it("a folder entry is judged after expansion, and %20 and a space are one path", async () => {
    const browse = browseOf({ [`${M}/f`]: { files: [`${M}/f/a%20b.ogg`, `${M}/f/c.ogg`] } });
    const out = await expandSoundMap({ strikeMiss: [`${M}/f`], strikeCriticalHit: [`${M}/f/a b.ogg`] }, browse);
    expect(out.slots.strikeMiss).toEqual([`${M}/f/c.ogg`]);
    expect(out.problems).toHaveLength(1);
    expect(out.problems[0]).toContain('is also on hit slot "strikeCriticalHit"');
  });
  it("the first hit slot found is the one named, and every miss slot is checked", async () => {
    const out = await expandSoundMap({ spellHit: [`${M}/s.ogg`], spellMissCold: [`${M}/s.ogg`], strikeCriticalMiss: [`${M}/s.ogg`] });
    expect(out.slots.spellMissCold).toBeUndefined();
    expect(out.slots.strikeCriticalMiss).toBeUndefined();
    expect(out.problems).toHaveLength(2);
  });
  it("a slot that is neither hit nor miss (reactionUsed) is untouched", async () => {
    const out = await expandSoundMap({ reactionUsed: [`${M}/s.ogg`], strikeMiss: [`${M}/s.ogg`] });
    expect(out.slots.reactionUsed).toEqual([`${M}/s.ogg`]);
    expect(out.slots.strikeMiss).toEqual([`${M}/s.ogg`]);
    const withHit = await expandSoundMap({ reactionUsed: [`${M}/s.ogg`], strikeHitPiercing: [`${M}/s.ogg`] });
    expect(withHit.slots.reactionUsed).toEqual([`${M}/s.ogg`]);
    expect(withHit.problems).toEqual([]);
  });
});

describe("through loadSoundPackMaps", () => {
  it("logs the dropped overlap and the loaded miss pool lacks the path", async () => {
    const logs = [];
    await loadSoundPackMaps({
      modules: [{ id: "fake-pack", active: true, flags: { "pf2e-dungeon-crawl": { soundMap: "map.json" } } }],
      fetchJson: async () => ({ version: 1, slots: { strikeHitPiercing: ["a/p.ogg"], strikeMiss: ["a/p.ogg", "a/q.ogg"] } }),
      browse: async () => ({ files: [], dirs: [] }),
      log: (m) => logs.push(m),
    });
    expect(mappedPool("strikeMiss")).toEqual([`${M}/a/q.ogg`]);
    expect(mappedPool("strikeHitPiercing")).toEqual([`${M}/a/p.ogg`]);
    expect(logs.join("\n")).toContain("also on hit slot");
    setSoundPackMapsForTests(null);
  });
});
