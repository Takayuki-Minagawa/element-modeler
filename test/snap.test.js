import test from 'node:test';
import assert from 'node:assert/strict';

import { findNearestMidpoint, resolveSnapPoint, snapToGrid } from '../js/domain/snap.js';
import { applySnap, resolveSnap, snapToMidpoint } from '../js/grid.js';
import { AppState } from '../js/state.js';
import { Canvas2D } from '../js/canvas2d.js';

test('findNearestMidpoint ignores short segments, respects strict tolerance, and picks closest', () => {
  const segments = [
    { id: 'TINY', x1: 0, y1: 0, x2: 0.5, y2: 0 },
    { id: 'M1', x1: 0, y1: 0, x2: 5000, y2: 0 }, // midpoint (2500, 0)
    { id: 'M2', x1: 0, y1: 0, x2: 5040, y2: 0 }, // midpoint (2520, 0)
  ];
  assert.equal(findNearestMidpoint(0, 0, segments, 10), null);
  // Strict < tolerance: exact distance 10 misses.
  assert.equal(findNearestMidpoint(2500, 10, segments, 10), null);
  assert.deepEqual(findNearestMidpoint(2500, 9.9, segments, 10), {
    x: 2500, y: 0, memberId: 'M1',
  });
  assert.deepEqual(findNearestMidpoint(2515, 0, segments, 20), {
    x: 2520, y: 0, memberId: 'M2',
  });
});

test('resolveSnapPoint enforces Node > Midpoint > Axis > Grid priority', () => {
  const base = { x: 2490, y: 12, snap: true, gridSize: 1000 };
  assert.deepEqual(resolveSnapPoint({
    ...base,
    nodeHit: { x: 2501, y: 1, nodeId: 'N1' },
    midpointHit: { x: 2500, y: 0, memberId: 'M1' },
    axisX: 2480,
    axisY: null,
  }), { x: 2501, y: 1, kind: 'node', nodeId: 'N1' });

  assert.deepEqual(resolveSnapPoint({
    ...base,
    midpointHit: { x: 2500, y: 0, memberId: 'M1' },
    axisX: 2480,
    axisY: null,
  }), { x: 2500, y: 0, kind: 'midpoint', memberId: 'M1' });

  assert.deepEqual(resolveSnapPoint({
    ...base,
    axisX: 2480,
    axisY: null,
  }), { x: 2480, y: 0, kind: 'axis' });

  assert.deepEqual(resolveSnapPoint(base), { x: 2000, y: 0, kind: 'grid' });
  assert.deepEqual(resolveSnapPoint({ ...base, snap: false }), { x: 2490, y: 12, kind: 'free' });
  assert.ok(Object.is(snapToGrid(-499, 0, 1000).x, -0));
});

test('resolveSnap and applySnap integrate midpoint snap, exclusions, visibility, and toggle', () => {
  const state = new AppState();
  state.settings.gridSize = 1000;
  const a = state.addNode(0, 0);
  const b = state.addNode(5000, 0);
  const beam = state.addMember(a.id, b.id, { type: 'beam', levelId: 'L0' });
  const c = state.addNode(0, 3000);
  const col = state.addMember(c.id, c.id, { type: 'column', levelId: 'L0', topLevelId: 'L1' });

  const camera = { offsetX: 0, offsetY: 0, scale: 0.1 }; // tolerance = 100mm

  // Midpoint at (2500, 0) is off the 1000mm grid.
  const hit = resolveSnap(2520, 10, state, camera);
  assert.deepEqual(hit, { x: 2500, y: 0, kind: 'midpoint', memberId: beam.id });
  // applySnap preserves legacy return shape (no kind / memberId).
  assert.deepEqual(applySnap(2520, 10, state, camera), { x: 2500, y: 0 });

  // Column is excluded from midpoint snap.
  assert.equal(snapToMidpoint(0, 3000, state, 100), null);
  assert.ok(col);

  // Exclusions skip dragging member or incident node's member.
  assert.equal(resolveSnap(2520, 10, state, camera, { excludeMemberIds: new Set([beam.id]) }).kind, 'grid');
  assert.equal(resolveSnap(2520, 10, state, camera, { excludeNodeIds: new Set([a.id]) }).kind, 'grid');

  // Hidden members (current-only layer filter) are excluded.
  state.activeLevelId = 'L1';
  state.settings.planLayerDisplayMode = 'current';
  assert.equal(resolveSnap(2520, 10, state, camera).kind, 'grid');
  state.settings.planLayerDisplayMode = 'all';

  // Toggling snapMidpoint off falls back to grid / axis.
  state.settings.snapMidpoint = false;
  assert.equal(resolveSnap(2520, 10, state, camera).kind, 'grid');
});

test('snapMidpoint setting roundtrips and defaults to true for legacy CAD JSON', () => {
  const state = new AppState();
  assert.equal(state.settings.snapMidpoint, true);
  state.updateSetting('snapMidpoint', false);
  const json = state.toJSON();
  assert.equal(json.settings.snapMidpoint, false);

  const reloaded = new AppState();
  reloaded.loadJSON(json);
  assert.equal(reloaded.settings.snapMidpoint, false);

  delete json.settings.snapMidpoint;
  reloaded.loadJSON(json);
  assert.equal(reloaded.settings.snapMidpoint, true);
});

test('Canvas2D._drawSnapIndicator renders all snap kinds without error', context => {
  const prevDoc = globalThis.document;
  const prevStyle = globalThis.getComputedStyle;
  globalThis.document = { documentElement: {} };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
  context.after(() => {
    globalThis.document = prevDoc;
    globalThis.getComputedStyle = prevStyle;
  });

  const ops = [];
  const ctx = new Proxy({
    measureText: text => ({ width: String(text).length * 7 }),
  }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return (...args) => ops.push([prop, args]);
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  });
  const state = new AppState();
  const canvas = Object.assign(Object.create(Canvas2D.prototype), {
    state,
    camera: { offsetX: 0, offsetY: 500, scale: 0.1 },
  });
  for (const kind of ['free', 'grid', 'node', 'midpoint', 'axis']) {
    canvas.snapIndicator = { x: 2500, y: 1000, kind };
    assert.doesNotThrow(() => canvas._drawSnapIndicator(ctx, '#89b4fa'));
  }
  assert.ok(ops.length > 0);
});
