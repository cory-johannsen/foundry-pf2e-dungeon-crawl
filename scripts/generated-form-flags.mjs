/**
 * #2181: a generated Barghest or Greater Barghest gets its goblinoid Change Shape form (the actor flag changeShapeGoblinoid
 * the reviewed assumeForm row reads) set once, at random, so the form is offered in an unprepped dungeon.
 *
 * The pack text (pf2e 8.7.2 pathfinder-bestiary, Change Shape): "takes on the shape of a goblinoid (a goblin, hobgoblin, or
 * bugbear) or a wolf ... Each individual barghest has only one goblinoid form and one wolf form." It gives no rule for choosing
 * the goblinoid, so the equal-weight pick is a module call (owner approved 2026-12-26). The Monster Core barghest (humanoid and
 * dog forms, other text) does not match the reviewed row and is untouched.
 *
 * Called once per placed roster from spawnEncounterTokens (encounter-generator.mjs), beside #2012's pairGuardians. A creature
 * qualifies when its Change Shape item matches the reviewed row by name AND description hash (matchProseEntry), never by name.
 * The flag is written on the token's own actor (the synthetic actor of an unlinked token, which is what the form offer reads).
 * Set once: any flag value already present (the GM's, or an earlier spawn's) is left alone.
 *
 * No generator seeded stream reaches placement (the encounter seed is freshSeed(), and a dungeon's seed is not forwarded), so
 * the pick is a pure hash of the encounter id and the creature's name plus its ordinal among the same-named placed rows (token
 * ids are random at creation and are not used). It draws from no random source and so cannot shift any other seeded output.
 * Imports nothing from dungeon-combat.mjs (#2388). Never throws; one creature's failure never stops the next.
 */
import { loadProseAbilityTable, matchProseEntry } from "./npc-prose-table.mjs";
import { seedFromString } from "./prng.mjs";
import { whisperGmContent } from "./combat-primitives.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "changeShapeGoblinoid";
const GOBLINOIDS = Object.freeze(["goblin", "hobgoblin", "bugbear"]);
const warn = (what, err) => console.warn(`${MODULE_ID} | #2181: ${what}:`, err?.message ?? err);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** A goblinoid for `key` under `seed`: equal weight, pure, deterministic. */
export function pickGoblinoid(seed, key) {
  return GOBLINOIDS[seedFromString(`${seed ?? ""}|${key ?? ""}`) % GOBLINOIDS.length];
}

const tokenOn = (scene, id) => {
  const tokens = scene?.tokens;
  if (!tokens || id == null) return null;
  if (typeof tokens.get === "function") return tokens.get(id) ?? null;
  return Array.from(tokens?.contents ?? tokens).find((t) => t?.id === id) ?? null;
};

/** Whether the actor carries a Change Shape item matching a reviewed row that reads the goblinoid flag. */
function hasGoblinoidChangeShape(actor, table) {
  return Array.from(actor?.items ?? []).some((item) => {
    const { entry } = matchProseEntry(table, item);
    return !!entry?.steps?.some((s) => s?.op === "assumeForm" && s.forms?.some((f) => f?.when?.flag === FLAG));
  });
}

/**
 * Sets the goblinoid flag on each qualifying barghest among `placed` (the `{ name, actorId, tokenId }` rows of one placement).
 * `deps` (tests and the call-through): `seed`, `table`, `post(html)`. Returns `{ set: [{ actorId, value }], notes }`.
 */
export async function setGeneratedFormFlags(scene, placed, deps = {}) {
  const result = { set: [], notes: [] };
  try {
    if (!scene || !Array.isArray(placed) || !placed.length) return result;
    const table = deps.table ?? (await loadProseAbilityTable());
    if (!Array.isArray(table) || !table.length) return result;
    const post = deps.post ?? whisperGmContent;
    const ordinals = new Map();
    for (const row of placed) {
      try {
        const name = String(row?.name ?? "");
        const ordinal = ordinals.get(name) ?? 0;
        ordinals.set(name, ordinal + 1);
        const actor = tokenOn(scene, row?.tokenId)?.actor;
        if (!actor || !hasGoblinoidChangeShape(actor, table)) continue;
        if (actor.getFlag?.(MODULE_ID, FLAG)) continue; // the GM's, or an earlier spawn's: set once
        const value = pickGoblinoid(deps.seed, `${name}#${ordinal}`);
        await actor.setFlag(MODULE_ID, FLAG, value);
        const note = `${actor.name ?? name}'s goblinoid form is ${value}.`;
        result.set.push({ actorId: row.actorId, value });
        result.notes.push(note);
        try {
          await post(`<p>${esc(note)}</p>`);
        } catch (err) {
          warn("posting the form line failed", err);
        }
      } catch (err) {
        warn(`setting the form flag for ${row?.name} failed`, err);
      }
    }
  } catch (err) {
    warn("setting form flags failed", err);
  }
  return result;
}
