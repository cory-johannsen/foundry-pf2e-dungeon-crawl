// #2806: the marker-delimited generated block of docs/architecture.md. Only the text between the two markers is generated.
export const ARCH_START = "<!-- generated:architecture-graph:start -->";
export const ARCH_END = "<!-- generated:architecture-graph:end -->";

const countOf = (text, needle) => text.split(needle).length - 1;

/** Offsets of the one start and one end marker, or null (missing, duplicated or out of order). */
function locate(text, start, end) {
  if (countOf(text, start) !== 1 || countOf(text, end) !== 1) return null;
  const s = text.indexOf(start);
  const e = text.indexOf(end);
  return s < e ? { s, e } : null;
}

/** The text strictly between the markers, or null. */
export function extractBlock(text, start = ARCH_START, end = ARCH_END) {
  const at = locate(text, start, end);
  return at ? text.slice(at.s + start.length, at.e) : null;
}

/** `text` with the region between the markers replaced by `body` (surrounded by single newlines); throws without the markers. */
export function replaceBlock(text, start, end, body) {
  const at = locate(text, start, end);
  if (!at) throw new Error(`generated block markers missing, duplicated or out of order: ${start} .. ${end}`);
  return `${text.slice(0, at.s + start.length)}\n${String(body).replace(/^\n+|\n+$/g, "")}\n${text.slice(at.e)}`;
}

/** `[fromLine, toLine]` (1-based, inclusive) of the lines between the markers, or null. */
export function insideRegions(text, start = ARCH_START, end = ARCH_END) {
  const at = locate(text, start, end);
  if (!at) return null;
  const line = (offset) => text.slice(0, offset).split("\n").length;
  return [line(at.s) + 1, line(at.e) - 1];
}
