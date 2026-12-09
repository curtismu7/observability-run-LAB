// The current shared agent-run package imports its optional Story hook statically. The required shared/story
// package therefore lives beside it, byte-for-byte; the lab's own talk-track files live in web/src/talk-track.
// No Story mode is enabled in Console: this lab passes no `story` prop to ConsoleViews.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPin } from './story-checkPin.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('shared Story dependency and pin: canonical files, no lab files in the reserved directories', () => {
  assert.deepEqual(checkPin(root), []);
  for (const file of ['story/StoryPanel.jsx', 'story/StoryPanel.css', 'story/fill.js', 'story/stories.js', 'story/storySchema.js']) {
    assert.ok(fs.existsSync(path.join(root, 'web/src/talk-track', path.basename(file))), `preserved talk-track file: ${file}`);
    assert.ok(!fs.existsSync(path.join(root, 'web/src', file)), `no old talk-track file in the shared package directory: ${file}`);
  }
});
