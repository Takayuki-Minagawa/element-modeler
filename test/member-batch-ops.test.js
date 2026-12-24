import test from 'node:test';
import assert from 'node:assert/strict';
import { AppState } from '../js/state.js';
import { History } from '../js/history.js';
import { executeModelCommand } from '../js/commands/model-command.js';
import { uiHarness } from './helpers/ui-harness.js';

function addBeam(state, x1, y1, x2, y2, options = {}) {
  const a = state.addNode(x1, y1);
  const b = state.addNode(x2, y2);
  return state.addMember(a.id, b.id, { type: 'beam', ...options });
}

test('updateMembersEndConditions updates ends, respects scope, and skips no-ops', () => {
  const state = new AppState();
  const history = new History(state);
  const b1 = addBeam(state, 0, 0, 3000, 0, {
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'pin', springSymbol: null },
  });
  const colNode = state.addNode(0, 0);
  const col = state.addMember(colNode.id, colNode.id, {
    type: 'column',
    topLevelId: 'L1',
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'pin', springSymbol: null },
  });

  // Update only endI on beams to rigid.
  let res = executeModelCommand(history, state, () =>
    state.updateMembersEndConditions([b1.id, col.id], {
      endI: { condition: 'rigid', springSymbol: null },
      memberType: 'beam',
    })
  );
  assert.equal(res.changed, true);
  assert.deepEqual(res.result, { updated: 1 });
  assert.deepEqual(state.getMember(b1.id).endI, { condition: 'rigid', springSymbol: null });
  assert.deepEqual(state.getMember(b1.id).endJ, { condition: 'pin', springSymbol: null });
  assert.deepEqual(state.getMember(col.id).endI, { condition: 'pin', springSymbol: null });

  // Undo and verify redo stack stays intact on a normalized no-op.
  history.undo();
  assert.deepEqual(state.getMember(b1.id).endI, { condition: 'pin', springSymbol: null });
  const rev = state.revision;
  res = executeModelCommand(history, state, () =>
    state.updateMembersEndConditions([b1.id, col.id], {
      endI: { condition: 'pin', springSymbol: null },
      endJ: { condition: 'pin', springSymbol: null },
    })
  );
  assert.equal(res.changed, false);
  assert.deepEqual(res.result, { updated: 0 });
  assert.equal(state.revision, rev);
  assert.equal(history.redoStack.length, 1);

  // Assign spring to both ends across all selected types.
  res = executeModelCommand(history, state, () =>
    state.updateMembersEndConditions([b1.id, col.id], {
      endI: { condition: 'spring', springSymbol: '_SP' },
      endJ: { condition: 'spring', springSymbol: '_SP' },
      memberType: 'all',
    })
  );
  assert.equal(res.changed, true);
  assert.deepEqual(res.result, { updated: 2 });
  assert.deepEqual(state.getMember(b1.id).endI, { condition: 'spring', springSymbol: '_SP' });
  assert.deepEqual(state.getMember(col.id).endJ, { condition: 'spring', springSymbol: '_SP' });
});

test('reverseMembers swaps connectivity, ends, and explicit3d Z while skipping columns and vbraces', () => {
  const state = new AppState();
  const history = new History(state);
  const beam = addBeam(state, 0, 0, 4000, 0, {
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'spring', springSymbol: '_SP' },
  });
  const origStart = beam.startNodeId;
  const origEnd = beam.endNodeId;

  const rafter = addBeam(state, 0, 2000, 4000, 2000, {
    geometryMode: 'explicit3d',
    startZ: 3000,
    endZ: 4200,
    endI: { condition: 'rigid', springSymbol: null },
    endJ: { condition: 'pin', springSymbol: null },
  });

  const hbraceStart = state.addNode(0, 0);
  const hbraceEnd = state.addNode(3000, 3000);
  const hbrace = state.addMember(hbraceStart.id, hbraceEnd.id, {
    type: 'hbrace',
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'rigid', springSymbol: null },
  });

  const colNode = state.addNode(6000, 0);
  const col = state.addMember(colNode.id, colNode.id, {
    type: 'column',
    topLevelId: 'L1',
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'rigid', springSymbol: null },
  });
  const vbA = state.addNode(6000, 0);
  const vbB = state.addNode(6000, 3000);
  const vbrace = state.addMember(vbA.id, vbB.id, {
    type: 'vbrace',
    topLevelId: 'L1',
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'rigid', springSymbol: null },
  });

  const res = executeModelCommand(history, state, () =>
    state.reverseMembers([beam.id, rafter.id, hbrace.id, col.id, vbrace.id])
  );
  assert.equal(res.changed, true);
  assert.deepEqual(res.result, { reversed: 3, skipped: 2 });

  const bAfter = state.getMember(beam.id);
  assert.equal(bAfter.startNodeId, origEnd);
  assert.equal(bAfter.endNodeId, origStart);
  assert.deepEqual(bAfter.endI, { condition: 'spring', springSymbol: '_SP' });
  assert.deepEqual(bAfter.endJ, { condition: 'pin', springSymbol: null });

  const rAfter = state.getMember(rafter.id);
  assert.equal(rAfter.startZ, 4200);
  assert.equal(rAfter.endZ, 3000);
  assert.deepEqual(rAfter.endI, { condition: 'pin', springSymbol: null });
  assert.deepEqual(rAfter.endJ, { condition: 'rigid', springSymbol: null });

  assert.equal(state.getMember(hbrace.id).startNodeId, hbraceEnd.id);
  assert.equal(state.getMember(col.id).endI.condition, 'pin');
  assert.equal(state.getMember(vbrace.id).startNodeId, vbA.id);

  // Double reverse restores exact original orientation.
  state.reverseMembers([beam.id, rafter.id]);
  assert.equal(state.getMember(beam.id).startNodeId, origStart);
  assert.equal(state.getMember(rafter.id).startZ, 3000);
  assert.equal(state.getMember(rafter.id).endZ, 4200);

  // Reversing only ineligible members is a no-op that preserves revision.
  history.undo();
  const rev = state.revision;
  const noop = executeModelCommand(history, state, () =>
    state.reverseMembers([col.id, vbrace.id])
  );
  assert.equal(noop.changed, false);
  assert.deepEqual(noop.result, { reversed: 0, skipped: 2 });
  assert.equal(state.revision, rev);
  assert.equal(history.redoStack.length, 1);
});

test('updateMembersEndConditions handles duplicate/missing IDs, empty options, and normalization', () => {
  const state = new AppState();
  const history = new History(state);
  const b1 = addBeam(state, 0, 0, 3000, 0, {
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'pin', springSymbol: null },
  });
  const rev0 = state.revision;

  assert.deepEqual(state.updateMembersEndConditions([b1.id]), { updated: 0 });
  assert.deepEqual(state.updateMembersEndConditions([b1.id, 'MISSING'], {
    endI: { condition: 'rigid', springSymbol: null },
    memberType: 'column',
  }), { updated: 0 });
  // Normalized pin with stray springSymbol is still a no-op.
  const noop = executeModelCommand(history, state, () =>
    state.updateMembersEndConditions([b1.id, b1.id, 'MISSING'], {
      endI: { condition: 'pin', springSymbol: '_SP' },
    })
  );
  assert.equal(noop.changed, false);
  assert.equal(state.revision, rev0);

  // Unknown springSymbol normalizes to the catalog default spring.
  const norm = executeModelCommand(history, state, () =>
    state.updateMembersEndConditions([b1.id, b1.id], {
      endI: { condition: 'spring', springSymbol: 'UNKNOWN_SP' },
    })
  );
  assert.equal(norm.changed, true);
  assert.deepEqual(norm.result, { updated: 1 });
  assert.deepEqual(state.getMember(b1.id).endI, { condition: 'spring', springSymbol: '_SP' });
});

test('reverseMembers deduplicates IDs, skips same-node beams, and reverses roofRole explicit3d beams', () => {
  const state = new AppState();
  const b1 = addBeam(state, 0, 0, 4000, 0, {
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'rigid', springSymbol: null },
  });
  const origStart = b1.startNodeId;
  const n = state.addNode(1000, 1000);
  const sameNodeBeam = state.addMember(n.id, n.id, { type: 'beam' });
  const roofBeam = addBeam(state, 0, 5000, 4000, 5000, {
    geometryMode: 'explicit3d',
    startZ: 2800,
    endZ: 4000,
    roofRole: 'slopeBeam',
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'rigid', springSymbol: null },
  });

  const res = state.reverseMembers([b1.id, b1.id, 'MISSING', sameNodeBeam.id, roofBeam.id]);
  assert.deepEqual(res, { reversed: 2, skipped: 1 });
  // Duplicate ID was NOT double-reversed back to its original direction.
  assert.notEqual(state.getMember(b1.id).startNodeId, origStart);
  assert.equal(state.getMember(roofBeam.id).startZ, 4000);
  assert.equal(state.getMember(roofBeam.id).endZ, 2800);
  assert.equal(state.getMember(roofBeam.id).endI.condition, 'rigid');
});

test('property panel wires batch end conditions, preserves scope across re-render, and handles reverse', context => {
  const { ui, state, history, get } = uiHarness(context);
  ui.callbacks.onPropertyChange = () => ui.updatePropertyPanel();
  const b1 = addBeam(state, 0, 0, 4000, 0, {
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'rigid', springSymbol: null },
  });
  const b2 = addBeam(state, 0, 3000, 4000, 3000, {
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'pin', springSymbol: null },
  });
  const colNode = state.addNode(4000, 0);
  const col = state.addMember(colNode.id, colNode.id, {
    type: 'column',
    topLevelId: 'L1',
    endI: { condition: 'pin', springSymbol: null },
    endJ: { condition: 'pin', springSymbol: null },
  });

  // Single beam reverse.
  const b1Start = b1.startNodeId;
  state.select('member', b1.id);
  ui.updatePropertyPanel();
  get('btn-reverse-member').click();
  assert.notEqual(state.getMember(b1.id).startNodeId, b1Start);
  assert.equal(state.getMember(b1.id).endI.condition, 'rigid');
  assert.equal(history.undoStack.length, 1);
  history.undo();
  assert.equal(state.getMember(b1.id).startNodeId, b1Start);

  // Single column does not expose reverse button.
  state.select('member', col.id);
  ui.updatePropertyPanel();
  assert.equal(get('btn-reverse-member'), null);

  // Multi-selection: apply button starts disabled when both ends are keep.
  state.selectMembers([b1.id, b2.id, col.id]);
  ui.updatePropertyPanel();
  assert.equal(get('btn-batch-reverse-members').disabled, false);
  assert.equal(get('btn-batch-apply-ends').disabled, true);
  get('btn-batch-apply-ends').click();
  assert.equal(history.undoStack.length, 0);
  assert.equal(history.redoStack.length, 1);

  // Rigid-Rigid quick preset scoped to beam keeps scope across re-render.
  get('batch-end-member-type').change('beam');
  get('btn-batch-ends-rigid').click();
  assert.equal(state.getMember(b1.id).endI.condition, 'rigid');
  assert.equal(state.getMember(b2.id).endJ.condition, 'rigid');
  assert.equal(state.getMember(col.id).endI.condition, 'pin');
  assert.equal(get('batch-end-member-type').value, 'beam');
  assert.equal(history.undoStack.length, 1);

  // Spring endI via dropdowns remains scoped to beam.
  get('batch-endi-condition').change('spring');
  assert.equal(get('btn-batch-apply-ends').disabled, false);
  assert.equal(get('batch-endi-spring').disabled, false);
  assert.equal(get('batch-endi-spring').hidden, false);
  get('batch-endi-spring').change('_SP');
  get('btn-batch-apply-ends').click();
  assert.deepEqual(state.getMember(b1.id).endI, { condition: 'spring', springSymbol: '_SP' });
  assert.deepEqual(state.getMember(b1.id).endJ, { condition: 'rigid', springSymbol: null });
  assert.equal(state.getMember(col.id).endI.condition, 'pin');
  assert.equal(history.undoStack.length, 2);

  // Pin-Pin preset across all selected members.
  get('batch-end-member-type').change('all');
  get('btn-batch-ends-pin').click();
  assert.equal(state.getMember(b1.id).endI.condition, 'pin');
  assert.equal(state.getMember(col.id).endI.condition, 'pin');
  assert.equal(history.undoStack.length, 3);

  // Batch reverse swaps only beams.
  get('btn-batch-reverse-members').click();
  assert.notEqual(state.getMember(b1.id).startNodeId, b1Start);
  assert.equal(history.undoStack.length, 4);

  // Column-only multi-selection disables batch reverse.
  const colNode2 = state.addNode(4000, 3000);
  const col2 = state.addMember(colNode2.id, colNode2.id, { type: 'column', topLevelId: 'L1' });
  state.selectMembers([col.id, col2.id]);
  ui.updatePropertyPanel();
  assert.equal(get('btn-batch-reverse-members').disabled, true);
});
