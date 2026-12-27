/**
 * #3941: readable names for sound samples. The Sound Preview window and the sound Library show `Fake Door Creak #12`
 * instead of `fake_door_creak_012.ogg`; the full decoded path stays as the tooltip and the raw name stays in the data attributes.
 * A pure leaf: no imports, no Foundry globals, never throws.
 *
 * `sampleDisplayName(path)` rules, in order: (1) the last path segment, URI-decoded safely (a malformed escape keeps the raw text), the
 * extension dropped; (2) split on `_`, runs of `-` and spaces, stray separators trimmed; (3) the trailing index: the final run of 1 to 4 digit
 * tokens (or the 1 to 4 digits ending the last token) becomes a variant label, leading zeros dropped, groups joined by a hyphen
 * (`012` -> `#12`, `001-04` -> `#1-4`); with no trailing number, the LAST 1 to 3 digit token that is not the first token is the index, shown at the end (a leading number and a non-trailing four-digit number stay in place); (4) case: all-lowercase words are Title Case, mixed-case words are kept, an ALL-CAPS word of 5 or more
 * letters becomes Title Case and a short one (4 or fewer) stays as written, a token mixing letters and digits is kept with its first letter
 * capitalised, a decimal (`5.1`) is kept intact; (5) fewer than 3 letters left: the parent folder's readable name is prefixed
 * (`Fake Impacts · Qz #18`); (6) over 60 characters, cut at the last word boundary with an ellipsis (a hard cut only for one word alone over the limit).
 */

const EXTENSIONS = /\.(ogg|mp3|wav|flac|webm|m4a)$/i;
const MAX_LENGTH = 60;

const decode = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The decoded game path (what the tooltip shows). */
export const decodedPath = (path) => decode(String(path ?? ""));

const segmentsOf = (path) => decodedPath(path).split("/").filter((s) => s !== "");

const capitalise = (word) => (word ? word.charAt(0).toUpperCase() + word.slice(1) : word);

/** One word as it is displayed (rule 4). */
function caseWord(word) {
  if (/^\d+(\.\d+)+$/.test(word)) return word; // a decimal such as 5.1
  const letters = word.replace(/[^A-Za-z]/g, "");
  if (/\d/.test(word) && letters) return capitalise(word); // a letter-and-digit code token
  if (!letters) return word;
  if (word === word.toLowerCase()) return capitalise(word);
  if (word === word.toUpperCase()) return letters.length >= 5 ? capitalise(word.toLowerCase()) : word;
  return word; // already mixed case
}

/** `{ words, index }` of one file or folder name: the cased words and the variant label (`#12`) or "". */
function parts(name) {
  const tokens = name.replace(EXTENSIONS, "").split(/[_\s]+|-+/).filter((t) => t !== "");
  const tail = [];
  while (tokens.length && /^\d{1,4}$/.test(tokens[tokens.length - 1])) tail.unshift(tokens.pop());
  if (!tail.length) {
    const at = tokens.map((t, i) => i > 0 && /^\d{1,3}$/.test(t)).lastIndexOf(true); // a variant number that is not trailing: the LAST 1-3 digit token that is not the first token; a leading number and a non-trailing 4-digit one (a year) stay in the name
    if (at >= 0) tail.push(...tokens.splice(at, 1));
  }
  if (!tail.length && tokens.length) {
    const glued = /^([A-Za-z]+?)(\d{1,4})$/.exec(tokens[tokens.length - 1]); // `Qz018`: the digits ending the last token are the index
    if (glued && !/[A-Za-z]\d+[A-Za-z]/.test(tokens[tokens.length - 1])) {
      tokens[tokens.length - 1] = glued[1];
      tail.push(glued[2]);
    }
  }
  const index = tail.length ? `#${tail.map((g) => String(Number(g))).join("-")}` : "";
  return { words: tokens.map(caseWord), index };
}

/** Rule 6: over 60 characters, cut at the last word boundary that leaves room for the ellipsis (a hard cut only when one word alone exceeds the limit). */
function cut(text) {
  if (text.length <= MAX_LENGTH) return text;
  const room = MAX_LENGTH - 1;
  const boundary = text[room] === " " ? room : text.lastIndexOf(" ", room);
  return `${text.slice(0, boundary > 0 ? boundary : room).trimEnd()}…`;
}

/** The readable name of the sample at `path`. Never throws, never returns an empty string for a non-empty path. */
export function sampleDisplayName(path) {
  try {
    const segments = segmentsOf(path);
    const last = segments[segments.length - 1] ?? "";
    if (!last) return "";
    const { words, index } = parts(last);
    const letterCount = words.join("").replace(/[^A-Za-z]/g, "").length;
    let text = [words.join(" "), index].filter(Boolean).join(" ");
    if (letterCount < 3 && segments.length > 1) {
      const folder = parts(segments[segments.length - 2]).words.join(" "); // the parent folder's readable name (its own index is dropped)
      if (folder) text = `${folder} · ${text}`;
    }
    return cut(text || last);
  } catch {
    return String(path ?? "");
  }
}

/**
 * `rows` (each with a `path`) as `{ ...row, display, title, hint? }`: `display` the readable name, `title` the decoded path (the tooltip),
 * `hint` the parent folder, set only when two or more rows of this list read the same and live in different folders (the same file twice in
 * one folder gets none). A list is one pool, one candidate list, one layer pool or one library folder.
 */
export function displayNames(rows) {
  const list = Array.from(rows ?? []).map((row) => {
    const segments = segmentsOf(row?.path);
    return { row, display: sampleDisplayName(row?.path), folder: segments.length > 1 ? segments[segments.length - 2] : "" };
  });
  const folders = new Map();
  for (const { display, folder } of list) folders.set(display, (folders.get(display) ?? new Set()).add(folder));
  return list.map(({ row, display, folder }) => ({
    ...row,
    display,
    title: decodedPath(row?.path),
    ...(folders.get(display).size > 1 && folder ? { hint: folder } : {}),
  }));
}
