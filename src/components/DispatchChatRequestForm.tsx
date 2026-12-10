'use client';

import { useRef, useState } from 'react';
import type { BoardJob } from '@/lib/dispatchMakeover';

export function DispatchChatRequestForm({ request, serviceTypes, disabled, selection, onSelectionChange, onProduction, onService }: {
  request: BoardJob;
  serviceTypes: string[];
  disabled: boolean;
  selection: string;
  onSelectionChange: (value: string) => void;
  onProduction: () => Promise<void>;
  onService: (serviceType: string) => Promise<void>;
}) {
  const requestedService = request.chatRequestedServiceType;
  const jobType = requestedService || selection;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const serviceOptions = requestedService ? [requestedService]
    : request.chatRequestedLoads === 1 ? serviceTypes : [];

  return <form className="dispatch-inline-request" aria-label="Driver request job form" onSubmit={async event => {
    event.preventDefault();
    if (disabled || inFlight.current || !jobType) return;
    inFlight.current = true;
    setPending(true);
    setError('');
    try {
      if (jobType === 'pw' && request.chatRequestedType == null) await onProduction();
      else if (serviceOptions.includes(jobType)) await onService(jobType);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Assignment could not be confirmed.');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }}>
    {!requestedService && <label>
      Job type <span aria-hidden="true">*</span>
      <select required value={jobType} disabled={disabled || pending}
        onChange={event => onSelectionChange(event.target.value)}>
        <option value="">Choose job type</option>
        {request.chatRequestedType == null && <option value="pw">Production Water</option>}
        {serviceOptions.map(type => <option key={type} value={type}>{type === 'Production Water' ? 'Production Water (hr)' : type}</option>)}
      </select>
    </label>}
    <button type="submit" className="dispatch-request-submit" disabled={disabled || pending || !jobType}>
      {pending ? 'Sending…' : requestedService ? `Dispatch ${requestedService}` : 'Dispatch'}
    </button>
    {error && <span role="alert">{error}</span>}
  </form>;
}
