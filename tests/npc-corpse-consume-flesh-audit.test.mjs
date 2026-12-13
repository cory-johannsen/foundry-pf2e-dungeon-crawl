import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";

// #2028: a real-population audit. Every Consume Flesh item in the pf2e 8.7.2 NPC packs is either recognized as a corpse ability or listed here with
// its reason; every item with the once-per-corpse sentence (and a Requirements block) is recognized with oncePerCorpse true. A future wording that
// drifts fails here instead of silently dropping the rider. Skips with a message when no pf2e data directory exists (CI fetches the tag).
const LEFT_OUT = {
  "Ghoul Stalker (BB)": "no Requirements block",
  "Averill Quint (1-2)": "raw fish, no corpse",
  "Averill Quint (3-4)": "raw fish, no corpse",
  "Averill Quint (5-6)": "raw fish, no corpse",
  "Averill Quint (7-8)": "raw fish, no corpse",
  Augrael: "requirement names an undead creature that was destroyed, not a creature that died",
  "Canker Cultist": "requirement adds a carried lump of flesh and the effect has two heal amounts",
  "Zeal-damned Ghoul": "requirement is an evil or chaotic creature",
  Yurgak: "the effect also grants memories and a skill bonus",
  Skaveling: "the heal is level-scaled through an @actor formula",
  "Ghast Cultist": "the effect adds a second source of flesh (a bowl of maggots)",
  Kanker: "the effect adds a second source of flesh (a trough of gore)",
};
const check = checkPf2eDataDir();
const plain = (h) => String(h ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

function* npcDocs(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) yield* npcDocs(p);
    else if (f.endsWith(".json")) {
      try {
        const j = JSON.parse(readFileSync(p, "utf8"));
        if (j.type === "npc") yield j;
      } catch { /* not a document */ }
    }
  }
}

describe.skipIf(check.missing)("Consume Flesh in the real pf2e data (#2028)", () => {
  it("uses the expected pf2e version", () => {
    expect(check.ok, check.reason).toBe(true);
  });
  const found = [];
  if (check.ok) for (const doc of npcDocs(check.packsDir)) for (const item of doc.items ?? []) if (item.name === "Consume Flesh") found.push({ actor: doc.name, item });

  it("every item is recognized or listed with a reason, and no reason is stale", () => {
    expect(found.length).toBeGreaterThanOrEqual(60);
    const unrecognized = found.filter((f) => !parseSelfAbility(f.item)?.corpse).map((f) => f.actor);
    const unexplained = unrecognized.filter((a) => !(a in LEFT_OUT));
    expect(unexplained, `Consume Flesh items not recognized and not listed: ${unexplained.join(", ")}`).toEqual([]);
    const stale = Object.keys(LEFT_OUT).filter((a) => found.some((f) => f.actor === a) && parseSelfAbility(found.find((f) => f.actor === a).item)?.corpse);
    expect(stale, `listed but now recognized: ${stale.join(", ")}`).toEqual([]);
  });

  it("every item with the once-per-corpse sentence and a Requirements block is recognized with oncePerCorpse true, except the listed ones", () => {
    const once = found.filter((f) => /from (?:any given corpse|a given body) only once/i.test(plain(f.item.system?.description?.value)) && /Requirements/.test(f.item.system?.description?.value ?? ""));
    expect(once.length).toBeGreaterThanOrEqual(46);
    const missed = once.filter((f) => !(f.actor in LEFT_OUT) && parseSelfAbility(f.item)?.corpse?.oncePerCorpse !== true).map((f) => f.actor);
    expect(missed, `once-per-corpse items not recognized: ${missed.join(", ")}`).toEqual([]);
  });
});
