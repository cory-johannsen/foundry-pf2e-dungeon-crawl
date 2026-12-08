// #1740: the AI Log sidebar tab must stay hidden unless it is the active tab.
// Foundry hides inactive sidebar tabs with a `display` rule of the same
// specificity as a bare class selector, so an unconditional `display` on the
// tab class (loaded later) keeps every inactive tab on screen.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles/dungeon.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
const TAB = ".pf2edc-ai-action-log-tab";

describe("AI Log sidebar tab CSS (#1740)", () => {
  it("never sets display on the bare tab selector (it would override Foundry's inactive-tab hiding)", () => {
    const bare = rules.filter((r) => r.selector.split(",").map((s) => s.trim()).includes(TAB));
    expect(bare.length).toBeGreaterThan(0);
    for (const r of bare) expect(r.body).not.toMatch(/(^|;|\s)display\s*:/);
  });
  it("shows it as a flex column only when active, and hides it otherwise", () => {
    const active = rules.find((r) => r.selector === `${TAB}.active`);
    expect(active?.body).toMatch(/display\s*:\s*flex/);
    const hidden = rules.find((r) => r.selector === `${TAB}:not(.active)`);
    expect(hidden?.body).toMatch(/display\s*:\s*none/);
  });
});
