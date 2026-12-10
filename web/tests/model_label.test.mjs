import test from 'node:test';
import assert from 'node:assert/strict';
import { modelLabel } from '../model_label.js';

test('modelLabel maps model ids to display names', () => {
  assert.equal(modelLabel('claude-sonnet-5-5'), 'Claude Sonnet 5.5');
  assert.equal(modelLabel('claude-haiku-5-5-20261001'), 'Claude Haiku 5.5');
  assert.equal(modelLabel('claude-opus-5-5'), 'Claude Opus 5.5');
  assert.equal(modelLabel('claude-sonnet-5-5-latest'), 'Claude Sonnet 5.5');
  assert.equal(modelLabel('claude-fable-5-2'), 'Claude Fable 5.2');
  assert.equal(modelLabel('gpt-x'), 'gpt-x');
  assert.equal(modelLabel(''), '');
  assert.equal(modelLabel(null), '');
  assert.equal(modelLabel(undefined), '');
});
