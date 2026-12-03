import { describe, it, expect } from "vitest";
import {
  defaultForce,
  forceSectionHtml,
  forceSummaryText,
  readForcesFromForm,
  pinRowsHtml,
  readPinsFromForm,
  forceBudgetLine,
} from "../scripts/encounter-forces-dialog.mjs";
import { xpFor } from "../scripts/encounter-roster.mjs";

const troll = { pack: "p", id: "t", name: "Troll", level: 5, count: 2 };
const ogre = { pack: "p", id: "o", name: 'Og<b>re "x"', level: 3, count: 1 };
const goblin = { pack: "p", id: "g", name: "Goblin", level: 1, count: 3 };
const withPins = (pinned) => defaultForce(0, { pinned });
const labels = { pinContext: { partyLevel: 5 }, pinsLabel: "Required creatures", pickCreatureLabel: "Pick creature…", pinRemoveLabel: "Remove", pinXpLabel: "XP", pinCountLabel: "Count" };

/** Parse rendered pin rows into a DOM-ish stub (the suite runs in plain node). */
function stubFieldset(html) {
  const rows = [...html.matchAll(/<li class="pf2edc-pin-row"[^>]*>([\s\S]*?)<\/li>/g)].map((m) => {
    const inputs = [...m[1].matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)].map((i) => ({ name: i[1], value: i[2] }));
    return {
      querySelector: (sel) => {
        const suffix = sel.match(/\$="([^"]+)"/)?.[1];
        return inputs.find((i) => i.name.endsWith(suffix)) ?? null;
      },
    };
  });
  return { dataset: { force: "f1" }, querySelectorAll: (sel) => (sel.includes("pin") ? rows : []) };
}

describe("pinRowsHtml (#1222)", () => {
  it("renders name, level, per-creature XP, a count input, hidden fields and remove", () => {
    const html = pinRowsHtml(withPins([troll]), labels);
    expect(html).toContain('class="pf2edc-force-pins"');
    expect(html).toContain("Troll");
    expect(html).toContain(`${xpFor(0)} XP`);
    expect(html).toContain('name="force-f1-pin-0-count"');
    for (const f of ["pack", "id", "name", "level"]) expect(html).toContain(`name="force-f1-pin-0-${f}"`);
    expect(html).toContain("pf2edc-pin-remove");
  });
  it("escapes creature names", () => {
    const html = pinRowsHtml(withPins([ogre]), labels);
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b>");
    expect(html).toContain("&quot;x&quot;");
  });
  it("renders an empty list for no pins", () => {
    expect(pinRowsHtml(withPins([]), labels)).toContain('<ul class="pf2edc-force-pins"></ul>');
  });
});

describe("forceSectionHtml with pins", () => {
  it("includes the list and the Pick creature button after the filters", () => {
    const html = forceSectionHtml(withPins([troll]), 0, labels);
    expect(html).toContain('data-action="pickCreature" data-force="f1"');
    expect(html.indexOf("force-f1-environments")).toBeLessThan(html.indexOf("pf2edc-force-pins"));
  });
  it("REGRESSION: removing the pin group leaves markup free of any pin trace", () => {
    const html = forceSectionHtml(defaultForce(0), 0, {});
    const stripped = html.replace(/<div class="form-group pf2edc-force-pins-group">[\s\S]*?<\/div>/, "");
    expect(stripped).not.toMatch(/pin/i);
  });
});

describe("readPinsFromForm", () => {
  it("round-trips rendered rows", () => {
    const html = pinRowsHtml(withPins([troll, goblin]), labels);
    expect(readPinsFromForm(stubFieldset(html))).toEqual([troll, goblin]);
  });
  it("round-trips after removing a middle row (non-contiguous indexes)", () => {
    const html = pinRowsHtml(withPins([troll, ogre, goblin]), labels);
    const rows = html.match(/<li class="pf2edc-pin-row"[\s\S]*?<\/li>/g);
    const without = rows[0] + rows[2];
    const read = readPinsFromForm(stubFieldset(without));
    expect(read.map((p) => p.id)).toEqual(["t", "g"]);
    expect(read[1].count).toBe(3);
  });
  it("tolerates a fieldset with no pin rows or no querySelectorAll", () => {
    expect(readPinsFromForm({ querySelectorAll: () => [] })).toEqual([]);
    expect(readPinsFromForm({ dataset: { force: "f1" } })).toEqual([]);
  });
  it("sanitizes bad values from the form", () => {
    const fs = {
      querySelectorAll: () => [
        { querySelector: (sel) => ({ value: sel.includes("level") ? "NaN" : sel.includes("count") ? "99" : "x" }) },
      ],
    };
    expect(readPinsFromForm(fs)).toEqual([]);
  });
  it("readForcesFromForm carries pins into force.pinned", () => {
    const html = pinRowsHtml(withPins([troll]), labels);
    const fs = Object.assign(stubFieldset(html), { dataset: { force: "f1" } });
    const vals = { "force-f1-share": "100" };
    const root = {
      querySelectorAll: (sel) => (sel.startsWith("fieldset") ? [fs] : []),
      querySelector: (sel) => {
        const n = sel.match(/name="([^"]+)"/)?.[1];
        if (sel.startsWith('input[type="hidden"]')) return { value: "" };
        return n in vals ? { value: vals[n] } : null;
      },
    };
    expect(readForcesFromForm(root)[0].pinned).toEqual([troll]);
  });
});

describe("forceSummaryText with pins", () => {
  it("adds '+N pinned' counting total creatures", () => {
    const f = { hostility: "players", share: 40, pinned: [troll, goblin] };
    expect(forceSummaryText(f, { pinnedSummary: "+{n} pinned" })).toBe("Party only · 40% · +5 pinned");
  });
  it("is unchanged with no pins", () => {
    expect(forceSummaryText({ hostility: "players", share: 40, pinned: [] })).toBe("Party only · 40%");
    expect(forceSummaryText({ hostility: "players", share: 40 })).toBe("Party only · 40%");
  });
});

describe("forceBudgetLine", () => {
  it("reports pinned XP, filler XP and no over-budget flag", () => {
    const r = forceBudgetLine({ force: withPins([{ ...goblin, level: 5, count: 1 }]), cap: 100, partyLevel: 5 });
    expect(r).toEqual({ pinnedXp: xpFor(0), fillerXp: 100 - xpFor(0), over: false });
  });
  it("flags over-budget with filler 0", () => {
    const r = forceBudgetLine({ force: withPins([{ ...troll, count: 20 }]), cap: 50, partyLevel: 5 });
    expect(r.over).toBe(true);
    expect(r.fillerXp).toBe(0);
  });
  it("no pins -> zero pinned, full filler", () => {
    expect(forceBudgetLine({ force: defaultForce(0), cap: 80, partyLevel: 3 })).toEqual({ pinnedXp: 0, fillerXp: 80, over: false });
  });
});
