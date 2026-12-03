import { describe, it, expect, vi, afterEach } from 'vitest';
import { runAgentDecisionLoop, CANDIDATES_TIMEOUT_MS } from '../scripts/dungeon-combat.mjs';

// #479: a failing assertion mid-test must not leak fake timers or a
// setTimeout spy into the next test.
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function installGameStub({ agentServiceUrl = 'https://agent.example', agentServiceApiKey = 'test-key' } = {}) {
  globalThis.game = {
    settings: {
      get: (_moduleId, key) => ({ agentServiceUrl, agentServiceApiKey })[key],
    },
  };
}

describe('runAgentDecisionLoop', () => {
  const combat = { id: 'combat-1' };
  const combatant = { id: 'atk' };

  it('calls fetchDecision then applyDecision with the decided candidateId, looping until the turn ends', async () => {
    installGameStub();
    const pendingTurn = {
      combatId: 'combat-1',
      combatantId: 'atk',
      context: { self: {}, opponents: [], candidates: [], roundNumber: 1 },
      candidates: [],
    };
    const getPending = vi.fn().mockResolvedValue(pendingTurn);
    const fetchDecision = vi.fn().mockResolvedValue({ candidateId: 'endTurn', rationale: 'Nothing worth doing.' });
    const applyDecision = vi.fn().mockResolvedValue(null);

    await runAgentDecisionLoop(combat, combatant, { fetchDecision, getPending, applyDecision, armTimeout: vi.fn() });

    expect(fetchDecision).toHaveBeenCalledWith({
      baseUrl: 'https://agent.example',
      apiKey: 'test-key',
      context: { ...pendingTurn.context, actorProfile: { tier: 'standard' } },
    });
    expect(applyDecision).toHaveBeenCalledWith(combat, 'atk', 'endTurn', 'Nothing worth doing.', {
      source: 'model',
      meta: { clientMs: expect.any(Number) },
    });
  });

  it('loops again when actions remain, stopping once applyDecision returns null', async () => {
    installGameStub();
    const firstPending = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [], roundNumber: 1 }, candidates: [] };
    const secondPending = { ...firstPending, context: { candidates: [], roundNumber: 2 } };
    const getPending = vi.fn().mockResolvedValue(firstPending);
    const fetchDecision = vi
      .fn()
      .mockResolvedValueOnce({ candidateId: 'stride:approach:opp1' })
      .mockResolvedValueOnce({ candidateId: 'endTurn' });
    const applyDecision = vi.fn().mockResolvedValueOnce(secondPending).mockResolvedValueOnce(null);

    await runAgentDecisionLoop(combat, combatant, { fetchDecision, getPending, applyDecision, armTimeout: vi.fn() });

    expect(fetchDecision).toHaveBeenCalledTimes(2);
    expect(applyDecision).toHaveBeenNthCalledWith(2, combat, 'atk', 'endTurn', undefined, expect.objectContaining({ source: 'model' }));
  });

  it('waits ACTION_PACE_DELAY_MS between applying one action and fetching the next, once per action boundary', async () => {
    installGameStub();
    const firstPending = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [], roundNumber: 1 }, candidates: [] };
    const secondPending = { ...firstPending, context: { candidates: [], roundNumber: 2 } };
    const getPending = vi.fn().mockResolvedValue(firstPending);
    const fetchDecision = vi
      .fn()
      .mockResolvedValueOnce({ candidateId: 'stride:approach:opp1' })
      .mockResolvedValueOnce({ candidateId: 'endTurn' });
    const applyDecision = vi.fn().mockResolvedValueOnce(secondPending).mockResolvedValueOnce(null);
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    const loopPromise = runAgentDecisionLoop(combat, combatant, { fetchDecision, getPending, applyDecision, armTimeout: vi.fn() });
    await vi.runAllTimersAsync();
    await loopPromise;

    expect(fetchDecision).toHaveBeenCalledTimes(2);
    const paceDelayCalls = setTimeoutSpy.mock.calls.filter((call) => call[1] === 1200);
    // Two actions -> exactly one gap between them, none after the turn ends.
    expect(paceDelayCalls.length).toBe(1);
    vi.useRealTimers();
  });

  it('does not wait at all when the very first decision already ends the turn', async () => {
    installGameStub();
    const pendingTurn = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [] }, candidates: [] };
    const getPending = vi.fn().mockResolvedValue(pendingTurn);
    const fetchDecision = vi.fn().mockResolvedValue({ candidateId: 'endTurn' });
    const applyDecision = vi.fn().mockResolvedValue(null);
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    await runAgentDecisionLoop(combat, combatant, { fetchDecision, getPending, applyDecision, armTimeout: vi.fn() });

    expect(setTimeoutSpy.mock.calls.filter((call) => call[1] === 1200)).toHaveLength(0);
  });

  it('does nothing (never calls getPending or fetchDecision) when agentServiceUrl is not configured', async () => {
    installGameStub({ agentServiceUrl: '' });
    const getPending = vi.fn();
    const fetchDecision = vi.fn();
    const applyDecision = vi.fn();

    await runAgentDecisionLoop(combat, combatant, { fetchDecision, getPending, applyDecision });

    expect(getPending).not.toHaveBeenCalled();
    expect(fetchDecision).not.toHaveBeenCalled();
  });

  it('stops without throwing when fetchDecision rejects, leaving applyDecision uncalled', async () => {
    installGameStub();
    const pendingTurn = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [] }, candidates: [] };
    const getPending = vi.fn().mockResolvedValue(pendingTurn);
    const fetchDecision = vi.fn().mockRejectedValue(new Error('network error'));
    const applyDecision = vi.fn();

    await expect(
      runAgentDecisionLoop(combat, combatant, { fetchDecision, getPending, applyDecision, armTimeout: vi.fn() }),
    ).resolves.toBeUndefined();
    expect(applyDecision).not.toHaveBeenCalled();
  });

  it('stops without throwing when applyDecision rejects', async () => {
    installGameStub();
    const pendingTurn = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [] }, candidates: [] };
    const getPending = vi.fn().mockResolvedValue(pendingTurn);
    const fetchDecision = vi.fn().mockResolvedValue({ candidateId: 'endTurn' });
    const applyDecision = vi.fn().mockRejectedValue(new Error('boom'));

    await expect(
      runAgentDecisionLoop(combat, combatant, { fetchDecision, getPending, applyDecision, armTimeout: vi.fn() }),
    ).resolves.toBeUndefined();
  });
});

describe('runAgentDecisionLoop maneuver-candidate augmentation', () => {
  const combat = { id: 'combat-1', round: 1, turn: 0 };
  const combatant = { id: 'atk' };

  function combatWithFlagStore(initial = {}) {
    const store = { ...initial };
    return {
      ...combat,
      getFlag: (_m, key) => store[key],
      setFlag: async (_m, key, value) => {
        store[key] = value;
      },
    };
  }

  it('fetches and persists maneuver picks once, then rebuilds pending before deciding, when the vocabulary is non-empty', async () => {
    installGameStub();
    const vocabulary = [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }];
    const pendingBeforeFetch = {
      combatId: 'combat-1', combatantId: 'atk',
      context: { candidates: [], roundNumber: 1 }, candidates: [],
      maneuverVocabulary: vocabulary,
    };
    const pendingAfterFetch = {
      ...pendingBeforeFetch,
      candidates: [{ id: 'maneuver:trip:opp1', type: 'maneuver' }],
    };
    const stubCombat = combatWithFlagStore();
    const getPending = vi.fn().mockResolvedValueOnce(pendingBeforeFetch).mockResolvedValueOnce(pendingAfterFetch);
    const fetchCandidates = vi.fn().mockResolvedValue({ picks: [{ type: 'maneuver', slug: 'trip', targetId: 'opp1', rationale: 'r' }] });
    const fetchDecision = vi.fn().mockResolvedValue({ candidateId: 'endTurn' });
    const applyDecision = vi.fn().mockResolvedValue(null);
    const armTimeout = vi.fn();

    await runAgentDecisionLoop(stubCombat, combatant, { fetchDecision, fetchCandidates, getPending, applyDecision, armTimeout });

    expect(fetchCandidates).toHaveBeenCalledWith({
      baseUrl: 'https://agent.example', apiKey: 'test-key',
      context: pendingBeforeFetch.context, vocabulary, timeoutMs: CANDIDATES_TIMEOUT_MS,
    });
    expect(getPending).toHaveBeenCalledTimes(2);
    expect(stubCombat.getFlag('pf2e-dungeon-crawl', 'agentTurnState').maneuverPicks).toEqual([
      { type: 'maneuver', slug: 'trip', targetId: 'opp1', rationale: 'r' },
    ]);
    // Persisting the picks bumps the turn-state counter (invalidating the
    // already-armed fallback timer), so a fresh one must be armed.
    expect(armTimeout).toHaveBeenCalledWith(stubCombat, combatant);
    expect(fetchDecision).toHaveBeenCalledWith(
      expect.objectContaining({ context: expect.objectContaining(pendingAfterFetch.context) }),
    );
  });

  describe('candidates call cutoff (#1204)', () => {
    const vocabulary = [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }];
    function setupTimeout(rejection) {
      installGameStub();
      const pendingTurn = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [] }, candidates: [], maneuverVocabulary: vocabulary };
      const stubCombat = combatWithFlagStore();
      const fetchCandidates = vi.fn().mockRejectedValue(rejection);
      const fetchDecision = vi.fn().mockResolvedValue({ candidateId: 'strike' });
      const applyDecision = vi.fn()
        .mockResolvedValueOnce(pendingTurn).mockResolvedValueOnce(pendingTurn).mockResolvedValue(null);
      const deps = { fetchDecision, fetchCandidates, getPending: vi.fn().mockResolvedValue(pendingTurn), applyDecision, armTimeout: vi.fn() };
      return { stubCombat, deps, fetchCandidates, fetchDecision };
    }

    it('exports a 20 s cap', () => {
      expect(CANDIDATES_TIMEOUT_MS).toBe(20000);
    });

    it('logs the cutoff, persists empty picks, reaches the decision call, and calls candidates once per turn on a TimeoutError', async () => {
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const err = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      const { stubCombat, deps, fetchCandidates, fetchDecision } = setupTimeout(err);
      vi.useFakeTimers();
      const p = runAgentDecisionLoop(stubCombat, combatant, deps);
      await vi.runAllTimersAsync();
      await p;
      expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('timed out after 20 s'));
      expect(stubCombat.getFlag('pf2e-dungeon-crawl', 'agentTurnState').maneuverPicks).toEqual([]);
      expect(fetchDecision.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(fetchCandidates).toHaveBeenCalledTimes(1);
    });

    it('keeps the old log text for a non-timeout failure', async () => {
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { stubCombat, deps } = setupTimeout(new Error('HTTP 500'));
      vi.useFakeTimers();
      const p = runAgentDecisionLoop(stubCombat, combatant, deps);
      await vi.runAllTimersAsync();
      await p;
      expect(errSpy).toHaveBeenCalledWith('agent-service: combat-candidates call failed:', 'HTTP 500');
    });
  });

  describe('candidate stage details (#1009)', () => {
    const vocabulary = [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }];
    function setup(fetchCandidates, vocab = vocabulary) {
      installGameStub();
      const pendingTurn = {
        combatId: 'combat-1', combatantId: 'atk',
        context: { candidates: [], roundNumber: 1 }, candidates: [],
        maneuverVocabulary: vocab,
      };
      const stubCombat = combatWithFlagStore();
      return {
        stubCombat,
        deps: {
          fetchCandidates,
          fetchDecision: vi.fn().mockResolvedValue({ candidateId: 'endTurn' }),
          getPending: vi.fn().mockResolvedValue(pendingTurn),
          applyDecision: vi.fn().mockResolvedValueOnce(pendingTurn).mockResolvedValueOnce(null),
          armTimeout: vi.fn(),
        },
      };
    }

    it('passes the stage block to the first applyDecision only', async () => {
      const good = { type: 'maneuver', slug: 'trip', targetId: 'opp1', rationale: 'r' };
      const unknown = { type: 'maneuver', slug: 'shove', targetId: 'opp1', rationale: 'r' };
      const fetchCandidates = vi.fn().mockResolvedValue({ picks: [good, unknown], meta: { model: 'reasoning', serverMs: 3120 } });
      const { stubCombat, deps } = setup(fetchCandidates);
      vi.useFakeTimers();
      const loopPromise = runAgentDecisionLoop(stubCombat, combatant, deps);
      await vi.runAllTimersAsync();
      await loopPromise;
      expect(deps.applyDecision).toHaveBeenCalledTimes(2);
      const first = deps.applyDecision.mock.calls[0][4];
      expect(first.candidateStage.picks).toEqual({
        returned: 2, accepted: 1, dropped: [{ id: 'maneuver:shove:opp1', reason: 'unknown-id' }], droppedMore: 0,
      });
      expect(first.candidateStage.meta).toMatchObject({ model: 'reasoning', serverMs: 3120, clientMs: expect.any(Number) });
      expect(first.candidateStage.vocabulary.total).toBe(vocabulary.length);
      expect(deps.applyDecision.mock.calls[1][4]).not.toHaveProperty('candidateStage');
    });

    it('records a failed stage (#1148) when the call fails, on the first action only', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { stubCombat, deps } = setup(vi.fn().mockRejectedValue(new Error('network error')));
      deps.applyDecision = vi.fn().mockResolvedValue(null);
      await runAgentDecisionLoop(stubCombat, combatant, deps);
      expect(deps.applyDecision.mock.calls[0][4].candidateStage).toMatchObject({ status: 'network', reason: 'Error: network error', fallback: true });
      expect(stubCombat.getFlag('pf2e-dungeon-crawl', 'agentTurnState').maneuverPicks).toEqual([]);
    });

    it('makes no call and records no stage for an empty vocabulary', async () => {
      const fetchCandidates = vi.fn();
      const { stubCombat, deps } = setup(fetchCandidates, []);
      deps.applyDecision = vi.fn().mockResolvedValue(null);
      await runAgentDecisionLoop(stubCombat, combatant, deps);
      expect(fetchCandidates).not.toHaveBeenCalled();
      for (const call of deps.applyDecision.mock.calls) expect(call[4]).not.toHaveProperty('candidateStage');
    });
  });

  it('never calls fetchCandidates when maneuverVocabulary is empty', async () => {
    installGameStub();
    const pendingTurn = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [] }, candidates: [], maneuverVocabulary: [] };
    const getPending = vi.fn().mockResolvedValue(pendingTurn);
    const fetchCandidates = vi.fn();
    const fetchDecision = vi.fn().mockResolvedValue({ candidateId: 'endTurn' });
    const applyDecision = vi.fn().mockResolvedValue(null);
    const armTimeout = vi.fn();

    await runAgentDecisionLoop({ id: 'combat-1' }, combatant, { fetchDecision, fetchCandidates, getPending, applyDecision, armTimeout });

    expect(fetchCandidates).not.toHaveBeenCalled();
    // #1205: no candidates stage -> one re-arm at the decision boundary, none for candidates.
    expect(armTimeout).toHaveBeenCalledTimes(1);
  });

  it('never calls fetchCandidates when maneuverVocabulary is absent entirely (existing pendingTurn shape, no regression)', async () => {
    installGameStub();
    const pendingTurn = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [] }, candidates: [] };
    const getPending = vi.fn().mockResolvedValue(pendingTurn);
    const fetchCandidates = vi.fn();
    const fetchDecision = vi.fn().mockResolvedValue({ candidateId: 'endTurn' });
    const applyDecision = vi.fn().mockResolvedValue(null);
    const armTimeout = vi.fn();

    await runAgentDecisionLoop({ id: 'combat-1' }, combatant, { fetchDecision, fetchCandidates, getPending, applyDecision, armTimeout });

    expect(fetchCandidates).not.toHaveBeenCalled();
    expect(fetchDecision).toHaveBeenCalled();
  });

  it('persists an empty maneuverPicks array (not null) when fetchCandidates fails, so it is not retried on the next loop iteration this same turn', async () => {
    installGameStub();
    const vocabulary = [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }];
    const pendingTurn = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [] }, candidates: [], maneuverVocabulary: vocabulary };
    const stubCombat = combatWithFlagStore();
    const getPending = vi.fn().mockResolvedValue(pendingTurn);
    const fetchCandidates = vi.fn().mockRejectedValue(new Error('network error'));
    const fetchDecision = vi.fn().mockResolvedValue({ candidateId: 'endTurn' });
    const applyDecision = vi.fn().mockResolvedValue(null);
    const armTimeout = vi.fn();

    await runAgentDecisionLoop(stubCombat, combatant, { fetchDecision, fetchCandidates, getPending, applyDecision, armTimeout });

    expect(fetchCandidates).toHaveBeenCalledTimes(1);
    expect(stubCombat.getFlag('pf2e-dungeon-crawl', 'agentTurnState').maneuverPicks).toEqual([]);
    expect(fetchDecision).toHaveBeenCalled();
  });
});

describe('runAgentDecisionLoop feat-candidate augmentation (#910)', () => {
  const combatant = { id: 'atk' };
  function combatWithFlagStore() {
    const store = {};
    return {
      id: 'combat-1', round: 1, turn: 0,
      getFlag: (_m, key) => store[key],
      setFlag: async (_m, key, value) => {
        store[key] = value;
      },
    };
  }

  it('fetches once with the maneuver and feat vocabularies combined', async () => {
    installGameStub();
    const maneuverVocabulary = [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }];
    const featVocabulary = [{ type: 'feat', kind: 'selfEffect', itemId: 'rage1', slug: 'rage', targetId: null }];
    const pendingTurn = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [] }, candidates: [], maneuverVocabulary, featVocabulary };
    const stubCombat = combatWithFlagStore();
    const getPending = vi.fn().mockResolvedValue(pendingTurn);
    const fetchCandidates = vi.fn().mockResolvedValue({ picks: [{ type: 'feat', slug: 'rage', targetId: null, rationale: 'r' }] });
    const fetchDecision = vi.fn().mockResolvedValue({ candidateId: 'endTurn' });
    const applyDecision = vi.fn().mockResolvedValue(null);

    await runAgentDecisionLoop(stubCombat, combatant, { fetchDecision, fetchCandidates, getPending, applyDecision, armTimeout: vi.fn() });

    expect(fetchCandidates).toHaveBeenCalledTimes(1);
    expect(fetchCandidates.mock.calls[0][0].vocabulary).toEqual([...maneuverVocabulary, ...featVocabulary]);
    expect(stubCombat.getFlag('pf2e-dungeon-crawl', 'agentTurnState').maneuverPicks).toEqual([
      { type: 'feat', slug: 'rage', targetId: null, rationale: 'r' },
    ]);
  });

  it('fetches when only the feat vocabulary is non-empty', async () => {
    installGameStub();
    const featVocabulary = [{ type: 'feat', kind: 'selfEffect', itemId: 'rage1', slug: 'rage', targetId: null }];
    const pendingTurn = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [] }, candidates: [], maneuverVocabulary: [], featVocabulary };
    const getPending = vi.fn().mockResolvedValue(pendingTurn);
    const fetchCandidates = vi.fn().mockResolvedValue({ picks: [] });

    await runAgentDecisionLoop(combatWithFlagStore(), combatant, {
      fetchDecision: vi.fn().mockResolvedValue({ candidateId: 'endTurn' }),
      fetchCandidates, getPending, applyDecision: vi.fn().mockResolvedValue(null), armTimeout: vi.fn(),
    });

    expect(fetchCandidates.mock.calls[0][0].vocabulary).toEqual(featVocabulary);
  });
});

describe('runAgentDecisionLoop npcAbility vocabulary (#915)', () => {
  const combatant = { id: 'atk' };
  function combatWithFlagStore() {
    const store = {};
    return {
      id: 'combat-1', round: 1, turn: 0,
      getFlag: (_m, key) => store[key],
      setFlag: async (_m, key, value) => {
        store[key] = value;
      },
    };
  }

  it('fetches when only the NPC-ability vocabulary is non-empty, and appends it after maneuvers/feats', async () => {
    installGameStub();
    const maneuverVocabulary = [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }];
    const npcAbilityVocabulary = [{ type: 'npcAbility', itemId: 'i1', slug: 'terrifying-display', targetId: null, affectedIds: ['opp1'] }];
    for (const [vocab, expected] of [
      [{ maneuverVocabulary: [], featVocabulary: [], npcAbilityVocabulary }, npcAbilityVocabulary],
      [{ maneuverVocabulary, npcAbilityVocabulary }, [...maneuverVocabulary, ...npcAbilityVocabulary]],
    ]) {
      const pendingTurn = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [] }, candidates: [], ...vocab };
      const fetchCandidates = vi.fn().mockResolvedValue({ picks: [] });
      await runAgentDecisionLoop(combatWithFlagStore(), combatant, {
        fetchDecision: vi.fn().mockResolvedValue({ candidateId: 'endTurn' }),
        fetchCandidates, getPending: vi.fn().mockResolvedValue(pendingTurn), applyDecision: vi.fn().mockResolvedValue(null), armTimeout: vi.fn(),
      });
      expect(fetchCandidates).toHaveBeenCalledTimes(1);
      expect(fetchCandidates.mock.calls[0][0].vocabulary).toEqual(expected);
    }
  });
});

describe('runAgentDecisionLoop npcMove vocabulary (#932)', () => {
  it('fetches when only the movement-ability vocabulary is non-empty, appended last', async () => {
    installGameStub();
    const store = {};
    const combat = { id: 'combat-1', round: 1, turn: 0, getFlag: (_m, k) => store[k], setFlag: async (_m, k, v) => { store[k] = v; } };
    const npcAbilityVocabulary = [{ type: 'npcAbility', itemId: 'i1', slug: 'terrifying-display', targetId: null, affectedIds: ['opp1'] }];
    const npcMoveVocabulary = [{ type: 'npcMove', kind: 'move', itemId: 'i2', slug: 'gallop', posture: 'approach', targetId: 'opp1' }];
    for (const [vocab, expected] of [
      [{ maneuverVocabulary: [], featVocabulary: [], npcAbilityVocabulary: [], npcMoveVocabulary }, npcMoveVocabulary],
      [{ npcAbilityVocabulary, npcMoveVocabulary }, [...npcAbilityVocabulary, ...npcMoveVocabulary]],
    ]) {
      for (const k of Object.keys(store)) delete store[k];
      const pendingTurn = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [] }, candidates: [], ...vocab };
      const fetchCandidates = vi.fn().mockResolvedValue({ picks: [] });
      await runAgentDecisionLoop(combat, { id: 'atk' }, {
        fetchDecision: vi.fn().mockResolvedValue({ candidateId: 'endTurn' }),
        fetchCandidates, getPending: vi.fn().mockResolvedValue(pendingTurn), applyDecision: vi.fn().mockResolvedValue(null), armTimeout: vi.fn(),
      });
      expect(fetchCandidates).toHaveBeenCalledTimes(1);
      expect(fetchCandidates.mock.calls[0][0].vocabulary).toEqual(expected);
    }
  });
});

describe('runAgentDecisionLoop npcSelf vocabulary (#934)', () => {
  it('fetches when only the self-buff/heal vocabulary is non-empty, appended last', async () => {
    installGameStub();
    const store = {};
    const combat = { id: 'combat-1', round: 1, turn: 0, getFlag: (_m, k) => store[k], setFlag: async (_m, k, v) => { store[k] = v; } };
    const npcStrikeVocabulary = [{ type: 'npcStrike', itemId: 'i1', slug: 'wide-swing', targetId: 'opp1', targetIds: ['opp1'] }];
    const npcSelfVocabulary = [{ type: 'npcSelf', family: 'selfHeal', itemId: 'i2', slug: 'self-repair', targetId: null }];
    for (const [vocab, expected] of [
      [{ maneuverVocabulary: [], featVocabulary: [], npcAbilityVocabulary: [], npcMoveVocabulary: [], npcStrikeVocabulary: [], npcSelfVocabulary }, npcSelfVocabulary],
      [{ npcStrikeVocabulary, npcSelfVocabulary }, [...npcStrikeVocabulary, ...npcSelfVocabulary]],
    ]) {
      for (const k of Object.keys(store)) delete store[k];
      const pendingTurn = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [] }, candidates: [], ...vocab };
      const fetchCandidates = vi.fn().mockResolvedValue({ picks: [] });
      await runAgentDecisionLoop(combat, { id: 'atk' }, {
        fetchDecision: vi.fn().mockResolvedValue({ candidateId: 'endTurn' }),
        fetchCandidates, getPending: vi.fn().mockResolvedValue(pendingTurn), applyDecision: vi.fn().mockResolvedValue(null), armTimeout: vi.fn(),
      });
      expect(fetchCandidates).toHaveBeenCalledTimes(1);
      expect(fetchCandidates.mock.calls[0][0].vocabulary).toEqual(expected);
    }
  });
});

describe('runAgentDecisionLoop maneuver picks already fetched this turn', () => {
  it('does not re-ask the reasoning model once picks are persisted for this turn', async () => {
    installGameStub();
    const flags = {
      agentTurnState: { combatantId: 'atk', round: 1, turn: 0, actionsRemaining: 2, mapIncrement: 0, maneuverPicks: [], counter: 3 },
    };
    const stubCombat = { id: 'combat-1', round: 1, turn: 0, getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; } };
    const pendingTurn = { combatId: 'combat-1', combatantId: 'atk', context: { candidates: [] }, candidates: [], maneuverVocabulary: [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }] };
    const fetchCandidates = vi.fn();
    const fetchDecision = vi.fn().mockResolvedValue({ candidateId: 'endTurn' });
    await runAgentDecisionLoop(stubCombat, { id: 'atk' }, {
      fetchDecision, fetchCandidates, getPending: vi.fn().mockResolvedValue(pendingTurn), applyDecision: vi.fn().mockResolvedValue(null), armTimeout: vi.fn(),
    });
    expect(fetchCandidates).not.toHaveBeenCalled();
    expect(fetchDecision).toHaveBeenCalled();
  });
});
