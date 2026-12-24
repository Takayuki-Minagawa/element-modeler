// Pure intersection and T-junction split planning for in-plane members.
// Groups segments by level and uses an X-interval sweep with Y-AABB culling to
// avoid cross-level and distant-pair checks while preserving the exact pair
// encounter order and deduplication semantics of the original all-pairs scan.

import { MEMBER_SPLIT_TOLERANCE_MM } from '../constants.js';
import { positiveNumber } from '../geometry-utils.js';

// Returns the intersection point of segments a1-a2 / b1-b2 when they properly
// cross (interior-interior); null for parallel or non-crossing segments.
function segmentCrossPoint(a, b) {
  const dax = a.x2 - a.x1;
  const day = a.y2 - a.y1;
  const dbx = b.x2 - b.x1;
  const dby = b.y2 - b.y1;
  const cross = dax * dby - day * dbx;
  if (Math.abs(cross) < 1e-9) return null;
  const t = ((b.x1 - a.x1) * dby - (b.y1 - a.y1) * dbx) / cross;
  const u = ((b.x1 - a.x1) * day - (b.y1 - a.y1) * dax) / cross;
  if (!(t > 0 && t < 1 && u > 0 && u < 1)) return null;
  return { x: a.x1 + t * dax, y: a.y1 + t * day };
}

// Projects point (px, py) onto segment a; returns the projected point when it
// lies strictly inside the segment and within `tolerance`, otherwise null.
function interiorProjection(px, py, a, tolerance) {
  if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
  const dx = a.x2 - a.x1;
  const dy = a.y2 - a.y1;
  const len2 = dx * dx + dy * dy;
  if (!(len2 >= 1)) return null;
  const t = ((px - a.x1) * dx + (py - a.y1) * dy) / len2;
  const len = Math.sqrt(len2);
  const minT = tolerance / len;
  if (!(t > minT && t < 1 - minT)) return null;
  const proj = { x: a.x1 + t * dx, y: a.y1 + t * dy };
  if (!(Math.hypot(proj.x - px, proj.y - py) <= tolerance)) return null;
  return proj;
}

function addSplitPoint(splitPoints, entry, px, py, pad, tolerance) {
  const proj = interiorProjection(px, py, entry, pad);
  if (!proj) return;
  let list = splitPoints.get(entry.id);
  if (!list) {
    list = [];
    splitPoints.set(entry.id, list);
  }
  if (list.some(p => Math.hypot(p.x - proj.x, p.y - proj.y) <= tolerance)) return;
  list.push(proj);
}

function evaluatePair(splitPoints, a, b, pad, tolerance) {
  const cross = segmentCrossPoint(a, b);
  if (cross) {
    addSplitPoint(splitPoints, a, cross.x, cross.y, pad, tolerance);
    addSplitPoint(splitPoints, b, cross.x, cross.y, pad, tolerance);
  }
  // T-junctions: an endpoint of one member lying on the other.
  addSplitPoint(splitPoints, a, b.x1, b.y1, pad, tolerance);
  addSplitPoint(splitPoints, a, b.x2, b.y2, pad, tolerance);
  addSplitPoint(splitPoints, b, a.x1, a.y1, pad, tolerance);
  addSplitPoint(splitPoints, b, a.x2, a.y2, pad, tolerance);
}

function sortSplitPointsAlongSegment(entry, points) {
  const dx = entry.x2 - entry.x1;
  const dy = entry.y2 - entry.y1;
  const len2 = dx * dx + dy * dy;
  points.sort((p, q) => {
    const tp = ((p.x - entry.x1) * dx + (p.y - entry.y1) * dy) / len2;
    const tq = ((q.x - entry.x1) * dx + (q.y - entry.y1) * dy) / len2;
    return tp - tq;
  });
  return points;
}

function collectLevelPairsBruteForce(items) {
  const pairs = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      pairs.push([i, j]);
    }
  }
  return pairs;
}

function collectLevelPairsSweep(items, pad) {
  const boxes = items.map((entry, origIndex) => ({
    origIndex,
    minX: Math.min(entry.x1, entry.x2),
    maxX: Math.max(entry.x1, entry.x2),
    minY: Math.min(entry.y1, entry.y2),
    maxY: Math.max(entry.y1, entry.y2),
  }));
  boxes.sort((a, b) => (a.minX - b.minX) || (a.origIndex - b.origIndex));

  const pairs = [];
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    const maxXLimit = a.maxX + pad;
    const minYLimit = a.minY - pad;
    const maxYLimit = a.maxY + pad;
    for (let j = i + 1; j < boxes.length && boxes[j].minX <= maxXLimit; j++) {
      const b = boxes[j];
      if (b.maxY < minYLimit || b.minY > maxYLimit) continue;
      if (a.origIndex < b.origIndex) {
        pairs.push([a.origIndex, b.origIndex]);
      } else {
        pairs.push([b.origIndex, a.origIndex]);
      }
    }
  }
  // Restore the original (i, j) encounter order so near-duplicate dedup
  // matches the legacy all-pairs scan exactly.
  pairs.sort((p, q) => (p[0] - q[0]) || (p[1] - q[1]));
  return pairs;
}

/**
 * Plans interior intersection and T-junction split points for in-plane
 * segments `{ id, levelId, x1, y1, x2, y2 }` (caller must supply unique `id`
 * values; duplicate IDs after the first are ignored). Non-finite entries and
 * segments shorter than 1 mm are skipped. Extreme finite coordinates
 * (`|v| > 1e15`) fall back to a per-level brute-force scan.
 *
 * Returns `Map<id, Array<{ x, y }>>` containing only members that split, with
 * points ordered from start (x1, y1) toward end (x2, y2).
 */
export function planIntersectingMemberSplits(entries, tolerance = MEMBER_SPLIT_TOLERANCE_MM) {
  const tol = positiveNumber(tolerance, MEMBER_SPLIT_TOLERANCE_MM);
  const pad = Math.max(tol, 1);
  const byLevel = new Map();
  const entryById = new Map();

  for (const entry of entries || []) {
    if (!entry || entryById.has(entry.id)) continue;
    const hasFiniteCoords = [entry.x1, entry.y1, entry.x2, entry.y2].every(Number.isFinite);
    if (!hasFiniteCoords) continue;
    if (Math.hypot(entry.x2 - entry.x1, entry.y2 - entry.y1) < 1) continue;
    entryById.set(entry.id, entry);
    let list = byLevel.get(entry.levelId);
    if (!list) {
      list = [];
      byLevel.set(entry.levelId, list);
    }
    list.push(entry);
  }

  const splitPoints = new Map();
  for (const items of byLevel.values()) {
    if (items.length < 2) continue;
    const hasExtremeCoords = items.some(e =>
      ![e.x1, e.y1, e.x2, e.y2].every(v => Math.abs(v) <= 1e15)
    );
    const pairs = hasExtremeCoords
      ? collectLevelPairsBruteForce(items)
      : collectLevelPairsSweep(items, pad);
    for (const [i, j] of pairs) {
      evaluatePair(splitPoints, items[i], items[j], pad, tol);
    }
  }

  for (const [id, points] of splitPoints) {
    sortSplitPointsAlongSegment(entryById.get(id), points);
  }
  return splitPoints;
}
