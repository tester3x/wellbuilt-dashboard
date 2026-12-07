'use strict';
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) {
  throw new Error('Local Firestore emulator required; refusing production access');
}
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const { reserveDriverCommitment, commitmentDocumentId, planNextCommitment } = require('../lib/security/operational/driverCommitment');
const { decideProjectRevision, completedProjectBarrels } = require('../lib/security/operational/projectRevision');
const { decideDispatchRemoval, statusAfterClosedLoad } = require('../lib/security/operational/dispatchRemoval');
const { removalBlocksAccept } = require('../lib/security/operational/acceptDriverDispatch');

admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'demo-wbd-lifecycle' });
const fs = admin.firestore();

async function birth(companyId, driverId, dispatchId, source, staffBatchId) {
  return fs.runTransaction(async tx => {
    const ref = fs.collection('dispatches').doc(dispatchId);
    const snap = await tx.get(ref);
    if (snap.exists) return 'replay';
    const conflict = await reserveDriverCommitment(tx, fs, { companyId, driverId, dispatchId, source, staffBatchId });
    if (conflict) return `conflict:${conflict}`;
    tx.create(ref, { companyId, driverId, status: 'pending', ...(staffBatchId ? { staffBatchId } : {}) });
    return 'created';
  });
}

(async () => {
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const company = `emu_${suffix}`;
  const driver = `driver_${suffix}`;
  const raced = await Promise.all([
    birth(company, driver, `staff_${suffix}`, 'staff'),
    birth(company, driver, `self_${suffix}`, 'driver'),
  ]);
  assert.equal(raced.filter(result => result === 'created').length, 1, JSON.stringify(raced));
  assert.equal(raced.filter(result => result.startsWith('conflict:')).length, 1, JSON.stringify(raced));
  assert.equal(await birth(company, driver, raced[0] === 'created' ? `staff_${suffix}` : `self_${suffix}`,
    raced[0] === 'created' ? 'staff' : 'driver'), 'replay');
  assert.equal(await birth(`other_${company}`, driver, `other_${suffix}`, 'staff'), 'created');
  const jobs = await fs.collection('dispatches').where('driverId', '==', driver).get();
  assert.equal(jobs.docs.filter(doc => doc.data().companyId === company).length, 1);
  console.log('PASS emulator: near-simultaneous staff/driver, same-ID replay, company isolation');

  const guardRef = fs.collection('driver_commitments').doc(commitmentDocumentId(company, driver));
  async function queue(requestId, jobId, expectedRevision) {
    return fs.runTransaction(async tx => {
      const guard = await tx.get(guardRef);
      const current = await tx.get(fs.collection('dispatches').where('driverId', '==', driver));
      const data = guard.data() || {};
      const decided = planNextCommitment({ currentJobs: current.docs.map(doc => ({ id: doc.id, ...doc.data() })),
        existingNext: data.next || [], companyId: company, driverId: driver, requestId, jobId,
        revision: data.queueRevision || 0, expectedRevision });
      if (!decided.ok) return decided.reason;
      if (decided.result === 'queued') tx.update(guardRef, { next: decided.next, queueRevision: decided.revision });
      return decided.result;
    });
  }
  const queueRace = await Promise.all([queue('q1', 'project-1', 0), queue('q2', 'project-2', 0)]);
  assert.deepEqual([...queueRace].sort(), ['queued', 'stale_queue_revision']);
  assert.equal(await queue(queueRace[0] === 'queued' ? 'q1' : 'q2',
    queueRace[0] === 'queued' ? 'project-1' : 'project-2', 0), 'already_queued');
  const queueData = (await guardRef.get()).data();
  assert.equal(queueData.next.length, 1);
  console.log('PASS emulator: ordered-next contention and idempotent retry');

  const projectRef = fs.collection('projects').doc(`project_${suffix}`);
  await projectRef.create({ companyId: company, requiredBarrels: 2000, revision: 0 });
  await fs.collection('invoices').doc(`invoice_${suffix}`).create({ companyId: company,
    projectId: projectRef.id, status: 'closed', totalBBL: 600 });
  async function edit(requestId, target) {
    const eventRef = fs.collection('job_change_outbox').doc(`${requestId}_${suffix}`);
    return fs.runTransaction(async tx => {
      const event = await tx.get(eventRef);
      if (event.exists) return 'replay';
      const project = await tx.get(projectRef);
      const invoices = await tx.get(fs.collection('invoices').where('projectId', '==', projectRef.id));
      const decided = decideProjectRevision({ project: project.data(), companyId: company,
        expectedRevision: 0, patch: { requiredBarrels: target },
        hauledBbl: completedProjectBarrels(invoices.docs.map(doc => doc.data())) });
      if (!decided.ok) return decided.reason;
      tx.update(projectRef, { requiredBarrels: target, revision: decided.revision });
      tx.create(eventRef, { companyId: company, projectId: projectRef.id, revision: decided.revision,
        changes: decided.changes, remainingBbl: decided.remainingBbl });
      return 'revised';
    });
  }
  const editRace = await Promise.all([edit('edit1', 1000), edit('edit2', 1200)]);
  assert.deepEqual([...editRace].sort(), ['revised', 'stale_revision']);
  assert.equal(await edit(editRace[0] === 'revised' ? 'edit1' : 'edit2', editRace[0] === 'revised' ? 1000 : 1200), 'replay');
  assert.equal((await fs.collection('job_change_outbox').where('projectId', '==', projectRef.id).get()).size, 1);
  console.log('PASS emulator: competing revisions, one durable event, retry dedup');

  const liveRef = fs.collection('dispatches').doc(`removal_${suffix}`);
  await liveRef.create({ companyId: company, driverId: driver, status: 'in_progress', removalState: 'after_current_load', removalRevision: 1 });
  async function undo() {
    return fs.runTransaction(async tx => {
      const snap = await tx.get(liveRef), job = snap.data();
      const decided = decideDispatchRemoval({ status: job.status, removalState: job.removalState,
        revision: job.removalRevision, expectedRevision: 1, operationId: 'undo-1', hasOpenInvoice: true });
      if (!decided.ok) return decided.reason;
      tx.update(liveRef, { removalState: 'none', removalRevision: decided.nextRevision });
      return decided.result;
    });
  }
  async function close() {
    return fs.runTransaction(async tx => {
      const snap = await tx.get(liveRef), job = snap.data();
      if (job.status === 'completed') return 'replay';
      const boundary = statusAfterClosedLoad('pending', job.removalState);
      tx.update(liveRef, { status: boundary.status,
        ...(boundary.consumeRemoval ? { removalState: 'consumed' } : {}) });
      return boundary.status;
    });
  }
  const boundaryRace = await Promise.all([undo(), close()]);
  const finalBoundary = (await liveRef.get()).data();
  assert.ok(finalBoundary.status === 'completed' || finalBoundary.status === 'pending');
  assert.ok((finalBoundary.status === 'completed' && (boundaryRace.includes('boundary_already_passed') || boundaryRace.includes('terminal_dispatch')))
    || (finalBoundary.status === 'pending' && boundaryRace.includes('undone')), JSON.stringify(boundaryRace));
  console.log('PASS emulator: close versus undo serializes on one dispatch document');

  const acceptRef = fs.collection('dispatches').doc(`accept_removal_${suffix}`);
  await acceptRef.create({ companyId: company, driverId: driver, status: 'pending',
    removalState: 'after_current_load', invoiceDocId: 'closed_invoice', removalRevision: 1 });
  async function acceptNext() {
    return fs.runTransaction(async tx => {
      const snap = await tx.get(acceptRef);
      if (removalBlocksAccept(snap.data(), 'new_invoice')) return 'finishing_last_load';
      tx.update(acceptRef, { status: 'in_progress', invoiceDocId: 'new_invoice' });
      return 'accepted';
    });
  }
  async function undoBeforeAccept() {
    return fs.runTransaction(async tx => {
      const snap = await tx.get(acceptRef);
      if (snap.get('status') !== 'pending') return 'already_started';
      tx.update(acceptRef, { removalState: 'none', removalRevision: 2 });
      return 'undone';
    });
  }
  const acceptRace = await Promise.all([acceptNext(), undoBeforeAccept()]);
  const afterAcceptRace = (await acceptRef.get()).data();
  assert.ok(acceptRace[0] === 'finishing_last_load' || acceptRace[0] === 'accepted');
  assert.equal(afterAcceptRace.status === 'in_progress', acceptRace[0] === 'accepted');
  if (acceptRace[0] === 'accepted') assert.equal(afterAcceptRace.removalState, 'none');
  console.log('PASS emulator: next-load accept and removal undo serialize on one dispatch document');
  await admin.app().delete();
})().catch(async error => { console.error(error); await admin.app().delete(); process.exitCode = 1; });
