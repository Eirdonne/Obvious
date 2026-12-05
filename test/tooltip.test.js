import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tooltipPosition } from '../js/tooltip.js';

const VP = { width: 1280, height: 800 };

test('tooltip centers beneath the cursor', () => {
  const r = tooltipPosition({ x: 640, y: 300 }, VP, { width: 200, height: 40 });
  assert.equal(r.left, 640 - 100); // centered on the pointer
  assert.equal(r.top, 300 + 14); // offset below
  assert.equal(r.placement, 'below');
});

test('tooltip clamps to the left viewport edge', () => {
  const r = tooltipPosition({ x: 5, y: 300 }, VP, { width: 200, height: 40 });
  assert.equal(r.left, 8); // VIEWPORT_MARGIN
});

test('tooltip clamps to the right viewport edge', () => {
  const r = tooltipPosition({ x: 1275, y: 300 }, VP, { width: 200, height: 40 });
  assert.equal(r.left, 1280 - 8 - 200);
});

test('tooltip flips above the cursor near the bottom edge', () => {
  const r = tooltipPosition({ x: 640, y: 790 }, VP, { width: 200, height: 40 });
  assert.equal(r.placement, 'above');
  assert.equal(r.top, 790 - 40 - 14);
});

test('tooltip never goes above the top edge', () => {
  const r = tooltipPosition({ x: 640, y: 5 }, VP, { width: 200, height: 40 });
  assert.ok(r.top >= 8);
  assert.equal(r.placement, 'below');
});

test('tooltip width is capped at 260px (long words)', () => {
  const r = tooltipPosition({ x: 640, y: 300 }, VP, { width: 600, height: 40 });
  assert.equal(r.left, 640 - 130); // centered on the capped 260 width
});

test('tooltip stays inside the viewport on a tiny window', () => {
  const r = tooltipPosition({ x: 50, y: 50 }, { width: 320, height: 240 }, { width: 260, height: 60 });
  assert.ok(r.left >= 8);
  assert.ok(r.left + 260 <= 320 - 8 + 1); // clamped right edge
  assert.ok(r.top >= 8);
});
