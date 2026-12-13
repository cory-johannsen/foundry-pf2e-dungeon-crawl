import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1860: the Feint outcome text Scout's Charge's offGuardAgainst follows is
// pinned here against the pf2e pack (the sync override gate pins only the
// feat's own text). A changed Feint text fails this test: re-review the entry.
const data = checkPf2eDataDir();
const FILE = data.missing ? undefined : join(data.packsDir, "actions/skill/feint.json");
const have = existsSync(FILE ?? "");

const plain = (html) =>
  html
    .replace(/@UUID\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/@UUID\[[^\]]*\.Item\.([^\]]*)\]/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe.skipIf(!have)("Feint outcome text (pf2e 8.7.2)", () => {
  it("the pf2e data directory is the expected version", () => {
    requirePf2eDataDir();
  });

  const text = have ? plain(JSON.parse(readFileSync(FILE, "utf8")).system.description.value) : "";
  it.each([
    "is Off-Guard against melee attacks that you attempt against it until the end of your next turn.",
    "The target is off-guard against the next melee attack that you attempt against it before the end of your current turn.",
    "You are off-guard against melee attacks the target attempts against you until the end of your next turn.",
  ])("contains: %s", (sentence) => {
    expect(text).toContain(sentence);
  });
});
