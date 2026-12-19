/**
 * #2458: the real collaborators for `exit-stage.mjs` (EXIT_STAGE_CORE) and the destination planner Exit Stage uses. Kept out of
 * `dungeon-combat.mjs` (#2388): that file only imports `EXIT_STAGE_CORE` and `executeExitStage`.
 */
import { footprint } from "./placement.mjs";
import { tokenCell, sceneBounds, cellOccupied, sceneWallBlockedEdges, positionAt, whisperGmContent } from "./combat-primitives.mjs";
import { combatantOpponents, chebyshevSquares, forbiddenCellChecker } from "./combat-leaves.mjs";
import { otherCombatantFootprints, walkLeapMove } from "./combat-leaves-3.mjs";
import { hasLineOfSight as sightLineClear } from "./pathfinding.mjs";
import { readRecord, markActorMaskBroken } from "./change-characters.mjs";

/**
 * The empty square within `rangeSquares` (Chebyshev) of `combatant` that is farthest from the nearest enemy, or null. The checks are
 * `planNpcTeleport`'s (in bounds, unoccupied, not forbidden, a clear line from where it stands); candidates sort by the nearest-enemy
 * distance descending, then the shorter jump, then the straighter jump, then `gy`, `gx`, so the choice is deterministic.
 */
export function planFarthestTeleport(combat, combatant, rangeSquares) {
  if (!combatant?.token || !(rangeSquares > 0)) return null;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const me = combatant.token;
  const moverFootprint = footprint(me, gridSize);
  const start = tokenCell(me, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  const occupants = otherCombatantFootprints(combat, combatant, gridSize);
  const isForbidden = forbiddenCellChecker(combat, me);
  const foes = combatantOpponents(combat, combatant).filter((o) => o.token && !o.isDefeated);
  const candidates = [];
  for (let dx = -rangeSquares; dx <= rangeSquares; dx += 1) {
    for (let dy = -rangeSquares; dy <= rangeSquares; dy += 1) {
      if (dx === 0 && dy === 0) continue;
      const cell = { gx: start.gx + dx, gy: start.gy + dy };
      if (bounds && (cell.gx < bounds.gx0 || cell.gy < bounds.gy0 || cell.gx + moverFootprint.gw - 1 > bounds.gx1 || cell.gy + moverFootprint.gh - 1 > bounds.gy1)) continue;
      if (cellOccupied(cell, occupants, moverFootprint)) continue;
      if (isForbidden?.(cell, moverFootprint)) continue;
      const at = positionAt(cell, me, gridSize);
      const nearest = foes.length ? Math.min(...foes.map((o) => chebyshevSquares(at, o.token, gridSize))) : 0;
      candidates.push({ cell, key: [-nearest, Math.max(Math.abs(dx), Math.abs(dy)), dx * dx + dy * dy, cell.gy, cell.gx] });
    }
  }
  candidates.sort((a, b) => {
    for (let i = 0; i < a.key.length; i += 1) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i];
    return 0;
  });
  const walls = sceneWallBlockedEdges(combat);
  for (const { cell } of candidates) if (sightLineClear(start, cell, walls)) return cell;
  return null;
}

const L = (key, data) => game.i18n.format(`PF2EDC.Dungeon.Combat.${key}`, data);
const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);

/** Exit Stage's real collaborators: the farthest-square planner, the scripted `{ teleport: true }` move (walkLeapMove), the #2130 record. */
export const EXIT_STAGE_CORE = Object.freeze({
  planDestination: planFarthestTeleport,
  teleport: (combat, combatant, cell) => walkLeapMove(combat, combatant, { cell }),
  readRecord,
  markMaskBroken: markActorMaskBroken,
  postCard: (html) => ChatMessage.create({ content: html }),
  gmNote: (html) => whisperGmContent(html),
  text: (key, data) => L(`ExitStage.${key}`, { ...data, name: esc(data.name), mask: esc(data.mask ?? "") }),
});
