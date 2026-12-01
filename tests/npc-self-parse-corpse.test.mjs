// tests/npc-self-parse-corpse.test.mjs
import { describe, it, expect } from 'vitest';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';

const item = (html, system = {}) => ({
  type: 'action', name: 'Test', system: { actionType: { value: 'action' }, actions: { value: 1 }, traits: { value: ['manipulate'] }, description: { value: html }, ...system },
});
const REQ = (who = 'ghoul', tail = '.') => `<p><strong>Requirements</strong> The ${who} is adjacent to the corpse of a creature that died within the last hour${tail}</p><hr />`;
const ONCE_HEAL = '<p>It can regain Hit Points from any given corpse only once.</p>';

describe('selfHeal with a dynamic, level-scaled formula (#982)', () => {
  it("extracts Consume Flesh's real glossary formula despite nested parentheses", () => {
    const parsed = parseSelfAbility(
      item(`${REQ()}<p><strong>Effect</strong> The ghoul devours a chunk of the corpse and regains @Damage[(1+(max(0,floor(@actor.level/2))))d6[healing]] Hit Points plus 1d6 for every 2 levels it has.</p>\n${ONCE_HEAL}`),
    );
    expect(parsed.family).toBe('selfHeal');
    expect(parsed.params.formula).toBe('(1+(max(0,floor(@actor.level/2))))d6');
  });

  it('keeps flat formulas unchanged and rejects a malformed dynamic one', () => {
    const heal = (formula) => parseSelfAbility(item(`<p><strong>Effect</strong> The wisp regains @Damage[${formula}[healing]] Hit Points.</p>`, { frequency: { max: 1, per: 'day', value: 1 } }))?.params.formula ?? null;
    expect(heal('2d8+10')).toBe('2d8+10');
    expect(heal('(2d6+3)')).toBe('2d6+3');
    expect(heal('20')).toBe('20');
    expect(heal('(1+(max(0,floor(@actor.level/2)))d6')).toBeNull();
    expect(heal('1d6+@actor.hp')).toBeNull();
  });
});

describe('corpse abilities (#982)', () => {
  it('recognizes Consume Flesh (flat 1d6): corpseNear requirement, selfHeal, once per corpse', () => {
    const parsed = parseSelfAbility(item(`${REQ()}<p><strong>Effect</strong> The ghoul devours a chunk of the corpse and regains @Damage[1d6[healing]] Hit Points.</p>\n${ONCE_HEAL}`));
    expect(parsed).toMatchObject({
      family: 'selfHeal',
      requirements: [{ type: 'corpseNear', adjacent: true, maxAgeSeconds: 3600 }],
      corpse: { maxAgeSeconds: 3600, oncePerCorpse: true },
      params: { formula: '1d6' },
    });
  });

  it('recognizes Feed as a linked-effect self-buff with a corpse requirement (no new family)', () => {
    const parsed = parseSelfAbility(
      item(
        `${REQ('ghonhatine', '')}<p><strong>Effect</strong> The ghonhatine devours a chunk of the corpse. For 1 minute, the ghonhatine gains fast healing 5 and a +2 status bonus to damage rolls. It can gain these benefits from any given corpse only once.</p>\n<p>@UUID[Compendium.pf2e.bestiary-effects.Item.wPW6kVscJgBLPVKZ]{Effect: Ghonhatine Feed}</p>`,
      ),
    );
    expect(parsed).toMatchObject({
      family: 'linkedEffectSelf',
      requirements: [{ type: 'corpseNear', adjacent: true, maxAgeSeconds: 3600 }],
      corpse: { oncePerCorpse: true },
      params: { effectUuid: 'Compendium.pf2e.bestiary-effects.Item.wPW6kVscJgBLPVKZ' },
    });
  });

  it('without the rider the ability is repeatable per eater', () => {
    const parsed = parseSelfAbility(item(`${REQ()}<p><strong>Effect</strong> The ghoul devours a chunk of the corpse and regains @Damage[1d6[healing]] Hit Points.</p>`));
    expect(parsed.corpse.oncePerCorpse).toBe(false);
  });

  it('is null for variants the closed grammar does not model', () => {
    const effect = '<p><strong>Effect</strong> The ghoul devours a chunk of the corpse and regains @Damage[1d6[healing]] Hit Points.</p>';
    const cases = [
      // Collect Brain: multi-step, Interact-gated, no requirement block (#1062).
      '<p>The jah-tohl extracts the brain of a creature within its reach that has been dead for no more than 1 minute. It can then use an Interact action to secure the brain and heal @Damage[20[healing]] Hit Points.</p>',
      // an extra requirement alternative
      `<p><strong>Requirements</strong> The ghoul is adjacent to the corpse of a creature that died within the last hour, or is carrying a specially prepared lump of decaying flesh.</p><hr />${effect}`,
      // a qualified corpse
      `<p><strong>Requirements</strong> The ghoul is adjacent to the corpse of a Small or larger creature that died within the last minute.</p><hr />${effect}`,
      // a trailing sentence nothing models
      `${REQ()}${effect.replace('</p>', ' It then Strides toward its next meal.</p>')}`,
      // the corpse words without the requirement block
      effect,
    ];
    for (const html of cases) expect(parseSelfAbility(item(html))).toBeNull();
  });

  it('parses the time unit from the requirement', () => {
    const html = `<p><strong>Requirements</strong> The ghoul is adjacent to the corpse of a creature that died within the last minute</p><hr /><p><strong>Effect</strong> The ghoul regains @Damage[1d6[healing]] Hit Points.</p>`;
    expect(parseSelfAbility(item(html)).corpse.maxAgeSeconds).toBe(60);
  });
});
