import { test, expect } from '@playwright/test';
import { AppState } from '../../js/state.js';
import { installOfflineRoutes } from './offline.mjs';

const errors = new WeakMap();
test.beforeEach(async ({ page, context, baseURL }) => {
  await installOfflineRoutes(context, baseURL);
  const messages = [];
  errors.set(page, messages);
  page.on('pageerror', error => messages.push(error.message));
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => Boolean(window._app))).toBe(true);
});
test.afterEach(async ({ page }) => expect(errors.get(page)).toEqual([]));

function buildFixture() {
  const state = new AppState();
  state.settings.gridSize = 1000;
  state.settings.showAxes = true;
  state.addAxis('x', 'X1', 2480);
  const a = state.addNode(0, 0);
  const b = state.addNode(5000, 0);
  const c = state.addNode(5000, 4000);
  // Horizontal beam midpoint (2500, 0) competes with axis X1=2480; vertical
  // beam connected at b lets us verify connected-member drag exclusion.
  state.addMember(a.id, b.id, { type: 'beam', levelId: 'L0' });
  state.addMember(b.id, c.id, { type: 'beam', levelId: 'L0' });
  return state.toJSON();
}

test('midpoint snap beats axis, clears cleanly on transitions, and excludes connected drag midpoints', async ({ page }) => {
  const model = buildFixture();
  await page.locator('#file-import').setInputFiles({
    name: 'midpoint.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(model)),
  });
  await expect(page.locator('.app-notice-success')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window._app.state.members.length)).toBe(2);

  await page.locator('[data-draw-tool="member"][data-draw-type="beam"]').click();

  const screenOf = (wx, wy) => page.evaluate(({ x, y }) => {
    const rect = document.getElementById('canvas-2d').getBoundingClientRect();
    const p = window._app.canvas2d.worldToScreen(x, y);
    return { x: rect.left + p.x, y: rect.top + p.y };
  }, { x: wx, y: wy });

  const midScreen = await screenOf(2500, 0);
  await page.mouse.move(midScreen.x, midScreen.y);
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator)).toMatchObject({
    x: 2500, y: 0, kind: 'midpoint',
  });

  // Toggling midpoint snap OFF clears the stationary midpoint indicator immediately.
  await page.locator('#toolbar details.input-aids:not(#coordinate-input) summary').click();
  await page.locator('#chk-snap-midpoint').uncheck();
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator)).toBeNull();

  // Moving at the same spot now snaps to axis X1=2480.
  await page.mouse.move(midScreen.x + 1, midScreen.y);
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator)).toMatchObject({
    x: 2480, y: 0, kind: 'axis',
  });

  // Re-enable midpoint snap and start a beam at the exact midpoint (2500, 0).
  await page.locator('#chk-snap-midpoint').check();
  await page.mouse.move(midScreen.x, midScreen.y);
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator?.kind)).toBe('midpoint');
  await page.mouse.click(midScreen.x, midScreen.y);

  // Space clears indicator; Escape cancels draft and clears indicator.
  await page.keyboard.down('Space');
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator)).toBeNull();
  await page.keyboard.up('Space');
  await page.mouse.move(midScreen.x, midScreen.y);
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator?.kind)).toBe('midpoint');
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator)).toBeNull();

  // Master snap OFF clears indicator immediately.
  await page.mouse.move(midScreen.x, midScreen.y);
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator?.kind)).toBe('midpoint');
  await page.locator('#chk-snap').uncheck();
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator)).toBeNull();
  await page.locator('#chk-snap').check();

  // Place a beam starting at (2500, 0) -> (2500, 3000).
  await page.mouse.move(midScreen.x, midScreen.y);
  await page.mouse.click(midScreen.x, midScreen.y);
  const endScreen = await screenOf(2500, 3000);
  await page.mouse.click(endScreen.x, endScreen.y);
  await expect.poll(() => page.evaluate(() => window._app.state.members.length)).toBe(3);
  const newStart = await page.evaluate(() => {
    const m = window._app.state.members[2];
    const n = window._app.state.getNode(m.startNodeId);
    return { x: n.x, y: n.y };
  });
  expect(newStart).toEqual({ x: 2500, y: 0 });

  // Actual pointer drag of beam 0 toward (2500, 500) finishes cleanly and clears snapIndicator.
  await page.locator('[data-draw-tool="select"]').click();
  const dragFrom = await screenOf(2500, 0);
  const dragTo = await screenOf(2500, 500);
  await page.mouse.move(dragFrom.x, dragFrom.y);
  await page.mouse.down();
  await page.mouse.move(dragTo.x, dragTo.y, { steps: 3 });
  const dragSnapKind = await page.evaluate(() => window._app.canvas2d.snapIndicator?.kind);
  expect(dragSnapKind).not.toBe('midpoint');
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator)).toBeNull();

  // Leaving canvas in a draw tool clears the indicator.
  await page.locator('[data-draw-tool="member"][data-draw-type="beam"]').click();
  await page.mouse.move(midScreen.x, midScreen.y);
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator?.kind)).toBe('midpoint');
  await page.mouse.move(5, 5);
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator)).toBeNull();
});
