import type { IndependentJob } from './independentDispatchJobs';

export type DriverAvailability = { available: boolean; label: string };

export function driverAvailability(target: IndependentJob, driverKey: string, jobs: IndependentJob[], active: boolean, _now = Date.now()): DriverAvailability {
  if (!active) return { available: false, label: 'Inactive' };
  const otherJobs = jobs.filter(job => job.id !== target.id && ['assigned', 'in_progress'].includes(job.status)
    && (Array.isArray(job.drivers) ? job.drivers.some(driver => driver.key === driverKey)
      : driverKey.startsWith('outside:') ? job.externalDriverId === driverKey.slice(8) : job.wbDriverId === driverKey.slice(10)));
  for (const job of otherJobs) {
    if (job.status === 'assigned') continue;
    return { available: false, label: `In progress · ${job.title}` };
  }
  return { available: true, label: otherJobs.some(job => job.status === 'assigned')
    ? 'Assigned elsewhere · selectable until work starts' : 'Available' };
}
