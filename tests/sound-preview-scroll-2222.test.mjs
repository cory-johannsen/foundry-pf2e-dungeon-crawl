// #2222: the sound preview window must scroll vertically (AppV2's .window-content is overflow:hidden by
// default, so a long slot list was cut off with no scroll bar) and must not scroll horizontally.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles/dungeon.css", import.meta.url), "utf8");
const appSrc = readFileSync(new URL("../scripts/ui/sound-preview-app.mjs", import.meta.url), "utf8");
const hbs = readFileSync(new URL("../templates/sound-preview.hbs", import.meta.url), "utf8");

function rule(selectorPart) {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  const hits = [];
  let m;
  while ((m = re.exec(css))) if (m[1].includes(selectorPart)) hits.push({ sel: m[1].trim(), body: m[2] });
  return hits;
}

describe("sound preview scrolling (#2222)", () => {
  it("the window content scrolls vertically and never horizontally", () => {
    const hits = rule("pf2edc-sound-preview-app .window-content");
    expect(hits.length).toBeGreaterThan(0);
    const body = hits.map((h) => h.body).join(";");
    expect(body).toMatch(/overflow-y:\s*auto/);
    expect(body).toMatch(/overflow-x:\s*hidden/);
  });
  it("the window has the module's app id and is resizable", () => {
    expect(appSrc).toMatch(/id:\s*"pf2edc-sound-preview-app"/);
    expect(appSrc).toMatch(/resizable:\s*true/);
  });
  it("a slot row wraps, so its pool and candidate lists sit below the label instead of squeezing the row", () => {
    const row = rule(".pf2edc-sound-preview__row").map((h) => h.body).join(";");
    expect(row).toMatch(/flex-wrap:\s*wrap/);
    const nested = rule("pf2edc-sound-preview__candidates").map((h) => h.body).join(";");
    expect(nested).toMatch(/flex-basis:\s*100%|width:\s*100%/);
  });
  it("the toolbar stays visible while the list scrolls", () => {
    const tb = rule("pf2edc-sound-preview__toolbar").map((h) => h.body).join(";");
    expect(tb).toMatch(/position:\s*sticky/);
    expect(hbs).toContain("pf2edc-sound-preview__toolbar");
  });
  it("the candidate and pool lists wrap long file names", () => {
    const body = rule("pf2edc-sound-preview__candidates li").map((h) => h.body).join(";") +
      rule("pf2edc-sound-preview__pool li").map((h) => h.body).join(";");
    expect(body).toMatch(/overflow-wrap:\s*anywhere|word-break:\s*break-all/);
  });
});
