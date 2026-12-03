import {createHash} from 'crypto';

/** Cosmetic normalization only. Never strip LLC, punctuation or guess aliases/ownership. */
export function carrierIdentity(value: unknown): {key: string; printedName: string} {
  if (typeof value !== 'string' || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) throw Error('invalid_carrier');
  const printedName = value.trim();
  const normalized = printedName.normalize('NFKC').toLocaleLowerCase('en-US').replace(/\s+/gu, ' ').trim();
  if (!normalized || ['n/a', 'unknown', 'not recorded', '-', '—'].includes(normalized)) throw Error('carrier_missing');
  return {key: createHash('sha256').update('wbp-carrier/v1/' + normalized).digest('hex'), printedName};
}

export function verifiedCarrierAccess(data: unknown, companyId: string): boolean {
  const v = data as {companyId?: unknown; verified?: unknown; enabled?: unknown} | undefined;
  return !!v && v.companyId === companyId && v.verified === true && v.enabled === true;
}
