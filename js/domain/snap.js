// Pure 2D snap target selection. No AppState, UI, or DOM imports.

export function snapToGrid(x, y, gridSize) {
  return {
    x: Math.round(x / gridSize) * gridSize,
    y: Math.round(y / gridSize) * gridSize,
  };
}

/**
 * Finds the nearest midpoint among `{ id, x1, y1, x2, y2 }` segments strictly
 * within `tolerance` of `(worldX, worldY)`. Zero-length segments (< 1 mm) are
 * ignored.
 */
export function findNearestMidpoint(worldX, worldY, segments, tolerance) {
  if (!(tolerance > 0) || !Array.isArray(segments)) return null;
  let best = null;
  let bestDist = tolerance;
  for (const seg of segments) {
    if (!seg) continue;
    const dx = seg.x2 - seg.x1;
    const dy = seg.y2 - seg.y1;
    const len = Math.hypot(dx, dy);
    if (!Number.isFinite(len) || len < 1) continue;
    const mx = (seg.x1 + seg.x2) / 2;
    const my = (seg.y1 + seg.y2) / 2;
    const dist = Math.hypot(mx - worldX, my - worldY);
    if (dist < bestDist) {
      bestDist = dist;
      best = { x: mx, y: my, memberId: seg.id };
    }
  }
  return best;
}

/**
 * Resolves the active snap point with priority:
 * Node > Midpoint > Axis > Grid (or free coordinates when `snap` is false).
 */
export function resolveSnapPoint({
  x,
  y,
  snap,
  gridSize,
  nodeHit = null,
  midpointHit = null,
  axisX = null,
  axisY = null,
}) {
  if (!snap) return { x, y, kind: 'free' };
  if (nodeHit) {
    return { x: nodeHit.x, y: nodeHit.y, kind: 'node', nodeId: nodeHit.nodeId };
  }
  if (midpointHit) {
    return { x: midpointHit.x, y: midpointHit.y, kind: 'midpoint', memberId: midpointHit.memberId };
  }
  const grid = snapToGrid(x, y, gridSize);
  const hasAxisX = axisX !== null && axisX !== undefined;
  const hasAxisY = axisY !== null && axisY !== undefined;
  if (hasAxisX || hasAxisY) {
    return {
      x: hasAxisX ? axisX : grid.x,
      y: hasAxisY ? axisY : grid.y,
      kind: 'axis',
    };
  }
  return { x: grid.x, y: grid.y, kind: 'grid' };
}
