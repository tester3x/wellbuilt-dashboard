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
  assert.match(html, /Finishing Last Load/);
  assert.match(html, /aria-label="Undo removal for Alex"/);
  assert.match(html, /aria-label="Remove Blair"/);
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

test('repeated chat requests stack under the catalog name with one planning action per original request', () => {
  const request: BoardJob = {
    id: 'chat:one', title: 'Example Federal 6-1H', kind: 'production', chatWellKey: 'Example 6',
    chatRequesterId: 'driver-a', chatRequesterName: 'Alex', chatRequestedType: 'Production Water',
    chatRequestedLoads: 1, assignable: false,
  };
  const html = renderToStaticMarkup(createElement(DispatchMakeoverBoard, {
    drivers: [], active: [], loading: false, canAssign: true, onAssignRequest: async () => {},
    available: [
      request, { ...request, id: 'chat:two' },
      { ...request, id: 'chat:three', chatRequesterId: 'driver-b', chatRequesterName: 'Sam' },
      { ...request, id: 'chat:four', chatWellKey: undefined, title: 'Unresolved 6' },
    ],
    onAssign: async () => {}, onOpen: () => {}, onCreate: () => {},
  }));
  assert.equal((html.match(/<details /g) || []).length, 1);
  assert.match(html, /Example Federal 6-1H<\/strong> · 2 requests/);
  assert.equal((html.match(/>Plan assignment<\/button>/g) || []).length, 4);
  assert.match(html, /<button type="button" disabled="">Plan assignment<\/button>/);
});
