// #2197: find the descriptionHash rows of a data/*.json value and check them
// against the pinned pf2e description hashes (tools/lib/pf2e-description-hashes.mjs).

/** Every object with a string descriptionHash, at any depth; a row's nested `fixture` copy is not descended into. */
export function findHashRows(json) {
  const out = [];
  const walk = (value, pointer) => {
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(v, `${pointer}[${i}]`));
    } else if (value && typeof value === "object") {
      if (typeof value.descriptionHash === "string") {
        out.push({ pointer, row: value });
        return;
      }
      for (const [k, v] of Object.entries(value)) walk(v, pointer ? `${pointer}.${k}` : k);
    }
  };
  walk(json, "");
  return out;
}

const nameOf = (row) => [row.name, row.reaction, row.actionName].find((n) => typeof n === "string" && n);

/** One message per stale row, per rotted allowlist entry (it matches now) and per vanished allowlist entry. */
export function checkRows({ file, rows, byName, all, legacy = [] }) {
  const mine = legacy.filter((l) => l.file === file);
  const legacyHashes = new Set(mine.map((l) => l.hash));
  const problems = [];
  for (const { pointer, row } of rows) {
    const hash = row.descriptionHash;
    if (legacyHashes.has(hash)) continue;
    const name = nameOf(row);
    const ok = name ? byName.get(name)?.has(hash) : all.has(hash);
    if (ok) continue;
    problems.push(
      `${file} ${pointer} (key ${row.key ?? "-"}, name ${name ?? "(none)"}): descriptionHash ${hash} matches no ${name ? "pf2e item of that name" : "pf2e item"}. ` +
        `pf2e changed or renamed that item: re-read its current text, re-review the row against it (the completeness rule), update descriptionHash and the reviewer note; ` +
        `or, for a deliberate older-text pin, add it to KNOWN_LEGACY_PINS with its reason.`,
    );
  }
  for (const l of mine) {
    if (!rows.some(({ row }) => row.descriptionHash === l.hash)) problems.push(`${file}: KNOWN_LEGACY_PINS entry ${l.hash} no longer exists in the file: remove it from KNOWN_LEGACY_PINS.`);
    else if (all.has(l.hash)) problems.push(`${file}: KNOWN_LEGACY_PINS entry ${l.hash} now matches a real pf2e item: remove it from KNOWN_LEGACY_PINS (and re-check the row).`);
  }
  return problems;
}
