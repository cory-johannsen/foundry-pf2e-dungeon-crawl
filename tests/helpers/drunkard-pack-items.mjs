// #2834: the real Drunkard's Drunken Rage item, read from the pinned pf2e 8.7.2 pack (not a slice fixture), so the pinned
// hash is checked against the real text. Needs the data checkout (tools/lib/pf2e-data-dir.mjs).
import { readFileSync, existsSync } from 'node:fs';
import { vi } from 'vitest';
import { checkPf2eDataDir, requirePf2eDataDir } from '../../tools/lib/pf2e-data-dir.mjs';
import { descriptionHash } from '../../scripts/npc-prose-table.mjs';

export const PACK_DATA = checkPf2eDataDir();
export const packsMissing = !PACK_DATA.ok || !existsSync(PACK_DATA.packsDir ?? '');
export const DRUNKARD_FILE = 'pathfinder-npc-core/downtrodden/drunkard.json';
export const DRUNKARD_HASH = '0d98c7b5323cc0';
export const NAME = 'Drunken Rage';

/** The real Drunken Rage of the Drunkard (a clone, shaped as an actor item with a stable id). */
export function realDrunkardRage(id = 'dr1') {
  const { packsDir } = requirePf2eDataDir();
  const actor = JSON.parse(readFileSync(`${packsDir}/${DRUNKARD_FILE}`, 'utf8'));
  const item = actor.items.find((i) => i.name === NAME);
  if (!item) throw new Error(`the Drunkard has no ${NAME}`);
  const clone = structuredClone(item);
  return { ...clone, id, slug: null, uuid: `Actor.npc.Item.${id}`, update: vi.fn(), toMessage: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}
export const hashOfItem = (item) => descriptionHash(item.system.description.value);
