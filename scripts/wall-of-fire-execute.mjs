/**
 * #1991: the Foundry half of the AI's Wall of Fire (pure half and the rules text: wall-of-fire.mjs).
 *
 * `wallOfFireEntries`: the feat-vocabulary entries (kind `wallOfFire`): one best placement per Wall of Fire spell the caster can cast now
 * (the reviewed row matches it, actions, uses and slot left, an acceptable wall exists), carrying the start square, the direction and a
 * `castKey`. `executeWallOfFire`: re-derives the placement from the live scene (a stale one is refused), casts through the combat core,
 * and creates one polygon Region from the spell's own placement (`spellRegionShape` knows only a burst, cylinder and emanation, and
 * `placeSpellRegion` needs `system.area`, which Wall of Fire lacks; this follows the Tor Linnorm smoke, smoke-cone-execute.mjs). The Region
 * carries pf2e's `flags.pf2e.origin` (so #1594's fire-source reader and Drench see it) and the module's `spellRegion` flag (so the
 * existing sweep and combat-end removal in spell-region.mjs delete it: no second cleanup), plus the `wallOfFire` record.
 *
 * #2388: this file never imports the combat core. `core` (dungeon-combat.mjs WALL_OF_FIRE_CORE): castSpellEntry(combatant, entry, spell,
 * opts), isActiveGm(), isModuleCombat(combat), hasLineOfSight(combat, a, b), gmCard(html), worldTime(), opponentsOf(combat, combatant),
 * alliesOf(combat, combatant), and for the damage half rollDamage(formula), applyBasicSaveDamage(roll, outcome, target, attacker).
 */
import { tokenCenter, sceneBounds } from "./combat-primitives.mjs";
import { MODULE_ID, SPELL_REGION_FLAG, SPELL_REGION_ENDS_WITH_COMBAT_MAX_SECONDS, castKeyOf, listOf, moduleFlagOf } from "./spell-region.mjs";
import { hasSpellUsesRemaining, hasSpellSlotRemaining } from "./agent-candidates.mjs";
import { bestWallLine, wallEntryFor, wallDamageFormula } from "./wall-of-fire.mjs";

export const WALL_FLAG = "wallOfFire";
const DIRECTION_NAMES = ["east", "south-east", "south", "south-west", "west", "north-west", "north", "north-east"];
export const CONCEALED_NOTE = "Everything on each side of the wall is Concealed from creatures on the opposite side: adjudicate by hand.";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
const finite = (n) => typeof n === "number" && Number.isFinite(n);
const elevationOf = (token) => (finite(Number(token?.elevation)) ? Number(token.elevation) : 0);
/** The rank the spell is cast at: a heightened spell's `rank` (live), else its heightened level, else its own level. */
const rankOf = (spell) => [spell?.rank, spell?.system?.location?.heightenedLevel, spell?.system?.level?.value].find((r) => finite(Number(r)) && Number(r) > 0) ?? 4;
const cellOf = (token, gridSize) => {
  const c = tokenCenter(token, gridSize);
  return { gx: Math.floor(c.x / gridSize), gy: Math.floor(c.y / gridSize) };
};

/** Casts still being placed right now: two calls racing for one cast must not both cast and place. */
const inFlight = new Set();

/** The candidate start squares: those within 2 squares of any enemy and those adjacent to the caster, kept on the scene. */
function startSquaresFor(combat, caster, enemies, gridSize) {
  const bounds = sceneBounds(combat, gridSize);
  const on = (sq) => !bounds || (sq.gx >= bounds.gx0 && sq.gx <= bounds.gx1 && sq.gy >= bounds.gy0 && sq.gy <= bounds.gy1);
  const squares = new Map();
  const add = (gx, gy) => { if (on({ gx, gy })) squares.set(`${gx},${gy}`, { gx, gy }); };
  for (const e of enemies) {
    if (!e?.token) continue;
    const c = cellOf(e.token, gridSize);
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) add(c.gx + dx, c.gy + dy);
  }
  const me = cellOf(caster.token, gridSize);
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (dx || dy) add(me.gx + dx, me.gy + dy);
  return [...squares.values()].sort((a, b) => a.gy - b.gy || a.gx - b.gx);
}

function placementFor(combat, combatant, row, enemies, allies, core) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistance = combat.scene?.grid?.distance ?? 5;
  const seeing = (sq) => core.hasLineOfSight(combat, combatant.token, { x: sq.gx * gridSize, y: sq.gy * gridSize, width: 1, height: 1 });
  return bestWallLine({ caster: combatant, enemies, allies, startSquares: startSquaresFor(combat, combatant, enemies, gridSize), entry: row, gridSize, gridDistance, hasLineOfSight: seeing });
}

const castKeyFor = (combat, combatant, spell, placement) =>
  castKeyOf({ sceneId: combat.scene?.id, combatantId: combatant.id, spellId: spell.id, round: combat.round, turn: combat.turn, centerType: "wall", centerId: `${placement.dir}:${placement.start.gx}:${placement.start.gy}` });

/**
 * The feat-vocabulary entries for Wall of Fire (see the file comment): `{ itemId, entryId, spellId, slug, name, cost, targetId: null,
 * traits, start, dir, castKey, effectSummary, enemiesSeparated, enemiesInWall, alliesInWall }`. `opponents` and `allies` are combatant-like.
 * Never throws: a failure is logged and nothing is offered.
 */
export function wallOfFireEntries(combat, combatant, opponents, allies, turnState, core) {
  try {
    if (!combat || !combatant?.token || !combatant.actor || !core?.isModuleCombat?.(combat)) return [];
    const out = [];
    for (const sc of listOf(combatant.actor.spellcasting)) {
      for (const spell of listOf(sc?.spells)) {
        const row = wallEntryFor(spell);
        if (!row || (turnState?.actionsRemaining ?? 0) < row.cost) continue;
        if (!hasSpellUsesRemaining(spell) || !hasSpellSlotRemaining(spell, sc)) continue;
        const placement = placementFor(combat, combatant, row, listOf(opponents), listOf(allies), core);
        if (!placement) continue;
        out.push({
          itemId: spell.id, entryId: sc.id, spellId: spell.id, slug: row.slug, name: spell.name ?? row.name, cost: row.cost, targetId: null,
          traits: Array.from(spell.system?.traits?.value ?? []), start: placement.start, dir: placement.dir, castKey: castKeyFor(combat, combatant, spell, placement),
          effectSummary: `${row.lineFeet}-foot wall of fire to the ${DIRECTION_NAMES[placement.dir]}: ${placement.enemiesSeparated} foe(s) on the far side, ${placement.enemiesInWall} in it; ${row.damage.formula} fire to a creature that crosses or starts in it, no save`,
          enemiesSeparated: placement.enemiesSeparated, enemiesInWall: placement.enemiesInWall, alliesInWall: placement.alliesInWall,
        });
      }
    }
    return out;
  } catch (err) {
    console.error(`${MODULE_ID} | #1991: the Wall of Fire entries failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * The Region creation data for one wall, or null when the spell has no readable origin data. `wall` is `{ a, b, polygon }` (pixels); `entry`
 * the reviewed row; `casterId` the casting combatant's id; the flags are `placeRegionFromItem`'s plus the module's own (see the file comment).
 */
export function buildWallRegionData({ spell, wall, entry, rank, castKey, worldTime, casterToken, casterId, itemId } = {}) {
  if (!spell || !wall?.polygon || !entry || typeof spell.getOriginData !== "function") return null;
  let originData;
  try {
    originData = spell.getOriginData();
  } catch {
    return null;
  }
  if (!originData || typeof originData !== "object") return null;
  const slug = typeof spell.slug === "string" && spell.slug ? spell.slug : entry.slug;
  return {
    name: spell.name ?? entry.name,
    shapes: [{ type: "polygon", points: wall.polygon.flatMap((p) => [p.x, p.y]), hole: false }],
    visibility: globalThis.CONST?.REGION_VISIBILITY?.ALWAYS ?? 2,
    highlightMode: "coverage",
    displayMeasurements: true,
    flags: {
      pf2e: { origin: { name: spell.name ?? entry.name, slug, traits: Array.from(spell.system?.traits?.value ?? []), ...originData }, areaShape: "line" },
      [MODULE_ID]: {
        [SPELL_REGION_FLAG]: { castKey, expiresAtWorldTime: (Number(worldTime) || 0) + entry.durationSeconds, endsWithCombat: entry.durationSeconds <= SPELL_REGION_ENDS_WITH_COMBAT_MAX_SECONDS },
        [WALL_FLAG]: {
          casterId: casterId ?? null, casterTokenId: casterToken?.id ?? null, itemId: itemId ?? spell.id ?? null, rank, damage: wallDamageFormula(entry, rank),
          a: { x: wall.a.x, y: wall.a.y }, b: { x: wall.b.x, y: wall.b.y }, thicknessFeet: entry.thicknessFeet, heightFeet: entry.heightFeet, baseElevation: elevationOf(casterToken), hits: {},
        },
      },
    },
  };
}

/**
 * Casts the wall and places its Region. Returns `{ performed, attacks: 0, text, tone }`; `performed: false` spends no action. A stale
 * placement, a non-GM client, a missing spell, a repeated castKey and a failed cast cast nothing and place nothing; a failed Region creation
 * leaves the cast standing and tells the GM. Never throws.
 */
export async function executeWallOfFire(combat, combatant, candidate, core) {
  let castKey = null;
  try {
    if (!combat || !combatant?.token || !core.isActiveGm() || !core.isModuleCombat(combat)) return { performed: false, attacks: 0 };
    const sc = listOf(combatant.actor?.spellcasting).find((e) => e.id === candidate.entryId);
    const spell = listOf(sc?.spells).find((s) => s.id === candidate.spellId);
    const row = spell ? wallEntryFor(spell) : null;
    if (!row) return { performed: false, attacks: 0, text: "Wall of Fire: the spell is no longer available.", tone: "neutral" };
    const placement = placementFor(combat, combatant, row, listOf(core.opponentsOf(combat, combatant)), listOf(core.alliesOf(combat, combatant)), core);
    if (!placement || placement.dir !== candidate.dir || placement.start.gx !== candidate.start?.gx || placement.start.gy !== candidate.start?.gy) {
      return { performed: false, attacks: 0, text: "Wall of Fire: the placement is stale; nothing was cast.", tone: "neutral" };
    }
    const scene = combat.scene;
    castKey = castKeyFor(combat, combatant, spell, placement);
    if (inFlight.has(castKey) || listOf(scene?.regions).some((r) => moduleFlagOf(r)?.castKey === castKey)) return { performed: false, attacks: 0, text: "Wall of Fire: already placed for this cast.", tone: "neutral" };
    inFlight.add(castKey);
    try {
      await core.castSpellEntry(combatant, sc, spell, { createMessage: true });
    } catch (err) {
      console.error(`${MODULE_ID} | #1991: casting Wall of Fire failed:`, err?.message ?? err);
      return { performed: false, attacks: 0, text: "Wall of Fire: the cast failed.", tone: "neutral" };
    }
    const rank = rankOf(spell);
    const data = buildWallRegionData({ spell, wall: placement, entry: row, rank, castKey, worldTime: core.worldTime(), casterToken: combatant.token, casterId: combatant.id, itemId: spell.id });
    let placed = false;
    try {
      if (data) {
        await scene.createEmbeddedDocuments("Region", [data]);
        placed = true;
      }
    } catch (err) {
      console.warn(`${MODULE_ID} | #1991: placing the Wall of Fire Region failed:`, err?.message ?? err);
    }
    const dir = DIRECTION_NAMES[placement.dir];
    const damage = wallDamageFormula(row, rank);
    await core.gmCard(
      `<p><strong>${esc(spell.name)}</strong> (${esc(combatant.name ?? combatant.actor?.name)}): a ${row.lineFeet}-foot wall of flame runs ${dir} from square ${placement.start.gx}, ${placement.start.gy}. ` +
        `A creature that crosses it or starts its turn in it takes ${esc(damage)} fire damage, no save.</p><p><em>GM: ${CONCEALED_NOTE}</em></p>` +
        (placed ? "" : `<p>The Region could not be placed: draw the wall by hand.</p>`),
    ).catch?.(() => {});
    return { performed: true, attacks: 0, text: `${spell.name}: a wall of flame to the ${dir} (${placement.enemiesSeparated} foe(s) split off).`, tone: "success" };
  } catch (err) {
    console.error(`${MODULE_ID} | #1991: Wall of Fire failed:`, err?.message ?? err);
    return { performed: false, attacks: 0 };
  } finally {
    if (castKey) inFlight.delete(castKey);
  }
}
