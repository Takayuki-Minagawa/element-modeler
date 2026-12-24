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
  const a = state.addNode(0, 0), b = state.addNode(4000, 0);
  const c = state.addNode(0, 3000), d = state.addNode(4000, 3000);
  const b1 = state.addMember(a.id, b.id, {
    type: 'beam',
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'rigid', springSymbol: null },
  }).id;
  const b2 = state.addMember(c.id, d.id, {
    type: 'beam',
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'pin', springSymbol: null },
  }).id;
  const col = state.addMember(b.id, b.id, {
    type: 'column',
    topLevelId: 'L1',
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'pin', springSymbol: null },
  }).id;
  return { model: state.toJSON(), ids: { b1, b2, col }, nodes: { a: a.id, b: b.id, c: c.id, d: d.id } };
}

async function loadFixture(page, model) {
  await page.locator('#file-import').setInputFiles({
    name: 'batch-ops.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(model)),
  });
  await expect(page.locator('.app-notice-success')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window._app.state.members.length)).toBe(model.members.length);
}

test('batch end conditions and reverse direction work with undo/redo', async ({ page }) => {
  const { model, ids, nodes } = buildFixture();
  await loadFixture(page, model);

  // Multi-select b1, b2 and column.
  await page.evaluate(selectedIds => {
    window._app.state.selectMembers(selectedIds);
    window._app.update();
  }, [ids.b1, ids.b2, ids.col]);

  // Initial state: spring selector hidden & disabled, apply button disabled while keep/keep.
  await expect(page.locator('#batch-endi-spring')).toBeHidden();
  await expect(page.locator('#batch-endi-spring')).toBeDisabled();
  await expect(page.locator('#btn-batch-apply-ends')).toBeDisabled();

  // Apply Rigid-Rigid preset scoped to beam. Scope must persist across re-render.
  await page.locator('#batch-end-member-type').selectOption('beam');
  await page.locator('#btn-batch-ends-rigid').click();
  await expect.poll(() => page.evaluate(({ b1, b2, col }) => {
    const s = window._app.state;
    return [
      s.getMember(b1).endI.condition,
      s.getMember(b2).endJ.condition,
      s.getMember(col).endI.condition,
    ];
  }, ids)).toEqual(['rigid', 'rigid', 'pin']);
  await expect(page.locator('#batch-end-member-type')).toHaveValue('beam');

  // Apply spring on endI for beams only; column must remain pin.
  await page.locator('#batch-endi-condition').selectOption('spring');
  await expect(page.locator('#batch-endi-spring')).toBeEnabled();
  await expect(page.locator('#batch-endi-spring')).toBeVisible();
  await expect(page.locator('#btn-batch-apply-ends')).toBeEnabled();
  await page.locator('#btn-batch-apply-ends').click();
  await expect.poll(() => page.evaluate(({ b1, b2, col }) => {
    const s = window._app.state;
    return [s.getMember(b1).endI, s.getMember(b2).endI, s.getMember(col).endI];
  }, ids)).toEqual([
    { condition: 'spring', springSymbol: '_SP' },
    { condition: 'spring', springSymbol: '_SP' },
    { condition: 'pin', springSymbol: null },
  ]);

  // Batch reverse swaps I/J on beams and skips column.
  await page.locator('#btn-batch-reverse-members').click();
  await expect.poll(() => page.evaluate(({ b1, b2, col }) => {
    const s = window._app.state;
    return [
      s.getMember(b1).startNodeId,
      s.getMember(b1).endI.condition,
      s.getMember(b1).endJ.condition,
      s.getMember(b2).startNodeId,
      s.getMember(col).endI.condition,
    ];
  }, ids)).toEqual([nodes.b, 'rigid', 'spring', nodes.d, 'pin']);

  // Undo and redo both work cleanly.
  await page.evaluate(() => { window._app.history.undo(); window._app.update(); });
  await expect.poll(() => page.evaluate(b1 => window._app.state.getMember(b1).startNodeId, ids.b1)).toBe(nodes.a);
  await page.evaluate(() => { window._app.history.redo(); window._app.update(); });
  await expect.poll(() => page.evaluate(b1 => window._app.state.getMember(b1).startNodeId, ids.b1)).toBe(nodes.b);
  await page.evaluate(() => { window._app.history.undo(); window._app.update(); });
  await expect.poll(() => page.evaluate(b1 => window._app.state.getMember(b1).startNodeId, ids.b1)).toBe(nodes.a);

  // Single-member reverse flips back.
  await page.evaluate(b1 => { window._app.state.select('member', b1); window._app.update(); }, ids.b1);
  await page.locator('#btn-reverse-member').click();
  await expect.poll(() => page.evaluate(b1 => {
    const m = window._app.state.getMember(b1);
    return [m.startNodeId, m.endI.condition, m.endJ.condition];
  }, ids.b1)).toEqual([nodes.b, 'rigid', 'spring']);
});
