#!/usr/bin/env node
/**
 * #2388: the symbol graph of `scripts/dungeon-combat.mjs`.
 *
 * Lists every top-level symbol (function, const, let, var, class) with its line range, what other top-level
 * symbols it refers to, its strongly connected component and its layer, and writes the cluster report
 * `docs/dungeon-combat-clusters.md` that the decomposition (one cluster per PR) is planned from.
 *
 * Usage:  node tools/combat-symbol-graph.mjs [--file scripts/dungeon-combat.mjs] [--check] [--needs <cluster>]
 *   (no flag)  print the report to stdout
 *   --check    exit 1 when the report differs from docs/dungeon-combat-clusters.md (or the file named by --report)
 *   --needs C  list what cluster C still needs from symbols that are not yet in a combat-* module
 *
 * Approximations (the report says so too): references are found by identifier, so a local variable or an object
 * key that shares a top-level symbol's name counts as a reference (an over-approximation, never a miss); a
 * property access `x.name` does not.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_FILE = "scripts/dungeon-combat.mjs";
const REPORT_PATH = "docs/dungeon-combat-clusters.md";

/* ----------------------------------------------------------------------------------------- tokenizer */

const REGEX_PRECEDERS = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
const REGEX_KEYWORDS = new Set(["return", "typeof", "case", "in", "of", "delete", "void", "throw", "new", "else", "do", "yield", "await"]);

/**
 * The source with comments and the text of strings, template literals and regex literals blanked to spaces
 * (newlines kept, so line numbers hold). A `${ ... }` expression inside a template literal is kept: it is code.
 */
export function stripSource(src) {
  const out = [];
  const n = src.length;
  let i = 0;
  const stack = []; // template nesting: brace depth at which a `${` was opened
  let braceDepth = 0;
  let lastSig = ""; // last significant (non-space) char emitted as code
  let lastWord = "";
  const blank = (ch) => (ch === "\n" ? "\n" : " ");
  const readTemplate = () => {
    // at the char after an opening backtick or after the closing brace of a `${}`; blanks text until `${` or the closing backtick
    while (i < n) {
      const ch = src[i];
      if (ch === "\\") {
        out.push(" ", blank(src[i + 1] ?? " "));
        i += 2;
      } else if (ch === "`") {
        out.push(" ");
        i += 1;
        lastSig = "`";
        lastWord = "";
        return;
      } else if (ch === "$" && src[i + 1] === "{") {
        out.push("  ");
        i += 2;
        stack.push(braceDepth);
        braceDepth += 1;
        lastSig = "{";
        lastWord = "";
        return;
      } else {
        out.push(blank(ch));
        i += 1;
      }
    }
  };
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === "/" && next === "/") {
      while (i < n && src[i] !== "\n") {
        out.push(" ");
        i += 1;
      }
    } else if (ch === "/" && next === "*") {
      out.push("  ");
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        out.push(blank(src[i]));
        i += 1;
      }
      out.push("  ");
      i += 2;
    } else if (ch === "'" || ch === '"') {
      out.push(" ");
      i += 1;
      while (i < n && src[i] !== ch && src[i] !== "\n") {
        if (src[i] === "\\") {
          out.push(" ", blank(src[i + 1] ?? " "));
          i += 2;
        } else {
          out.push(" ");
          i += 1;
        }
      }
      out.push(" ");
      i += 1;
      lastSig = ch;
      lastWord = "";
    } else if (ch === "`") {
      out.push(" ");
      i += 1;
      readTemplate();
    } else if (ch === "/") {
      const regexOk = lastSig === "" || REGEX_PRECEDERS.has(lastSig) || (/[A-Za-z_$]/.test(lastSig) && REGEX_KEYWORDS.has(lastWord));
      if (regexOk) {
        out.push(" ");
        i += 1;
        let inClass = false;
        while (i < n && src[i] !== "\n") {
          const c = src[i];
          if (c === "\\") {
            out.push(" ", " ");
            i += 2;
            continue;
          }
          if (c === "[") inClass = true;
          else if (c === "]") inClass = false;
          else if (c === "/" && !inClass) break;
          out.push(" ");
          i += 1;
        }
        out.push(" ");
        i += 1;
        while (i < n && /[a-z]/.test(src[i])) {
          out.push(" ");
          i += 1;
        }
        lastSig = ")";
        lastWord = "";
      } else {
        out.push(ch);
        i += 1;
        lastSig = ch;
        lastWord = "";
      }
    } else if (ch === "{") {
      braceDepth += 1;
      out.push(ch);
      i += 1;
      lastSig = ch;
      lastWord = "";
    } else if (ch === "}") {
      braceDepth -= 1;
      out.push(ch);
      i += 1;
      if (stack.length && stack[stack.length - 1] === braceDepth) {
        stack.pop();
        // the `${` expression ends: the rest of the template literal follows
        out[out.length - 1] = " ";
        readTemplate();
      } else {
        lastSig = ch;
        lastWord = "";
      }
    } else if (/\s/.test(ch)) {
      out.push(ch);
      i += 1;
    } else if (/[A-Za-z_$]/.test(ch)) {
      let j = i;
      while (j < n && /[\w$]/.test(src[j])) j += 1;
      const word = src.slice(i, j);
      out.push(word);
      i = j;
      lastSig = word[word.length - 1];
      lastWord = word;
    } else {
      out.push(ch);
      i += 1;
      lastSig = ch;
      lastWord = "";
    }
  }
  return out.join("");
}

/* ----------------------------------------------------------------------------------------- symbols */

const RE_FUNCTION = /^(export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/;
const RE_VARIABLE = /^(export\s+)?(const|let|var)\s+([A-Za-z_$][\w$]*)\s*(=?)(.*)$/;
const RE_DESTRUCTURE = /^(export\s+)?(const|let|var)\s*[{[]([^}\]=]*)[}\]]/;
const RE_CLASS = /^(export\s+)?class\s+([A-Za-z_$][\w$]*)/;
const RE_IMPORT = /^import\b/;
const RE_CONTINUATION = /^[})\]\.\?:+\-*&|,=<>%^]/;
const STATE_INIT = /=\s*new\s+(?:Map|Set|WeakMap|WeakSet)\b/;

/**
 * The top-level declarations of a module: `[{ name, start, end, kind, exported, state }]` (1-based inclusive line
 * range; `kind` is function, const, let, var, class or statement; a column-0 statement that declares nothing,
 * such as a `Hooks.on(...)` registration, is kind `statement` named `<statement:LINE>`). `state` is true for a
 * `let`/`var` and for a binding initialised with `new Map/Set/WeakMap/WeakSet`. Imports are not symbols.
 */
export function parseSymbols(source) {
  const stripped = stripSource(source);
  const lines = stripped.split("\n");
  const found = []; // { names: [{name,kind,exported,state}], start }
  for (let ln = 0; ln < lines.length; ln += 1) {
    const text = lines[ln];
    if (!text || /^\s/.test(text) || !/\S/.test(text)) continue;
    if (RE_CONTINUATION.test(text)) continue;
    let m;
    if (RE_IMPORT.test(text)) {
      found.push({ start: ln + 1, decls: [], import: true });
    } else if ((m = RE_FUNCTION.exec(text))) {
      found.push({ start: ln + 1, decls: [{ name: m[2], kind: "function", exported: !!m[1], state: false }] });
    } else if ((m = RE_CLASS.exec(text))) {
      found.push({ start: ln + 1, decls: [{ name: m[2], kind: "class", exported: !!m[1], state: false }] });
    } else if ((m = RE_DESTRUCTURE.exec(text))) {
      const names = m[3].split(",").map((s) => s.split(":").pop().split("=")[0].trim()).filter((s) => /^[A-Za-z_$][\w$]*$/.test(s));
      found.push({ start: ln + 1, decls: names.map((name) => ({ name, kind: m[2], exported: !!m[1], state: m[2] !== "const" })) });
    } else if ((m = RE_VARIABLE.exec(text))) {
      const state = m[2] !== "const" || STATE_INIT.test(`${m[4]}${m[5]}`) || STATE_INIT.test(lines[ln + 1] ?? "");
      found.push({ start: ln + 1, decls: [{ name: m[3], kind: m[2], exported: !!m[1], state }] });
    } else {
      found.push({ start: ln + 1, decls: [{ name: `<statement:${ln + 1}>`, kind: "statement", exported: false, state: false }] });
    }
  }
  const symbols = [];
  for (let k = 0; k < found.length; k += 1) {
    const f = found[k];
    if (f.import) continue;
    const nextStart = k + 1 < found.length ? found[k + 1].start : lines.length + 1;
    let end = nextStart - 1;
    while (end > f.start && !/\S/.test(lines[end - 1])) end -= 1;
    for (const d of f.decls) symbols.push({ name: d.name, start: f.start, end, kind: d.kind, exported: d.exported, state: d.state });
  }
  // `export { a, b };` (no `from`) marks local symbols exported
  const byName = new Map(symbols.map((s) => [s.name, s]));
  for (const m of stripped.matchAll(/^export\s*\{([^}]*)\}\s*(from\b)?/gm)) {
    if (m[2]) continue;
    for (const part of m[1].split(",")) {
      const local = part.trim().split(/\s+as\s+/)[0].trim();
      if (byName.has(local)) byName.get(local).exported = true;
    }
  }
  return symbols;
}

/**
 * `Map<name, Set<name>>`: for each symbol, the other top-level symbols its range refers to (identifier match on the
 * stripped text; a property access `.name` is skipped; a symbol never depends on itself).
 */
export function symbolDeps(symbols, source) {
  const stripped = stripSource(source);
  const lines = stripped.split("\n");
  const names = new Set(symbols.filter((s) => s.kind !== "statement").map((s) => s.name));
  const deps = new Map();
  const ownRanges = new Map(); // a name declared on several symbols of one statement (destructuring) shares one range
  for (const s of symbols) {
    const key = `${s.start}:${s.end}`;
    if (!ownRanges.has(key)) {
      const body = lines.slice(s.start - 1, s.end).join("\n");
      const refs = new Set();
      for (const m of body.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)/g)) {
        const at = m.index;
        // `...name` is a spread of the variable (a reference); `.name` is a property (not)
        if (at >= 1 && body[at - 1] === "." && !(at >= 3 && body.slice(at - 3, at) === "...")) continue;
        if (names.has(m[1])) refs.add(m[1]);
      }
      ownRanges.set(key, refs);
    }
    const refs = new Set(ownRanges.get(key));
    refs.delete(s.name);
    // a destructuring statement declares several names: they are not dependencies of each other
    for (const t of symbols) if (t !== s && t.start === s.start) refs.delete(t.name);
    deps.set(s.name, refs);
  }
  return deps;
}

/** Strongly connected components (Tarjan), each an array of names, in reverse topological order (dependencies first). */
export function components(deps) {
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const out = [];
  let counter = 0;
  const visit = (root) => {
    // iterative Tarjan so the 1,200-node graph cannot overflow the call stack
    const work = [[root, [...(deps.get(root) ?? [])].filter((d) => deps.has(d)), 0]];
    index.set(root, counter);
    low.set(root, counter);
    counter += 1;
    stack.push(root);
    onStack.add(root);
    while (work.length) {
      const frame = work[work.length - 1];
      const [v, succ] = frame;
      if (frame[2] < succ.length) {
        const w = succ[frame[2]];
        frame[2] += 1;
        if (!index.has(w)) {
          index.set(w, counter);
          low.set(w, counter);
          counter += 1;
          stack.push(w);
          onStack.add(w);
          work.push([w, [...(deps.get(w) ?? [])].filter((d) => deps.has(d)), 0]);
        } else if (onStack.has(w)) {
          low.set(v, Math.min(low.get(v), index.get(w)));
        }
      } else {
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1][0];
          low.set(parent, Math.min(low.get(parent), low.get(v)));
        }
        if (low.get(v) === index.get(v)) {
          const comp = [];
          let w;
          do {
            w = stack.pop();
            onStack.delete(w);
            comp.push(w);
          } while (w !== v);
          out.push(comp);
        }
      }
    }
  };
  for (const v of deps.keys()) if (!index.has(v)) visit(v);
  return out;
}

/** `Map<name, layer>` over the condensation: 0 = depends on nothing else in the file, else 1 + the highest layer it depends on. */
export function layers(deps) {
  const comps = components(deps); // dependencies first
  const compOf = new Map();
  comps.forEach((c, i) => c.forEach((n) => compOf.set(n, i)));
  const layerOf = new Array(comps.length).fill(0);
  comps.forEach((c, i) => {
    let layer = 0;
    for (const n of c) {
      for (const d of deps.get(n) ?? []) {
        const j = compOf.get(d);
        if (j === undefined || j === i) continue;
        layer = Math.max(layer, layerOf[j] + 1);
      }
    }
    layerOf[i] = layer;
  });
  const out = new Map();
  for (const [n, i] of compOf) out.set(n, layerOf[i]);
  return out;
}

/* ----------------------------------------------------------------------------------------- clusters */

/** The ticket map's 13 bands (line ranges in the 31,275-line file of the ticket), scaled to the file's current length. */
export const BANDS = [
  { name: "setup-core", from: 1, label: "setup, initiative, small per-creature special cases" },
  { name: "turn-automation", from: 2200, label: "non-player turn automation, spell scope, area and range helpers" },
  { name: "damage-reactions", from: 4400, label: "reactions to damage, strike and attack execution" },
  { name: "self-entries", from: 7300, label: "soul abilities, self/heal/area entries, corpses, maneuvers, feats" },
  { name: "vocabulary-entries", from: 10000, label: "vocabulary and candidate entries, runes, kinetic, movement walk state" },
  { name: "other-reactions", from: 12800, label: "death-triggered and other-creature reactions, own-event triggers, save/condition reactions" },
  { name: "agent-turns", from: 15000, label: "external agent-controlled turn decisions, Swallow Whole" },
  { name: "strike-move-planning", from: 17500, label: "strike and move planning, carry, stride, trample, posture" },
  { name: "executors", from: 20000, label: "executors: cast/spell, damage, save, area, multi-strike, riders, dispel" },
  { name: "timed-self-effects", from: 22500, label: "timed and self effects, maneuvers, antagonize, curses, turn state" },
  { name: "summoning-own-state", from: 25000, label: "summoning, own-state, purge, corpses and souls" },
  { name: "feat-executors", from: 27500, label: "feat executors (Spellstrike, charge, coordinated, mythic)" },
  { name: "sustained-effects", from: 30000, label: "sustained effects and compulsion" },
];
const TICKET_LINES = 31275;

/** `Map<name, bandName>`: each symbol goes to the band its first line falls in, bands scaled to `totalLines`. */
export function assignBands(symbols, totalLines) {
  const scale = totalLines / TICKET_LINES;
  const edges = BANDS.map((b) => ({ ...b, at: b.from === 1 ? 1 : Math.round(b.from * scale) }));
  const out = new Map();
  for (const s of symbols) {
    let band = edges[0];
    for (const e of edges) if (s.start >= e.at) band = e;
    out.set(s.name, band.name);
  }
  return out;
}

const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);

/**
 * The markdown cluster report. `assignments` is `Map<name, cluster>`. Deterministic: the same source gives the same
 * text, which is what `--check` compares.
 */
export function clusterReport(symbols, deps, assignments, { file = DEFAULT_FILE, totalLines = 0, loadStatements = [] } = {}) {
  const real = symbols.filter((s) => s.kind !== "statement");
  const comps = components(deps);
  const layerOf = layers(deps);
  const bySize = comps.map((c) => c.length).sort((a, b) => b - a);
  const clusters = [...new Set(BANDS.map((b) => b.name))];
  const bandInfo = new Map(BANDS.map((b) => [b.name, b]));
  const bySymbol = new Map(real.map((s) => [s.name, s]));
  const used = new Map(); // name -> Set(bands that use it, home band excluded)
  for (const [n, ds] of deps) {
    const from = assignments.get(n);
    for (const d of ds) {
      const home = assignments.get(d);
      if (!home || home === from) continue;
      if (!used.has(d)) used.set(d, new Set());
      used.get(d).add(from);
    }
  }
  // foundation: symbols used from two or more other clusters, plus everything those need (so the foundation is closed)
  const foundation = new Set([...used].filter(([, by]) => by.size >= 2).map(([n]) => n));
  const queue = [...foundation];
  while (queue.length) {
    const n = queue.pop();
    for (const d of deps.get(n) ?? []) {
      if (!foundation.has(d) && bySymbol.has(d)) {
        foundation.add(d);
        queue.push(d);
      }
    }
  }
  const lineCount = (names) => [...names].reduce((a, n) => a + (bySymbol.get(n) ? bySymbol.get(n).end - bySymbol.get(n).start + 1 : 0), 0);
  const stateSyms = real.filter((s) => s.state);
  const exportCount = real.filter((s) => s.exported).length;

  const L = [];
  L.push("# dungeon-combat.mjs cluster report (#2388)", "");
  L.push("Generated by `node tools/combat-symbol-graph.mjs` (CI-free guard: `--check`). Do not hand-edit; rerun the tool.", "");
  L.push("Approximations: a reference is an identifier match inside a symbol's line range (a local variable or object key named like a top-level symbol counts, so dependencies are over-counted, never missed; a property access `x.name` does not count). Bands are the ticket's 13 line ranges scaled to the file's current length, a symbol goes to the band its first line is in: they are a starting map, not a design. Line counts are symbol ranges: the comment and blank lines between symbols belong to none, so the sums are below the file length.", "");
  L.push("## Counts", "");
  L.push(`| Fact | Plan table (2026-12-13) | This report (${file}) |`, "|---|---|---|");
  L.push(`| file size (lines) | 33,050 | ${totalLines.toLocaleString("en-US")} |`);
  L.push(`| top-level symbols | 1,236 | ${real.length.toLocaleString("en-US")} |`);
  L.push(`| exported symbols (declaration lines starting \`export\`) | 437 | ${exportCount} |`);
  L.push(`| module-level state bindings | 48 | ${stateSyms.length} |`);
  L.push(`| strongly connected components | 1,180 (largest 49, next 7) | ${comps.length.toLocaleString("en-US")} (largest ${bySize[0]}, next ${bySize[1] ?? 0}) |`);
  const maxLayer = Math.max(0, ...layerOf.values());
  const layerCount = new Map();
  for (const l of layerOf.values()) layerCount.set(l, (layerCount.get(l) ?? 0) + 1);
  L.push(`| layers | 23 (layer 0: 357) | ${maxLayer + 1} (layer 0: ${layerCount.get(0) ?? 0}) |`, "");
  const topScc = comps.reduce((a, c) => (c.length > a.length ? c : a), []);
  const topLayer = topScc.length > 1 ? layerOf.get(topScc[0]) : maxLayer + 1;
  const belowTop = real.filter((s) => (layerOf.get(s.name) ?? 0) < topLayer);
  L.push("## Findings for the owner", "");
  L.push(`- **Band-by-band extraction does not stand alone.** Taking symbols used from two or more other bands, plus what they need, gives a foundation of ${foundation.size} of ${real.length} symbols (${pct(foundation.size, real.length)}%). The 13 bands are tangled: one ${topScc.length}-symbol component spans ${new Set(topScc.map((n) => assignments.get(n))).size} of them.`);
  L.push(`- **A layer-ordered extraction works.** The ${belowTop.length} symbols (${pct(belowTop.length, real.length)}%) in layers below that component depend on nothing above them, so they can leave the core in layer slices (see the cumulative table) with no upward import; that component and everything above it (${real.length - belowTop.length} symbols) stay as the orchestration core until last, or are split by the owner's call.`);
  L.push(`- **State.** ${stateSyms.length} module-level bindings; those referenced from two or more bands are marked shared in the state table and must move with their readers and writers.`, "");
  L.push("## Strongly connected components of more than one symbol", "");
  for (const c of comps.filter((c) => c.length > 1).sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]))) {
    const homes = [...new Set(c.map((n) => assignments.get(n)))];
    L.push(`- **${c.length} symbols**, bands: ${homes.join(", ")}`, `  - ${[...c].sort().join(", ")}`);
  }
  L.push("", "## Layer histogram", "", "| Layer | Symbols |", "|---|---|");
  for (let l = 0; l <= maxLayer; l += 1) L.push(`| ${l} | ${layerCount.get(l) ?? 0} |`);
  // cumulative view: what a layer-by-layer (bottom-up) extraction would hold at each ceiling
  const sccTop = comps.length ? comps.reduce((a, c) => (c.length > a.length ? c : a), []) : [];
  const sccLayer = sccTop.length > 1 ? layerOf.get(sccTop[0]) : null;
  L.push("", "## Cumulative layers (a bottom-up extraction up to each layer)", "");
  L.push("A symbol in layer N depends only on layers below N (or on its own component), so the symbols in layers 0..N can leave the core together without any upward import. Lines and exports are the totals for layers 0..N.", "");
  L.push("| Up to layer | Symbols | Lines | Exports | State bindings | Share of symbols |", "|---|---|---|---|---|---|");
  let cumSyms = 0;
  for (let l = 0; l <= maxLayer; l += 1) {
    const upTo = real.filter((s) => (layerOf.get(s.name) ?? 0) <= l);
    cumSyms = upTo.length;
    L.push(`| ${l} | ${cumSyms} | ${lineCount(upTo.map((s) => s.name))} | ${upTo.filter((s) => s.exported).length} | ${upTo.filter((s) => s.state).length} | ${pct(cumSyms, real.length)}% |`);
  }
  if (sccLayer != null) {
    const below = real.filter((s) => (layerOf.get(s.name) ?? 0) < sccLayer);
    L.push("", `The largest component (${sccTop.length} symbols) sits in layer ${sccLayer}. Layers 0-${sccLayer - 1} hold **${below.length} symbols (${pct(below.length, real.length)}%) and ${lineCount(below.map((s) => s.name))} lines** and depend on nothing above them; layer ${sccLayer} upward holds ${real.length - below.length} symbols and ${lineCount(real.filter((s) => (layerOf.get(s.name) ?? 0) >= sccLayer).map((s) => s.name))} lines, the orchestration the component ties together.`);
  }
  L.push("", "## Bands (the ticket's 13 clusters mapped onto symbols)", "");
  L.push("| Band | Description | Symbols | Lines | Exports | State | Uses from other bands | Used by other bands |", "|---|---|---|---|---|---|---|---|");
  const bandStats = new Map();
  for (const c of clusters) {
    const syms = real.filter((s) => assignments.get(s.name) === c);
    const usesOut = new Set();
    for (const s of syms) for (const d of deps.get(s.name) ?? []) if (bySymbol.has(d) && assignments.get(d) !== c) usesOut.add(d);
    const usedIn = syms.filter((s) => (used.get(s.name)?.size ?? 0) > 0).length;
    bandStats.set(c, { syms, usesOut });
    L.push(`| ${c} | ${bandInfo.get(c).label} | ${syms.length} | ${lineCount(syms.map((s) => s.name))} | ${syms.filter((s) => s.exported).length} | ${syms.filter((s) => s.state).length} | ${usesOut.size} | ${usedIn} |`);
  }
  // foundation, grouped by home band (the theme the report can derive); at most 8 groups
  const fByBand = new Map();
  for (const n of foundation) {
    const b = assignments.get(n);
    if (!fByBand.has(b)) fByBand.set(b, []);
    fByBand.get(b).push(n);
  }
  const ranked = [...fByBand].sort((a, b) => lineCount(b[1]) - lineCount(a[1]) || a[0].localeCompare(b[0]));
  const groups = ranked.slice(0, 7).map(([b, names]) => ({ name: `foundation-${b}`, names: [...names] }));
  const rest = ranked.slice(7).flatMap(([, names]) => names);
  if (rest.length) groups.push({ name: "foundation-other", names: rest });
  L.push("", "## Foundation list", "");
  L.push(`Symbols used from two or more other bands, plus everything those need (the set is closed downward), grouped by the band that defines them (at most 8 groups). **${foundation.size} symbols, ${lineCount(foundation)} lines** (${pct(foundation.size, real.length)}% of the symbols).`, "");
  L.push("| Group | Symbols | Lines | Layer range | State bindings |", "|---|---|---|---|---|");
  for (const g of groups) {
    const ls = g.names.map((n) => layerOf.get(n) ?? 0);
    L.push(`| ${g.name} | ${g.names.length} | ${lineCount(g.names)} | ${Math.min(...ls)}-${Math.max(...ls)} | ${g.names.filter((n) => bySymbol.get(n)?.state).length} |`);
  }
  L.push("");
  for (const g of groups) L.push(`<details><summary>${g.name}</summary>`, "", [...g.names].sort().join(", "), "", "</details>", "");
  // cluster order: Kahn over the band graph with the foundation removed
  const need = new Map(); // band -> Map(otherBand -> count of non-foundation symbols it uses there)
  for (const c of clusters) {
    const m = new Map();
    for (const s of bandStats.get(c).syms) {
      if (foundation.has(s.name)) continue;
      for (const d of deps.get(s.name) ?? []) {
        const home = assignments.get(d);
        if (!bySymbol.has(d) || foundation.has(d) || !home || home === c) continue;
        m.set(home, (m.get(home) ?? 0) + 1);
      }
    }
    need.set(c, m);
  }
  const order = [];
  const remaining = new Set(clusters.filter((c) => c !== "setup-core"));
  const done = new Set();
  const cyclic = [];
  while (remaining.size) {
    const ready = [...remaining].filter((c) => [...need.get(c).keys()].every((o) => o === "setup-core" || done.has(o) || !remaining.has(o) || o === c));
    // note: needs on setup-core are upward edges into the core (reported, not ordered)
    let pick;
    if (ready.length) {
      pick = ready.sort((a, b) => bandStats.get(a).syms.length - bandStats.get(b).syms.length || a.localeCompare(b))[0];
    } else {
      pick = [...remaining].sort((a, b) => [...need.get(a).keys()].filter((o) => remaining.has(o)).length - [...need.get(b).keys()].filter((o) => remaining.has(o)).length || a.localeCompare(b))[0];
      cyclic.push(pick);
    }
    order.push(pick);
    done.add(pick);
    remaining.delete(pick);
  }
  L.push("## Ordered cluster list", "");
  L.push("Leaf clusters first: a cluster is ready when every non-foundation symbol it uses from another band is already in an extracted band. A cluster marked `cycle` still needs symbols from a band extracted after it; merge the two or move those symbols down first (the owner approves that here).", "");
  L.push("| # | Cluster | Symbols | Lines | State | Needs from the foundation | Needs from other clusters | Upward needs on the core |", "|---|---|---|---|---|---|---|---|");
  order.forEach((c, i) => {
    const syms = bandStats.get(c).syms.filter((s) => !foundation.has(s.name));
    const fNeeds = new Set();
    const coreNeeds = new Set();
    for (const s of syms) {
      for (const d of deps.get(s.name) ?? []) {
        if (foundation.has(d)) fNeeds.add(d);
        else if (assignments.get(d) === "setup-core" && bySymbol.has(d)) coreNeeds.add(d);
      }
    }
    const other = [...need.get(c)].filter(([o]) => o !== "setup-core").map(([o, k]) => `${o} (${k})`).join(", ") || "-";
    L.push(`| ${i + 1} | ${c}${cyclic.includes(c) ? " (cycle)" : ""} | ${syms.length} | ${lineCount(syms.map((s) => s.name))} | ${syms.filter((s) => s.state).length} | ${fNeeds.size} | ${other} | ${coreNeeds.size} |`);
  });
  L.push("", "The setup-core band stays in `dungeon-combat.mjs`. Needs listed under \"Upward needs on the core\" are symbols that live in setup-core today: each must move down (into the foundation) before its cluster can leave without an upward import.", "");
  // shared state
  L.push("## Module-level state and who touches it", "", "| Binding | Kind | Home band | Lines | Referenced from bands |", "|---|---|---|---|---|");
  const refBands = new Map();
  for (const [n, ds] of deps) for (const d of ds) if (bySymbol.get(d)?.state) {
    if (!refBands.has(d)) refBands.set(d, new Set());
    refBands.get(d).add(assignments.get(n));
  }
  for (const s of stateSyms.sort((a, b) => a.start - b.start)) {
    const bands = [...(refBands.get(s.name) ?? [])].sort();
    L.push(`| ${s.name} | ${s.kind} | ${assignments.get(s.name)} | ${s.start} | ${bands.length ? bands.join(", ") : "-"}${bands.length > 1 ? " **(shared)**" : ""} |`);
  }
  // load-time statements
  L.push("", "## Load-time statements (column-0 statements that are not declarations)", "");
  if (loadStatements.length) for (const s of loadStatements) L.push(`- line ${s.start}: \`${s.text}\``);
  else L.push("- none");
  // size target
  const core = real.filter((s) => assignments.get(s.name) === "setup-core");
  const coreLines = lineCount(core.map((s) => s.name));
  const header = real.length ? Math.max(0, Math.min(...real.map((s) => s.start)) - 1) : 0;
  // symbol ranges leave out the comment and blank lines between symbols: scale to the file's real line density
  const symbolLines = lineCount(real.map((s) => s.name));
  const density = symbolLines ? Math.max(1, (totalLines - header) / symbolLines) : 1;
  const target = Math.ceil(((coreLines * density + header) * 1.2) / 50) * 50;
  L.push("", "## Size target", "");
  L.push(`The core is the setup-core band (${core.length} symbols, ${coreLines} lines) scaled by the file's comment-and-blank density (x${density.toFixed(2)}), plus the ${header}-line import block, plus 20 percent: **under ${target.toLocaleString("en-US")} lines** (from ${totalLines.toLocaleString("en-US")} now). The foundation's ${foundation.size} symbols and the ${stateSyms.length} state bindings leave the core only through the clusters above; if the owner wants setup-core to shrink further, that is a later decision.`, "");
  return L.join("\n");
}

/** The module-level statements that run at load time (hooks, registrations): `[{ start, text }]`. */
export function loadStatements(source, symbols) {
  const lines = source.split("\n");
  return symbols.filter((s) => s.kind === "statement" && !/^export\s*\{/.test((source.split("\n")[s.start - 1] ?? "").trim())).map((s) => ({ start: s.start, text: (lines[s.start - 1] ?? "").trim().slice(0, 100) }));
}

/** The whole report for a source text. */
export function buildReport(source, file = DEFAULT_FILE) {
  const symbols = parseSymbols(source);
  const deps = symbolDeps(symbols, source);
  const totalLines = source.split("\n").length - (source.endsWith("\n") ? 1 : 0);
  const assignments = assignBands(symbols, totalLines);
  return clusterReport(symbols, deps, assignments, { file, totalLines, loadStatements: loadStatements(source, symbols) });
}

/**
 * What a cluster still needs: its symbols' dependencies that are outside the cluster and not in an extracted module.
 * `extracted` is a Set of symbol names already moved. Returns `string[]` (sorted).
 */
export function clusterNeeds(cluster, symbols, deps, assignments, extracted = new Set()) {
  const inCluster = new Set(symbols.filter((s) => assignments.get(s.name) === cluster).map((s) => s.name));
  const missing = new Set();
  for (const n of inCluster) for (const d of deps.get(n) ?? []) if (!inCluster.has(d) && !extracted.has(d)) missing.add(d);
  return [...missing].sort();
}

/* ----------------------------------------------------------------------------------------- CLI */

function main(argv) {
  const arg = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : null);
  const file = arg("--file") ?? DEFAULT_FILE;
  const source = readFileSync(resolve(ROOT, file), "utf8");
  if (argv.includes("--needs")) {
    const cluster = arg("--needs");
    const symbols = parseSymbols(source);
    const deps = symbolDeps(symbols, source);
    const assignments = assignBands(symbols, source.split("\n").length);
    console.log(clusterNeeds(cluster, symbols, deps, assignments).join("\n"));
    return 0;
  }
  const report = buildReport(source, file);
  if (argv.includes("--check")) {
    const path = resolve(ROOT, arg("--report") ?? REPORT_PATH);
    const current = existsSync(path) ? readFileSync(path, "utf8") : "";
    if (current.trimEnd() !== report.trimEnd()) {
      console.error(`${REPORT_PATH} is out of date: run \`node tools/combat-symbol-graph.mjs > ${REPORT_PATH}\``);
      return 1;
    }
    return 0;
  }
  process.stdout.write(`${report}\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
