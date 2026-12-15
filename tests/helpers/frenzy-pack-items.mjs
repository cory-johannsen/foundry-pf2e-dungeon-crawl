// #2833: the real Fanatical Frenzy and Bully's Rage items, read from the pinned pf2e 8.7.2 packs (not a slice fixture),
// so the pinned hashes are checked against the real text. Needs the data checkout (tools/lib/pf2e-data-dir.mjs).
import { readFileSync, existsSync } from 'node:fs';
import { vi } from 'vitest';
import { checkPf2eDataDir, requirePf2eDataDir } from '../../tools/lib/pf2e-data-dir.mjs';
import { descriptionHash } from '../../scripts/npc-prose-table.mjs';

export const PACK_DATA = checkPf2eDataDir();
export const packsMissing = !PACK_DATA.ok || !existsSync(PACK_DATA.packsDir ?? '');

/** creature -> pack file (relative to packs/pf2e), as found by scanning the pinned packs for each ability name. */
export const SOURCES = {
  Cultist: 'pathfinder-npc-core/mystic/cultist.json',
  'Screaming Grub Cultist': 'pfs-season-6-bestiary/6-16/screaming-grub-cultist.json',
  'Screaming Grub Priest': 'pfs-season-6-bestiary/6-16/screaming-grub-priest.json',
  'Vaggas the Fanatic': 'pfs-season-3-bestiary/3-08/vaggas-the-fanatic.json',
  "Groetus's Chosen (1-2)": 'pfs-season-1-bestiary/1-22/groetuss-chosen-1-2.json',
  "Groetus's Chosen (3-4)": 'pfs-season-1-bestiary/1-22/groetuss-chosen-3-4.json',
  'Deskari Cultist': 'pfs-season-5-bestiary/5-19/deskari-cultist.json',
  'Div Worshipper': 'pfs-season-5-bestiary/quests/div-worshipper.json',
  'Weak Div Worshipper': 'pfs-season-5-bestiary/quests/weak-div-worshipper.json',
  '"Enlightened" Div Worshipper': 'pfs-season-5-bestiary/quests/enlightened-div-worshipper.json',
  'Weak "Enlightened" Div Worshipper': 'pfs-season-5-bestiary/quests/weak-enlightened-div-worshipper.json',
  'Bugbear Bully': 'pfs-season-4-bestiary/4-08/bugbear-bully.json',
};
export const HASHES = {
  vaggas: '0a61c0a830ff7b', cultist: '1c7ae9be4f4e7a', groetus: '1e296f6319823b', bully: '1790808f5d76ae',
};
export const BULLYS_RAGE_EFFECT_ID = 'a0nJK2mKHwWYzpdG';

/** The real ability item of `creature` (a clone, shaped as an actor item with a stable id). */
export function realPackItem(creature, abilityName, id = 'fz1') {
  const { packsDir } = requirePf2eDataDir();
  const file = SOURCES[creature];
  if (!file) throw new Error(`no source recorded for ${creature}`);
  const actor = JSON.parse(readFileSync(`${packsDir}/${file}`, 'utf8'));
  const item = actor.items.find((i) => i.name === abilityName);
  if (!item) throw new Error(`${creature} has no ${abilityName}`);
  const clone = structuredClone(item);
  return { ...clone, id, slug: null, uuid: `Actor.npc.Item.${id}`, update: vi.fn(), toMessage: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}
export const hashOfItem = (item) => descriptionHash(item.system.description.value);

/** The real Effect: Bully's Rage pack item. */
export function realBullysRageEffect() {
  const { packsDir } = requirePf2eDataDir();
  return JSON.parse(readFileSync(`${packsDir}/bestiary-effects/effect-bullys-rage.json`, 'utf8'));
}
