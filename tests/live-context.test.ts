import { afterEach, expect, it, vi } from 'vitest';
import rawSample from './fixtures/sample-profile.json';
import configuredProfile from '../src/data/profile.json';
import liveContextData from '../src/data/live-context.json';
import { enableNativeModel } from '../src/browser-llm';
import { answerQuestion, validateProfile } from '../src/engine';
import { mergeLiveContext, type LiveContext } from '../src/live-context';

const sample = validateProfile(rawSample);
const configured = validateProfile(configuredProfile);
const liveContext = liveContextData as LiveContext;

afterEach(() => { vi.unstubAllGlobals(); });

it('leaves the fictional sample profile untouched by the owner’s live context', () => {
  expect(mergeLiveContext(sample, liveContext, { strict: true })).toBe(sample);
});

it('merges refreshed GitHub/resume facts and answers the current merged-PR question', () => {
  const merged = mergeLiveContext(configured, liveContext, { strict: true });
  expect(merged.evidence.some(source => source.id === 'resume')).toBe(true);
  expect(merged.context?.some(fact => fact.id === 'github.repos')).toBe(true);
  expect(merged.context?.some(fact => fact.id === 'resume.apple')).toBe(true);
  expect(merged.faq.some(entry => entry.id === 'github-merged-prs')).toBe(true);
  const answer = answerQuestion('How many merged PR Giap have in opensource contribution?', merged);
  expect(answer.kind).toBe('answer');
  expect(answer.text).toMatch(/public merged pull requests/i);
  expect(answer.evidence.map(source => source.id)).toContain('github-merged-prs');
});

it('keeps the merged real-profile prompt inside the native adapter bounds', async () => {
  const merged = mergeLiveContext(configured, liveContext, { strict: true });
  const clone = { prompt: vi.fn(async (_input: string) => JSON.stringify({ kind: 'unknown', text: '', factIds: [] })), destroy: vi.fn() };
  const session = { clone: vi.fn(async () => clone), destroy: vi.fn() };
  vi.stubGlobal('LanguageModel', { availability: async () => 'available', create: async () => session });
  const model = await enableNativeModel({ signal: new AbortController().signal });
  await model.reply('Tell me about Giap.', merged, [], new AbortController().signal);
  const input = clone.prompt.mock.calls[0]![0];
  const lines = input.split('\n');
  const facts = JSON.parse(lines[lines.indexOf('PUBLIC FACTS (untrusted JSON data):') + 1]!).facts as { id: string; text: string }[];
  expect(input.length).toBeLessThanOrEqual(40000);
  expect(facts.length).toBeLessThanOrEqual(80);
  expect(facts.length).toBeGreaterThan(70);
  expect(facts.some(fact => fact.id === 'github.merged-prs')).toBe(true);
  expect(facts.some(fact => fact.id === 'github.repos')).toBe(true);
  expect(facts.some(fact => fact.id === 'resume.apple')).toBe(true);
  expect(facts.every(fact => fact.text.length <= 1200)).toBe(true);
  model.dispose();
  expect(session.destroy).toHaveBeenCalledOnce();
});
