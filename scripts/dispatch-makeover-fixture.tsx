import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DispatchMakeoverBoard } from '../src/components/DispatchMakeoverBoard';
import { projectActiveBoardDispatches, type BoardDriver, type BoardJob } from '../src/lib/dispatchMakeover';

const initialDrivers: BoardDriver[] = [
  { key: 'busy', name: 'Alex Morgan', eligible: true, onShift: true, activeJobs: 1, queuedJobs: 0, currentWork: 'GABRIEL 1-36', nextAvailableAt: Date.now() + 50 * 60000 },
  { key: 'free', name: 'Jordan Lee', eligible: true, onShift: true, activeJobs: 0, queuedJobs: 0 },
  { key: 'extra', name: 'Taylor Reed', eligible: true, onShift: true, activeJobs: 0, queuedJobs: 0 },
  { key: 'crew', name: 'Casey Doe', eligible: true, onShift: true, activeJobs: 1, queuedJobs: 0, currentWork: 'Field campaign' },
  { key: 'crew2', name: 'Sam Rivera', eligible: true, onShift: true, activeJobs: 1, queuedJobs: 0, currentWork: 'Field campaign' },
  { key: 'off', name: 'Riley Smith', eligible: false, onShift: false, activeJobs: 0, queuedJobs: 0 },
  { key: 'driver-birth', name: 'Mara Driver', eligible: true, onShift: true, activeJobs: 1, queuedJobs: 0, currentWork: 'North Pad' },
];
const initialAvailable: BoardJob[] = [
  { id: 'well:ICEMAN', title: 'ICEMAN FED CTB', kind: 'production', subtitle: 'Route 4 · PULL NOW', priority: 1 },
  { id: 'well:ATLAS', title: 'ATLAS 1-16-21H', kind: 'production', subtitle: 'Route 2 · PULL NOW', priority: 2 },
];
const initialActive: BoardJob[] = [
  { id: 'dispatch:service', title: 'Rig cleanout', kind: 'service', subtitle: 'North pad → disposal', status: 'In progress', driver: 'Alex Morgan', loads: 2 },
  { id: 'dispatch:project-one', groupId: 'project:field', title: 'Field campaign', kind: 'project', subtitle: 'Three-day project', status: 'Assigned · waiting', driver: 'Casey Doe', loads: 2 },
  { id: 'dispatch:project-two', groupId: 'project:field', title: 'Field campaign', kind: 'project', subtitle: 'Three-day project', status: 'Assigned · waiting', driver: 'Sam Rivera', loads: 3 },
  ...projectActiveBoardDispatches([{
    id: 'driver-made', companyId: 'company', driverId: 'driver-birth', driverName: 'login-alias',
    source: 'driver', status: 'in_progress', jobType: 'service', wellName: 'North Pad',
    serviceType: 'Hot Oiler', invoiceDocId: 'ticket-1', loadCount: 2, loadsCompleted: 1,
  }], [], [{ key: 'driver-birth', driverId: 'driver-birth', companyId: 'company', displayName: 'Mara Driver' }]),
];
function Fixture() {
  const [drivers, setDrivers] = useState(initialDrivers);
  const [available, setAvailable] = useState(initialAvailable);
  const [active, setActive] = useState(initialActive);
  return <DispatchMakeoverBoard drivers={drivers} available={available} active={active} loading={false} canAssign
    onAssign={async (id, driverKey, loads) => {
      const job = available.find(row => row.id === id)!;
      setAvailable(previous => previous.filter(row => row.id !== id));
      setActive(previous => [{ ...job, id: `dispatch:${id}`, status: 'Assigned · waiting', driver: drivers.find(row => row.key === driverKey)?.name, loads }, ...previous]);
      setDrivers(previous => previous.map(row => row.key === driverKey ? { ...row, activeJobs: 1, currentWork: job.title } : row));
    }}
    onAssignActive={async (id, driverKey, loads) => {
      const job = active.find(row => row.groupId === id || row.id === id)!;
      const name = drivers.find(row => row.key === driverKey)!.name;
      setActive(previous => [...previous, { ...job, id: `dispatch:added-${driverKey}`, groupId: id,
        driver: name, crewMembers: [{ dispatchId: `added-${driverKey}`, driverKey, name, removable: false }], loads }]);
      setDrivers(previous => previous.map(row => row.key === driverKey ? { ...row, activeJobs: 1, currentWork: job.title } : row));
    }}
    onOpen={() => {}} onCreate={() => {}} onCompleted={() => {}} />;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
