import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { resolveBoardChatWell, type BoardJob } from '../dispatchMakeover';
import { DispatchMakeoverBoard } from '../../components/DispatchMakeoverBoard';

test('one active project card shows crew removal, undo and coverage without duplicate job cards', () => {
  const html = renderToStaticMarkup(createElement(DispatchMakeoverBoard, {
    drivers: [], available: [], loading: false, canAssign: false, canManageCrew: true,
    active: [
      { id: 'dispatch:a', groupId: 'project:p', title: 'Project', kind: 'project', needsDriver: true, requestedDrivers: 2,
        crewMembers: [{ dispatchId: 'a', name: 'Alex', removable: true, removalRevision: 1,
          removalState: 'after_current_load' }] },
      { id: 'dispatch:b', groupId: 'project:p', title: 'Project', kind: 'project',
        crewMembers: [{ dispatchId: 'b', name: 'Blair', removable: true, removalRevision: 0 }] },
    ],
    onAssign: async () => {}, onCrewToggle: async () => {}, onOpen: () => {},
    onCreate: () => {}, onCompleted: () => {},
  }));
  assert.equal((html.match(/class="dispatch-makeover-card active-card"/g) || []).length, 1);
  assert.match(html, /Finishing last load/);
  assert.match(html, /aria-label="Undo removal for Alex"/);
  assert.match(html, /aria-label="Remove after current load for Blair"/);
  assert.match(html, /Needs driver \/ replacement/);
  assert.match(html, /2 assigned \/ 2 requested drivers/);
});

test('driver cards expose keyboard-operable selection without Assign work buttons', () => {
  const html = renderToStaticMarkup(createElement(DispatchMakeoverBoard, {
    drivers: [{ key: 'a', name: 'Alex', eligible: true, onShift: true, activeJobs: 0, queuedJobs: 0 }],
    available: [], active: [], loading: false, canAssign: true,
    onAssign: async () => {}, onOpen: () => {}, onCreate: () => {}, onCompleted: () => {},
  }));
  assert.match(html, /aria-label="Select Alex"/);
  assert.match(html, /aria-pressed="false"/);
  assert.doesNotMatch(html, /Assign work/);
});

test('catalog short and full well names resolve to the same identity, including marked-down wells', () => {
  const well = { wellName: 'Example 6', ndicName: 'Example Federal 6-1H', isDown: true };
  assert.equal(resolveBoardChatWell(' example  6 ', [well]), well);
  assert.equal(resolveBoardChatWell('Example Federal 6-1H', [well]), well);
  assert.equal(resolveBoardChatWell('Example 6', [well, { ...well, ndicName: 'Different 6-1H' }]), undefined);
  assert.equal(resolveBoardChatWell('Example', [well]), undefined);
});

test('repeated chat requests display one full card and preserve the selected quantity', () => {
  const request: BoardJob = {
    id: 'chat:one', title: 'Example Federal 6-1H', kind: 'production', chatWellKey: 'Example 6',
    chatRequesterId: 'driver-a', chatRequesterName: 'Alex', chatRequestedType: 'Production Water',
    chatRequestedLoads: 1, chatRequestedAt: 1782000000000, subtitle: 'Requested 1 load',
    wellFacts: {route: 'Example route', availableLoads: null, pullableBarrels: null, measuredLevel: 'Unavailable',
      measuredAge: 'time unavailable', measuredAtMs: null, measurementStale: false, estimatedLevel: null,
      estimatedAtMs: null, readyAge: null, readyThreshold: 'Unavailable', trend: 'Well marked down',
      tankCount: 2, nearFull: false, planningLoadBbls: 140},
    chatWellDown: true, assignable: false,
  };
  const html = renderToStaticMarkup(createElement(DispatchMakeoverBoard, {
    drivers: [], active: [], loading: false, canAssign: true, onAssignRequest: async () => {},
    available: [
      request, { ...request, id: 'chat:two', chatRequestedAt: 1781000000000, chatRequestedLoads: 2, subtitle: 'Requested 2 loads' },
      { ...request, id: 'chat:three', chatRequesterId: 'driver-b', chatRequesterName: 'Sam' },
      { ...request, id: 'chat:four', chatWellKey: undefined, title: 'Unresolved 6' },
    ],
    onAssign: async () => {}, onOpen: () => {}, onCreate: () => {},
  }));
  assert.doesNotMatch(html, /<details |Requested 2 loads|Requested Jun/);
  assert.match(html, /Example Federal 6-1H/);
  assert.match(html, /data-kind="status"><strong>Marked down/);
  assert.doesNotMatch(html, /Inflow projection unavailable|Current estimate unavailable|Ready time unknown/);
  assert.match(html, /Tanks: 2/);
  assert.equal((html.match(/<span>Review<\/span><\/button>/g) || []).length, 3);
  assert.doesNotMatch(html, /Assign to /);
});

test('an active driver can be selected for additional PW with an overlap notice', () => {
  const html = renderToStaticMarkup(createElement(DispatchMakeoverBoard, {
    drivers: [{ key: 'a', name: 'Alex', eligible: true, onShift: true, activeJobs: 1, queuedJobs: 0 }],
    active: [], loading: false, canAssign: true,
    available: [{
      id: 'chat:another', title: 'Example Federal 6-1H', kind: 'production',
      chatRequesterId: 'driver-a', chatRequesterName: 'Alex', chatRequestedType: 'Production Water',
      chatRequestedLoads: 1, subtitle: 'Requested 1 load',
    }],
    getRequestAssignment: () => ({
      driverName: 'Alex', maxLoads: 20, overlapWarning: 'Existing PW work: Alex. Check for overlapping loads.',
    }),
    onDirectAssignRequest: async () => {}, onAssign: async () => {}, onOpen: () => {},
    onCreate: () => {}, onCompleted: () => {},
  }));
  assert.match(html, /aria-label="Select Alex"(?! disabled)/);
  assert.match(html, /Existing PW work: Alex. Check for overlapping loads./);
  assert.match(html, /Assign to Alex/);
});
