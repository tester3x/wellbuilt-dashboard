type ScheduledJob = { id?: string; status?: string; scheduledAt?: string; estimatedEndAt?: string; ongoing?: boolean;
  externalDriverId?: string; wbDriverId?: string; drivers?: { key: string }[] };

export function assignedDriverKeys(job: ScheduledJob): string[] {
  if (Array.isArray(job.drivers)) return job.drivers.map(driver => driver.key);
  return job.externalDriverId ? [`outside:${job.externalDriverId}`] : job.wbDriverId ? [`wellbuilt:${job.wbDriverId}`] : [];
}

/** Only work in progress reserves a driver; pending assignments remain movable. */
export function hasDriverAssignmentConflict(target: ScheduledJob, driverKey: string, jobs: ScheduledJob[], _now = Date.now()): boolean {
  return jobs.some(job => {
    return job.id !== target.id && job.status === 'in_progress' && assignedDriverKeys(job).includes(driverKey);
  });
}
