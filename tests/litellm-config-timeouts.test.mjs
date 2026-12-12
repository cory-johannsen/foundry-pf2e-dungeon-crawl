import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// #2335: LiteLLM's retries run outside the agent-service timer, so a stalled
// upstream can hang far past the 30 s combat-candidates cap. The fast and
// reasoning tiers must fail inside it: a hard timeout below 30 s and no
// retries, set where LiteLLM reads it (litellm_params per deployment, and the
// router_settings defaults).

const CAP_S = 30;
const text = readFileSync(new URL('../tools/agent-service/litellm-config.yaml', import.meta.url), 'utf8');

const scalar = (v) => {
  const s = v.replace(/\s+#.*$/, '').trim();
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s;
};

/** Minimal reader for this file's shape: top-level maps (router_settings,
 * litellm_settings) of scalars, plus model_list entries with a
 * litellm_params map. Deliberately not a general YAML parser (js-yaml is only
 * a transitive dev dependency). */
function parseConfig(src) {
  const out = { model_list: [] };
  let section = null;
  let entry = null;
  let inParams = false;
  for (const raw of src.split('\n')) {
    if (/^\s*(#|$)/.test(raw)) continue;
    const top = raw.match(/^([A-Za-z_]+):\s*$/);
    if (top) { section = top[1]; if (section !== 'model_list') out[section] = {}; continue; }
    if (section === 'model_list') {
      const name = raw.match(/^ {2}- model_name:\s*(.+)$/);
      if (name) { entry = { model_name: scalar(name[1]), litellm_params: {} }; out.model_list.push(entry); inParams = false; continue; }
      if (/^ {4}litellm_params:\s*$/.test(raw)) { inParams = true; continue; }
      const kv = raw.match(/^ {6}([A-Za-z_]+):\s*(.+)$/);
      if (inParams && kv) entry.litellm_params[kv[1]] = scalar(kv[2]);
    } else if (section) {
      const kv = raw.match(/^ {2}([A-Za-z_]+):\s*(.+)$/);
      if (kv) out[section][kv[1]] = scalar(kv[2]);
    }
  }
  return out;
}

const config = parseConfig(text);
const tier = (name) => config.model_list.filter((e) => e.model_name === name);

describe('litellm-config.yaml fast/reasoning tiers (#2335)', () => {
  it('keeps the model choice unchanged (not part of #2335)', () => {
    expect(tier('fast').map((e) => e.litellm_params.model)).toEqual(['openrouter/nvidia/nemotron-3.5-lightning:free']);
    expect(tier('reasoning').map((e) => e.litellm_params.model)).toEqual(['openrouter/nvidia/nemotron-3.5-lightning:free']);
  });

  for (const name of ['fast', 'reasoning']) {
    it(`${name}: hard timeout under the ${CAP_S} s cap and no retries`, () => {
      const entries = tier(name);
      expect(entries).toHaveLength(1);
      const p = entries[0].litellm_params;
      expect(p.timeout).toBeGreaterThan(0);
      expect(p.timeout).toBeLessThan(CAP_S);
      expect(p.num_retries).toBe(0);
      expect(p.max_retries).toBe(0);
    });
  }

  it('router defaults also forbid retries and cap the timeout', () => {
    expect(config.router_settings.num_retries).toBe(0);
    expect(config.router_settings.timeout).toBeLessThan(CAP_S);
  });

  it('configures no router fallbacks that could re-run a stalled call', () => {
    expect(config.router_settings?.fallbacks).toBeUndefined();
    expect(config.litellm_settings?.fallbacks).toBeUndefined();
  });
});
