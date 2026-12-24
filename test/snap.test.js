import test from 'node:test';
import assert from 'node:assert/strict';

import { findNearestMidpoint, resolveSnapPoint, snapToGrid } from '../js/domain/snap.js';
import { applySnap, resolveSnap, snapToMidpoint } from '../js/grid.js';
import { AppState } from '../js/state.js';
import { Canvas2D } from '../js/canvas2d.js';
import { toolHarness } from './helpers/ui-harness.js';

test('findNearestMidpoint ignores short/non-finite segments, respects strict tolerance, and handles diagonals', () => {
  const segments = [
    { id: 'BAD', x1: Number.NaN, y1: 0, x2: 1000, y2: 0 },
    { id: 'TINY', x1: 0, y1: 0, x2: 0.5, y2: 0 },
    { id: 'EXACT_ONE', x1: 100, y1: 0, x2: 101, y2: 0 }, // midpoint (100.5, 0)
    { id: 'M1', x1: 0, y1: 0, x2: 5000, y2: 0 }, // midpoint (2500, 0)
    { id: 'M2', x1: 0, y1: 0, x2: 5040, y2: 0 }, // midpoint (2520, 0)
    { id: 'DIAG', x1: 0, y1: 2000, x2: 3000, y2: 5000 }, // midpoint (1500, 3500)
  ];
  assert.equal(findNearestMidpoint(0, 0, segments, 0), null);
  assert.equal(findNearestMidpoint(0, 0, segments, -5), null);
  assert.equal(findNearestMidpoint(0, 0, segments, 10), null);
  assert.deepEqual(findNearestMidpoint(100.5, 0, segments, 5), {
    x: 100.5, y: 0, memberId: 'EXACT_ONE',
  });
  // Strict < tolerance: exact distance 10 misses.
  assert.equal(findNearestMidpoint(2500, 10, segments, 10), null);
  assert.deepEqual(findNearestMidpoint(2500, 9.9, segments, 10), {
    x: 2500, y: 0, memberId: 'M1',
  });
  assert.deepEqual(findNearestMidpoint(2515, 0, segments, 20), {
    x: 2520, y: 0, memberId: 'M2',
  });
  assert.deepEqual(findNearestMidpoint(1502, 3498, segments, 10), {
    x: 1500, y: 3500, memberId: 'DIAG',
  });
});

test('resolveSnapPoint enforces Node > Midpoint > Axis > Grid priority and ignores undefined axes', () => {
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
    axisY: undefined,
  }), { x: 2480, y: 0, kind: 'axis' });

  assert.deepEqual(resolveSnapPoint({ ...base, axisX: undefined, axisY: undefined }), {
    x: 2000, y: 0, kind: 'grid',
  });
  assert.deepEqual(resolveSnapPoint({ ...base, snap: false }), { x: 2490, y: 12, kind: 'free' });
  assert.ok(Object.is(snapToGrid(-499, 0, 1000).x, -0));
});

test('resolveSnap and applySnap enforce priority with axes, preserve nodeId, and guard camera scale', () => {
  const state = new AppState();
  state.settings.gridSize = 1000;
  state.settings.showAxes = true;
  state.addAxis('x', 'X1', 2480);
  const a = state.addNode(0, 0);
  const b = state.addNode(5000, 0);
  const beam = state.addMember(a.id, b.id, { type: 'beam', levelId: 'L0' });
  const c = state.addNode(0, 3000);
  const col = state.addMember(c.id, c.id, { type: 'column', levelId: 'L0', topLevelId: 'L1' });
  const camera = { offsetX: 0, offsetY: 0, scale: 0.1 }; // tolerance = 100mm

  // Invalid or zero camera.scale returns free coordinates without Infinity tolerance.
  assert.deepEqual(resolveSnap(2520, 10, state, { scale: 0 }), { x: 2520, y: 10, kind: 'free' });
  assert.deepEqual(resolveSnap(2520, 10, state, { scale: Number.NaN }), { x: 2520, y: 10, kind: 'free' });

  // Node > Midpoint > Axis > Grid.
  assert.deepEqual(resolveSnap(20, 10, state, camera), { x: 0, y: 0, kind: 'node', nodeId: a.id });
  assert.deepEqual(applySnap(20, 10, state, camera), { x: 0, y: 0, nodeId: a.id });

  const midHit = resolveSnap(2520, 10, state, camera);
  assert.deepEqual(midHit, { x: 2500, y: 0, kind: 'midpoint', memberId: beam.id });
  assert.deepEqual(applySnap(2520, 10, state, camera), { x: 2500, y: 0 });

  // Midpoint off falls back to axis when showAxes is true, else grid.
  state.settings.snapMidpoint = false;
  assert.deepEqual(resolveSnap(2520, 10, state, camera), { x: 2480, y: 0, kind: 'axis' });
  state.settings.showAxes = false;
  assert.deepEqual(resolveSnap(2520, 10, state, camera), { x: 3000, y: 0, kind: 'grid' });
  state.settings.snapMidpoint = true;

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

test('Canvas2D._drawSnapIndicator reads CSS vars, respects showPlacementLabels, and offsets with preview label', context => {
  const prevDoc = globalThis.document;
  const prevStyle = globalThis.getComputedStyle;
  const cssVars = {
    '--snap-node': '#11aa22',
    '--snap-midpoint': '#ee9900',
    '--snap-axis': '#aa44ff',
  };
  globalThis.document = { documentElement: {} };
  globalThis.getComputedStyle = () => ({ getPropertyValue: name => cssVars[name] || '' });
  context.after(() => {
    globalThis.document = prevDoc;
    globalThis.getComputedStyle = prevStyle;
  });

  const makeCtx = (ops, strokes) => new Proxy({
    measureText: text => ({ width: String(text).length * 7 }),
  }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return (...args) => ops.push([prop, args]);
    },
    set(target, prop, value) {
      target[prop] = value;
      if (prop === 'strokeStyle') strokes.push(value);
      return true;
    },
  });

  const state = new AppState();
  const canvas = Object.assign(Object.create(Canvas2D.prototype), {
    state,
    camera: { offsetX: 0, offsetY: 500, scale: 0.1 },
    preview: null,
  });

  // free and NaN indicators draw nothing.
  for (const ind of [
    { x: 2500, y: 1000, kind: 'free' },
    { x: Number.NaN, y: 1000, kind: 'node' },
  ]) {
    const ops = [];
    canvas.snapIndicator = ind;
    canvas._drawSnapIndicator(makeCtx(ops, []), '#89b4fa');
    assert.equal(ops.length, 0);
  }

  // CSS vars are picked up and label renders when showPlacementLabels is enabled.
  const ops = [];
  const strokes = [];
  canvas.snapIndicator = { x: 2500, y: 1000, kind: 'midpoint' };
  canvas._drawSnapIndicator(makeCtx(ops, strokes), '#89b4fa');
  assert.ok(strokes.includes('#ee9900'));
  const defaultFillText = ops.find(([name]) => name === 'fillText');
  assert.ok(defaultFillText);

  // When preview.label is active, the snap label shifts downward to avoid overlap.
  const overlapOps = [];
  canvas.preview = { label: 'Beam 5000mm' };
  canvas._drawSnapIndicator(makeCtx(overlapOps, []), '#89b4fa');
  const offsetFillText = overlapOps.find(([name]) => name === 'fillText');
  assert.ok(offsetFillText);
  assert.ok(offsetFillText[1][2] > defaultFillText[1][2]);

  // showPlacementLabels = false suppresses the text label.
  const hiddenLabelOps = [];
  state.settings.showPlacementLabels = false;
  canvas._drawSnapIndicator(makeCtx(hiddenLabelOps, []), '#89b4fa');
  assert.equal(hiddenLabelOps.some(([name]) => name === 'fillText'), false);
});

test('single-member drag excludes connected member midpoints from snapping', () => {
  const { manager, state } = toolHarness();
  state.settings.snap = true;
  state.settings.snapMidpoint = true;
  state.settings.showAxes = false;
  state.settings.gridSize = 1000;
  const a = state.addNode(0, 0);
  const b = state.addNode(5000, 0);
  const c = state.addNode(5000, 4000);
  const beam0 = state.addMember(a.id, b.id, { type: 'beam', levelId: 'L0' });
  const beam1 = state.addMember(b.id, c.id, { type: 'beam', levelId: 'L0' });

  manager.canvas2d.camera = { offsetX: 0, offsetY: 0, scale: 0.1 };
  manager._dragTarget = {
    type: 'member',
    id: beam0.id,
    offsetStartX: -2500,
    offsetStartY: 0,
    offsetEndX: 2500,
    offsetEndY: 0,
  };
  manager._dragStartPos = { x: 2500, y: 0 };

  // Move pointer directly onto connected beam1's midpoint (5000, 2000).
  manager._selectMove({ x: 5000, y: 2000 });
  assert.notEqual(manager.canvas2d.snapIndicator?.memberId, beam1.id);
  assert.notEqual(manager.canvas2d.snapIndicator?.kind, 'midpoint');
  manager._selectUp({ x: 5000, y: 2000 });
  assert.equal(manager.canvas2d.snapIndicator, null);
});
