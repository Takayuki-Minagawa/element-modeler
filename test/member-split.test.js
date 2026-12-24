import test from 'node:test';
import assert from 'node:assert/strict';
import { planIntersectingMemberSplits } from '../js/domain/member-split.js';
import { AppState } from '../js/state.js';

// Independent reference implementation mirroring the legacy O(N^2) all-pairs
// scan so we can verify bit-for-bit geometric and dedup equivalence.
function legacyReferencePlan(entries, tolerance = 1) {
  const tol = Number.isFinite(Number(tolerance)) && Number(tolerance) > 0 ? Number(tolerance) : 1;
  const pad = Math.max(tol, 1);

  const cross = (a, b) => {
    const dax = a.x2 - a.x1;
    const day = a.y2 - a.y1;
    const dbx = b.x2 - b.x1;
    const dby = b.y2 - b.y1;
    const det = dax * dby - day * dbx;
    if (Math.abs(det) < 1e-9) return null;
    const t = ((b.x1 - a.x1) * dby - (b.y1 - a.y1) * dbx) / det;
    const u = ((b.x1 - a.x1) * day - (b.y1 - a.y1) * dax) / det;
    if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
    return { x: a.x1 + t * dax, y: a.y1 + t * day };
  };

  const proj = (px, py, a) => {
    const dx = a.x2 - a.x1;
    const dy = a.y2 - a.y1;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1) return null;
    const t = ((px - a.x1) * dx + (py - a.y1) * dy) / len2;
    const minT = pad / Math.sqrt(len2);
    if (t <= minT || t >= 1 - minT) return null;
    const p = { x: a.x1 + t * dx, y: a.y1 + t * dy };
    return Math.hypot(p.x - px, p.y - py) <= pad ? p : null;
  };

  const valid = entries.filter(e => Math.hypot(e.x2 - e.x1, e.y2 - e.y1) >= 1);
  const splitPoints = new Map();
  const add = (entry, px, py) => {
    const p = proj(px, py, entry);
    if (!p) return;
    const list = splitPoints.get(entry.id) || [];
    if (list.some(q => Math.hypot(q.x - p.x, q.y - p.y) <= tol)) return;
    list.push(p);
    splitPoints.set(entry.id, list);
  };

  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      const a = valid[i];
      const b = valid[j];
      if (a.levelId !== b.levelId) continue;
      const c = cross(a, b);
      if (c) {
        add(a, c.x, c.y);
        add(b, c.x, c.y);
      }
      add(a, b.x1, b.y1);
      add(a, b.x2, b.y2);
      add(b, a.x1, a.y1);
      add(b, a.x2, a.y2);
    }
  }

  for (const [id, points] of splitPoints) {
    const e = valid.find(item => item.id === id);
    const dx = e.x2 - e.x1;
    const dy = e.y2 - e.y1;
    const len2 = dx * dx + dy * dy;
    points.sort((p, q) => {
      const tp = ((p.x - e.x1) * dx + (p.y - e.y1) * dy) / len2;
      const tq = ((q.x - e.x1) * dx + (q.y - e.y1) * dy) / len2;
      return tp - tq;
    });
  }
  return splitPoints;
}

function makeRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function planToSortedEntries(map) {
  return [...map.entries()].sort(([a], [b]) => String(a).localeCompare(String(b)));
}

test('planIntersectingMemberSplits handles empty and single-member inputs', () => {
  assert.equal(planIntersectingMemberSplits([]).size, 0);
  assert.equal(planIntersectingMemberSplits(null).size, 0);
  assert.equal(planIntersectingMemberSplits([
    { id: 'M1', levelId: 'L0', x1: 0, y1: 0, x2: 1000, y2: 0 },
  ]).size, 0);
});

test('planIntersectingMemberSplits matches legacy reference across 25 seeded sets and 4 tolerances', () => {
  const tolerances = [0.5, 1, 5, 10];
  for (let seed = 1; seed <= 25; seed++) {
    const rng = makeRng(seed * 7919);
    const entries = [];
    const count = 20 + (seed % 15);
    for (let i = 0; i < count; i++) {
      const levelId = i % 3 === 0 ? 'L1' : 'L0';
      const x1 = Math.round((rng() - 0.5) * 4000);
      const y1 = Math.round((rng() - 0.5) * 4000);
      const mode = i % 5;
      let x2 = x1;
      let y2 = y1;
      if (mode === 0) {
        x2 = x1 + Math.round((rng() - 0.5) * 3000);
      } else if (mode === 1) {
        y2 = y1 + Math.round((rng() - 0.5) * 3000);
      } else if (mode === 2 && entries.length) {
        // Deliberately aim near an existing segment to exercise T-junctions & dedup.
        const ref = entries[Math.floor(rng() * entries.length)];
        const t = 0.1 + rng() * 0.8;
        const jitter = (rng() - 0.5) * 8;
        x2 = ref.x1 + (ref.x2 - ref.x1) * t + jitter;
        y2 = ref.y1 + (ref.y2 - ref.y1) * t + jitter;
      } else {
        x2 = Math.round((rng() - 0.5) * 4000);
        y2 = Math.round((rng() - 0.5) * 4000);
      }
      entries.push({ id: `M${i + 1}`, levelId, x1, y1, x2, y2 });
    }
    for (const tolerance of tolerances) {
      const expected = planToSortedEntries(legacyReferencePlan(entries, tolerance));
      const actual = planToSortedEntries(planIntersectingMemberSplits(entries, tolerance));
      assert.deepEqual(actual, expected, `mismatch for seed=${seed}, tolerance=${tolerance}`);
    }
  }
});

test('planIntersectingMemberSplits isolates levels and orders points from start to end', () => {
  const entries = [
    { id: 'H', levelId: 'L0', x1: 6000, y1: 0, x2: 0, y2: 0 },
    { id: 'V1', levelId: 'L0', x1: 1000, y1: -500, x2: 1000, y2: 500 },
    { id: 'V2', levelId: 'L0', x1: 4000, y1: -500, x2: 4000, y2: 500 },
    { id: 'OTHER_LEVEL', levelId: 'L1', x1: 2500, y1: -500, x2: 2500, y2: 500 },
  ];
  const plan = planIntersectingMemberSplits(entries, 1);
  assert.deepEqual(plan.get('H'), [
    { x: 4000, y: 0 },
    { x: 1000, y: 0 },
  ]);
  assert.equal(plan.has('OTHER_LEVEL'), false);
});

test('planIntersectingMemberSplits handles collinear overlaps and near-endpoint tolerance boundaries', () => {
  const entries = [
    { id: 'BASE', levelId: 'L0', x1: 0, y1: 0, x2: 4000, y2: 0 },
    { id: 'OVERLAP', levelId: 'L0', x1: 2000, y1: 0, x2: 6000, y2: 0 },
    { id: 'NEAR_END', levelId: 'L0', x1: 5, y1: 0, x2: 5, y2: 1000 },
  ];
  const tight = planIntersectingMemberSplits(entries, 1);
  assert.deepEqual(tight.get('BASE'), [
    { x: 5, y: 0 },
    { x: 2000, y: 0 },
  ]);
  assert.deepEqual(tight.get('OVERLAP'), [{ x: 4000, y: 0 }]);

  // With tolerance 6mm, NEAR_END at x=5 falls inside the endpoint exclusion zone.
  const wide = planIntersectingMemberSplits(entries, 6);
  assert.deepEqual(wide.get('BASE'), [{ x: 2000, y: 0 }]);
});

test('planIntersectingMemberSplits skips non-finite coordinates and duplicate IDs safely', () => {
  const entries = [
    { id: 'BAD', levelId: 'L0', x1: Number.NaN, y1: 0, x2: 1000, y2: 0 },
    { id: 'A', levelId: 'L0', x1: 0, y1: 0, x2: 4000, y2: 0 },
    { id: 'A', levelId: 'L0', x1: 0, y1: 500, x2: 4000, y2: 500 },
    { id: 'B', levelId: 'L0', x1: 2000, y1: -1000, x2: 2000, y2: 1000 },
  ];
  const plan = planIntersectingMemberSplits(entries, 1);
  assert.deepEqual(plan.get('A'), [{ x: 2000, y: 0 }]);
  assert.deepEqual(plan.get('B'), [{ x: 2000, y: 0 }]);
  assert.equal(plan.has('BAD'), false);
});

test('planIntersectingMemberSplits falls back to brute-force scan for extreme finite coordinates', () => {
  const far = 2e15;
  const entries = [
    { id: 'H', levelId: 'L0', x1: far, y1: 0, x2: far + 4000, y2: 0 },
    { id: 'V', levelId: 'L0', x1: far + 2000, y1: -1000, x2: far + 2000, y2: 1000 },
    { id: 'NEAR', levelId: 'L0', x1: 0, y1: 0, x2: 4000, y2: 0 },
    { id: 'NEAR_V', levelId: 'L0', x1: 2000, y1: -1000, x2: 2000, y2: 1000 },
  ];
  const expected = planToSortedEntries(legacyReferencePlan(entries, 1));
  const actual = planToSortedEntries(planIntersectingMemberSplits(entries, 1));
  assert.deepEqual(actual, expected);
  assert.deepEqual(actual.find(([id]) => id === 'NEAR')?.[1], [{ x: 2000, y: 0 }]);
});

test('splitIntersectingMembers splits a multi-crossing grid and isolates levels via domain planner', () => {
  const state = new AppState();
  const h1 = state.addNode(0, 1000), h2 = state.addNode(6000, 1000);
  state.addMember(h1.id, h2.id, { type: 'beam', levelId: 'L0' });
  const v1 = state.addNode(2000, 0), v2 = state.addNode(2000, 3000);
  state.addMember(v1.id, v2.id, { type: 'beam', levelId: 'L0' });
  const v3 = state.addNode(4000, 0), v4 = state.addNode(4000, 3000);
  state.addMember(v3.id, v4.id, { type: 'beam', levelId: 'L0' });
  // Same plan XY on L1 must not interact with L0.
  const u1 = state.addNode(3000, 0), u2 = state.addNode(3000, 3000);
  const l1Beam = state.addMember(u1.id, u2.id, { type: 'beam', levelId: 'L1' });

  const result = state.splitIntersectingMembers();
  assert.deepEqual(result, { splitMembers: 3, createdMembers: 7 });
  assert.equal(state.members.length, 8);
  assert.ok(state.getMember(l1Beam.id));
});
