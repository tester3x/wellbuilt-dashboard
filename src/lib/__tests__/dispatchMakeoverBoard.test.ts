import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
