// tests/audit-area-heals.test.mjs
import { describe, it, expect } from 'vitest';
import { auditAreaHeals } from '../tools/audit-area-heals.mjs';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';

// #1057: the pure half of the area-heal audit over fake actors.
const action = (name, html, extra = {}) => ({
  type: 'action', name,
  system: { actionType: { value: 'action' }, actions: { value: 2 }, traits: { value: [] }, frequency: null, selfEffect: null, description: { value: html }, ...extra },
});
const HALO = `<p>The dragon chooses one effect to impose on creatures in their inspiring presence aura.</p>
<p>The dragon can't use Halo Pulse again for [[/gmr 1d4 #Recharge Halo Pulse]]{1d4 rounds}.</p>
<ul><li><strong>Restoration</strong> (healing, vitality) Each creature recovers @Damage[7d8[healing]]{7d8 Hit Points}.</li>
<li><strong>Restriction</strong> Creatures must succeed at a @Check[will|dc:30] save or be slowed.</li></ul>`;
const ALLIES = '<p>The cleric heals each ally within 30 feet for @Damage[2d8[healing]]{2d8 Hit Points}.</p>';
const SINGLE = '<p>The priest touches a creature and it regains @Damage[2d8[healing]]{2d8 Hit Points}.</p>';
const NONE = '<p>The ogre roars.</p>';

describe('auditAreaHeals', () => {
  const actors = [
    { name: 'Zeta', items: [action('Mend All', ALLIES)] },
    { name: 'Alpha', items: [action('Halo Pulse', HALO), action('Roar', NONE), action('Touch', SINGLE)] },
  ];

  it('lists area-marked healing abilities only, sorted by creature then ability', () => {
    const rows = auditAreaHeals(actors, { parse: parseSelfAbility });
    expect(rows.map((r) => `${r.creature}: ${r.ability}`)).toEqual(['Alpha: Halo Pulse', 'Zeta: Mend All']);
  });

  it('classifies a parsed area pulse and flags its dropped effect', () => {
    const [halo] = auditAreaHeals(actors, { parse: parseSelfAbility });
    expect(halo).toMatchObject({ parsed: 'areaHeal', reason: 'restriction-unmodeled' });
  });

  it('gives an each-ally heal the recipients-allies-only reason', () => {
    const rows = auditAreaHeals(actors, { parse: parseSelfAbility });
    expect(rows[1]).toMatchObject({ creature: 'Zeta', parsed: null, reason: 'recipients-allies-only' });
  });

  it('marks other unparsed area healing as unrecognized-text and is deterministic', () => {
    const odd = [{ name: 'Odd', items: [action('Glow', '<p>Creatures in the aura regain @Damage[1d6[healing]] HP.</p>')] }];
    expect(auditAreaHeals(odd, { parse: parseSelfAbility })[0]).toMatchObject({ parsed: null, reason: 'unrecognized-text' });
    expect(auditAreaHeals([...actors].reverse(), { parse: parseSelfAbility })).toEqual(auditAreaHeals(actors, { parse: parseSelfAbility }));
  });

  it('a regressed parser classifies everything as null', () => {
    expect(auditAreaHeals(actors, { parse: () => null }).every((r) => r.parsed === null)).toBe(true);
  });
});
