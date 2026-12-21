import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

// #3249: pf2e's ActorPF2e#applyDamage takes `rollOptions` as a SET (default `new Set()`). applyIWR only spreads it, so an Array works until the
// damage leaves HP at 0: that branch calls `rollOptions.has("item:trait:death")` (pf2e 8.7.2 pf2e.mjs ~33926) and an Array throws "r.has is not a
// function". A full-HP path never reaches it, so CI and a full-HP live control both missed it. Whole-scripts scan: every `applyDamage(` call
// whose argument names `rollOptions` must give it as `new Set(...)`, and no object that builds applyDamage arguments (it has `damage` and `token`
// keys) may carry `rollOptions` as anything but a Set.
const SCRIPTS = new URL("../scripts/", import.meta.url);
const files = readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs"));
const src = (f) => readFileSync(new URL(f, SCRIPTS), "utf8");

/** Deliberate exceptions: "file: reason". None today. */
const ALLOW = new Set([]);

/** The balanced text starting at the opener at `i` ( `(` or `{` ), strings and comments ignored loosely. */
function balanced(text, i) {
  const open = text[i];
  const close = open === "(" ? ")" : "}";
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    const ch = text[j];
    if (ch === open) depth++;
    else if (ch === close && --depth === 0) return text.slice(i, j + 1);
  }
  return text.slice(i);
}
/** The innermost `{...}` around index `at`. */
function enclosingObject(text, at) {
  let depth = 0;
  for (let j = at; j >= 0; j--) {
    if (text[j] === "}") depth++;
    else if (text[j] === "{") { if (depth === 0) return balanced(text, j); depth--; }
  }
  return "";
}
const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
const optionValue = (obj) => {
  const prop = /\brollOptions\s*:\s*([^,}\n]*)/.exec(obj);
  if (prop) return prop[1].trim();
  return /\brollOptions\s*[,}]/.test(obj) ? "<shorthand>" : null;
};

describe("applyDamage's rollOptions is a Set (#3249)", () => {
  it("scans every script (the guard itself sees the scripts)", () => {
    expect(files.length).toBeGreaterThan(300);
  });
  it("no `applyDamage(...)` call argument gives rollOptions as an Array or a bare variable", () => {
    const bad = [];
    for (const f of files) {
      const text = stripComments(src(f));
      for (const m of text.matchAll(/\.applyDamage\s*\(/g)) {
        const arg = balanced(text, m.index + m[0].length - 1);
        const v = optionValue(arg);
        if (v !== null && !v.startsWith("new Set(") && !ALLOW.has(f)) bad.push(`${f}: applyDamage rollOptions: ${v}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it("no object that builds applyDamage arguments (damage + token keys) carries rollOptions other than a Set", () => {
    const bad = [];
    for (const f of files) {
      const text = stripComments(src(f));
      for (const m of text.matchAll(/\brollOptions\b/g)) {
        const obj = enclosingObject(text, m.index);
        if (!/\bdamage\s*[:,]/.test(obj) || !/\btoken\b/.test(obj)) continue;
        const v = optionValue(obj);
        if (v !== null && !v.startsWith("new Set(") && !ALLOW.has(f)) bad.push(`${f}: ${v}`);
      }
    }
    expect([...new Set(bad)]).toEqual([]);
  });
  it("catches the shapes it exists for (self-test on text)", () => {
    const t = "await actor.applyDamage({ damage, token, rollOptions: [\n ...x,\n] });";
    const arg = balanced(t, t.indexOf("(", t.indexOf("applyDamage")));
    expect(optionValue(arg)).toBe("[");
    expect(optionValue("{ damage, token, rollOptions: new Set(['a']) }")).toMatch(/^new Set\(/);
    expect(optionValue("{ damage, token, rollOptions }")).toBe("<shorthand>");
    expect(optionValue("{ damage, token }")).toBeNull();
  });
});
