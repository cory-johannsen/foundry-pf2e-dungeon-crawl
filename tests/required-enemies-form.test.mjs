// #4147: the Start form's "Required enemies" group (made-up creatures; the repo is public).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { requiredEnemiesHtml, readRequiredEnemies, withPickedEnemy, withoutEnemyAt, REQUIRED_GROUP_ID } from "../scripts/required-enemies-form.mjs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const ogre = { pack: "test.pack", id: "ogre", name: "Ogre", level: 2, count: 3 };
const imp = { pack: "test.pack", id: "imp", name: "Imp", level: 1, count: 1 };

// A minimal DOM: the rows' <li data-pin-index> with the named inputs, as pinRowsHtml renders them.
function fakeRoot(pins) {
  const rows = pins.map((p) => {
    const input = (suffix, value) => ({ value: String(value) });
    const fields = { pack: p.pack, id: p.id, name: p.name, level: p.level, count: p.count };
    return { querySelector: (sel) => { const m = /\$="-(\w+)"/.exec(sel); return m ? input(m[1], fields[m[1]]) : null; } };
  });
  const group = { querySelectorAll: () => rows };
  return { querySelector: (sel) => (sel === ".pf2edc-force-pins-group" ? group : null) };
}

describe("the Required enemies group (#4147)", () => {
  it("renders the picker button as the pickCreature action, one row per creature with its count and a remove button, and the group id in the input names", () => {
    const html = requiredEnemiesHtml([ogre, imp], { pinsLabel: "Required enemies" }, 3);
    expect(html).toContain("Required enemies");
    expect(html).toContain('data-action="pickCreature"');
    expect(html.match(/<li class="pf2edc-pin-row"/g)).toHaveLength(2);
    expect(html).toContain(`name="force-${REQUIRED_GROUP_ID}-pin-0-count" value="3"`);
    expect(html).toContain("pf2edc-pin-remove");
  });
  it("renders nothing but the label and the button for an empty list or garbage", () => {
    for (const bad of [[], null, "ogre", [{}]]) expect(requiredEnemiesHtml(bad)).not.toContain("data-pin-index");
  });
  it("reads the rows back normalised (a typed count of 0 or 99 clamps; a duplicate adds)", () => {
    expect(readRequiredEnemies(fakeRoot([{ ...ogre, count: 0 }, { ...imp, count: 99 }, { ...imp, count: 1 }]))).toEqual([
      { ...ogre, count: 1 },
      { ...imp, count: 20 },
    ]);
    expect(readRequiredEnemies(null)).toEqual([]);
    expect(readRequiredEnemies({ querySelector: () => null })).toEqual([]);
  });
  it("a repeat pick adds one to the count; removal is by row position", () => {
    expect(withPickedEnemy([ogre], { pack: ogre.pack, id: ogre.id, name: "Ogre", level: 2 })[0].count).toBe(4);
    expect(withoutEnemyAt([ogre, imp], 0)).toEqual([imp]);
    expect(withoutEnemyAt([ogre, imp], 7)).toEqual([ogre, imp]);
  });
});

describe("the Start form wiring (#4147)", () => {
  const app = read("scripts/ui/dungeon-app.mjs");
  it("#onStart reads the rows and hands them to BOTH the direct start and the relayed one", () => {
    const start = app.slice(app.indexOf("static async #onStart()"), app.indexOf("static async #onSucceed()"));
    expect(start).toMatch(/const requiredCreatures = readRequiredEnemies\(this\.element\);/);
    expect(start.match(/^\s+requiredCreatures,$/gm)).toHaveLength(2);
  });
  it("the template renders the group unescaped and has no hard-coded English for it; the lang keys exist", () => {
    const hbs = read("templates/dungeon-tracker.hbs");
    expect(hbs).toContain("{{{requiredEnemiesHtml}}}");
    const lang = JSON.parse(read("lang/en.json"));
    for (const k of ["Label", "NoCombatRoom", "Leftover"]) expect(lang[`PF2EDC.Dungeon.RequiredEnemies.${k}`], k).toBeTruthy();
    expect(app).toMatch(/localize\("PF2EDC\.Dungeon\.RequiredEnemies\.Label"\)/);
  });
  it("the pickCreature action and the Remove wiring exist", () => {
    expect(app).toMatch(/pickCreature: DungeonApp\.#onPickRequiredEnemy,/);
    expect(app).toMatch(/\.pf2edc-pin-remove"\)\.forEach/);
  });
});
