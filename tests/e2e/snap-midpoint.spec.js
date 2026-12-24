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
  const a = state.addNode(0, 0);
  const b = state.addNode(5000, 0);
  state.addMember(a.id, b.id, { type: 'beam', levelId: 'L0' });
  return state.toJSON();
}

test('midpoint snap indicator activates over beam midpoint, respects toggle, and clears on leave', async ({ page }) => {
  const model = buildFixture();
  await page.locator('#file-import').setInputFiles({
    name: 'midpoint.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(model)),
  });
  await expect(page.locator('.app-notice-success')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window._app.state.members.length)).toBe(1);

  await page.locator('[data-draw-tool="member"][data-draw-type="beam"]').click();
  await page.evaluate(() => {
    window._app.state.settings.showAxes = false;
    window._app.update();
  });

  // Compute screen coordinates of beam midpoint (2500, 0) (off the 1000mm grid).
  const midScreen = await page.evaluate(() => {
    const rect = document.getElementById('canvas-2d').getBoundingClientRect();
    const p = window._app.canvas2d.worldToScreen(2500, 0);
    return { x: rect.left + p.x, y: rect.top + p.y };
  });

  await page.mouse.move(midScreen.x, midScreen.y);
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator)).toMatchObject({
    x: 2500, y: 0, kind: 'midpoint',
  });

  // Toggle midpoint snap off inside Input aids: should fall back to grid.
  await page.locator('#toolbar details.input-aids:not(#coordinate-input) summary').click();
  await page.locator('#chk-snap-midpoint').uncheck();
  await page.mouse.move(midScreen.x + 1, midScreen.y);
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator?.kind)).toBe('grid');

  // Re-enable midpoint snap and start a beam at the exact midpoint (2500, 0).
  await page.locator('#chk-snap-midpoint').check();
  await page.mouse.move(midScreen.x, midScreen.y);
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator?.kind)).toBe('midpoint');
  await page.mouse.click(midScreen.x, midScreen.y);

  const endScreen = await page.evaluate(() => {
    const rect = document.getElementById('canvas-2d').getBoundingClientRect();
    const p = window._app.canvas2d.worldToScreen(2500, 3000);
    return { x: rect.left + p.x, y: rect.top + p.y };
  });
  await page.mouse.click(endScreen.x, endScreen.y);
  await expect.poll(() => page.evaluate(() => window._app.state.members.length)).toBe(2);

  const newStart = await page.evaluate(() => {
    const m = window._app.state.members[1];
    const n = window._app.state.getNode(m.startNodeId);
    return { x: n.x, y: n.y };
  });
  expect(newStart).toEqual({ x: 2500, y: 0 });

  // Leaving canvas clears the snap indicator.
  await page.mouse.move(5, 5);
  await expect.poll(() => page.evaluate(() => window._app.canvas2d.snapIndicator)).toBeNull();
});
