// #4058: finds compendium uuids written with a document NAME where Foundry resolves by document id only (#2088): `fromUuid("Compendium.pf2e.feat-effects.Item.Effect: Guided by the
// Stars")` returns null on the live world. Pure text scan (no Foundry, no pack): used by tests/compendium-name-uuid-scan.test.mjs over scripts/, tools/ and data/.
const DOC_TYPES = "Item|Actor|JournalEntry|RollTable|Macro|Adventure";
// Compendium.<pack>.<Type>.<tail>: the pack may itself be a template expression (`${pack}`); the tail runs to a quote, bracket or end of the token
const UUID_RE = new RegExp(String.raw`Compendium\.([A-Za-z0-9\${}._-]+?)\.(${DOC_TYPES})\.(\$\{[^}]*\}|[^"'\`\]\)\s<}]+(?: [^"'\`\]\)<}]*)?)`, "g");
const ID_RE = /^[A-Za-z0-9]{16}$/;
/** A template expression that carries a document id (`dazzled._id`, `entry._id`, `hit.id`, `id`). */
const ID_EXPR_RE = /^\$\{\s*[\w.?[\]]*\b_?[iI][dD]\s*\}$/;

/** The index of a `//` that starts a trailing comment (outside any string), or -1. */
function commentStart(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (quote) {
      if (c === "\\") i += 1;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "/" && line[i + 1] === "/") return i;
  }
  return -1;
}

function findings(text, file, line) {
  const out = [];
  for (const m of text.matchAll(UUID_RE)) {
    const before = text.slice(Math.max(0, m.index - 7), m.index);
    if (before.endsWith("@UUID[")) continue; // a prose link in pack text or a chat card: not a lookup
    const tail = m[3];
    const ok = tail.startsWith("${") ? ID_EXPR_RE.test(tail) : ID_RE.test(tail);
    if (!ok) out.push({ file, line, text: m[0].trim() });
  }
  return out;
}

/** The name-style compendium uuids in one JS/MJS source: comments and `@UUID[...]` prose links are skipped. */
export function scanSource(source, file = "<source>") {
  const out = [];
  let inBlock = false;
  source.split("\n").forEach((raw, i) => {
    let line = raw;
    if (inBlock) {
      const end = line.indexOf("*/");
      if (end < 0) return;
      inBlock = false;
      line = line.slice(end + 2);
    }
    if (/^\s*(\/\/|\*)/.test(line)) return;
    const start = line.indexOf("/*");
    if (start >= 0 && !/["'`].*\/\*/.test(line.slice(0, start + 2))) {
      const end = line.indexOf("*/", start + 2);
      if (end < 0) { inBlock = true; line = line.slice(0, start); } else line = line.slice(0, start) + line.slice(end + 2);
    }
    const c = commentStart(line);
    out.push(...findings(c >= 0 ? line.slice(0, c) : line, file, i + 1));
  });
  return out;
}

/** The name-style compendium uuids in one JSON document: only a WHOLE-string value is a uuid; a string with markup is prose (pack text, a reviewer note). */
export function scanJson(json, file = "<json>") {
  const out = [];
  const walk = (v) => {
    if (typeof v === "string") {
      if (!v.includes("<") && !v.includes("@UUID") && /^Compendium\./.test(v)) out.push(...findings(v, file, 0));
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(json);
  return out;
}
