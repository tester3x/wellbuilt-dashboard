'use client';

import { useState } from 'react';
import type { NdicWell } from '@/lib/firestoreWells';
import { BuilderAutocomplete } from './BuilderAutocomplete';
import { CatalogSearchResult } from './LocationSearchResult';

export function AvailableDropoffEditor({ value, findOptions, onChange }: {
  value?: string;
  findOptions: (query: string) => NdicWell[];
  onChange: (location: NdicWell | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState('');

  return <div className="available-dropoff">
    <span>Drop-off</span>
    {editing ? <>
      <div className="available-dropoff-search">
        <BuilderAutocomplete
          ariaLabel="Search drop-off" autoFocus value={query} onValueChange={setQuery} minChars={2}
          items={findOptions(query)} getItemKey={(row, index) => row.catalogId || row.api_no || `${row.well_name}-${index}`}
          renderItem={row => <CatalogSearchResult row={row} />}
          onSelect={row => { onChange(row); setEditing(false); }}
          placeholder="Search destinations…" inputClassName="available-dropoff-input"
          listClassName="available-dropoff-options wb-option-list overflow-y-auto max-h-40"
          optionClassName="wb-option-row px-2" />
      </div>
      {value && <button type="button" aria-label="Remove drop-off" onClick={() => { onChange(null); setEditing(false); }}>Clear</button>}
      <button type="button" aria-label="Cancel drop-off edit" onClick={() => setEditing(false)}>Cancel</button>
    </> : <>
      <strong title={value}>{value || 'Not set'}</strong>
      <button type="button" aria-label={value ? 'Edit drop-off' : 'Set drop-off'} onClick={() => { setQuery(value || ''); setEditing(true); }}>
        <span aria-hidden="true">✎</span>
      </button>
    </>}
  </div>;
}
