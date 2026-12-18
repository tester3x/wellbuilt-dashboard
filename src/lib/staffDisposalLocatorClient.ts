'use client';

import { httpsCallable } from 'firebase/functions';
import { getFirebaseAuth, getFirebaseFunctions } from './firebase';

export async function staffDisposalLocator(data: Record<string, unknown>) {
  const auth = getFirebaseAuth();
  const owner = auth.currentUser;
  if (!owner) throw new Error('Sign in to manage disposal approvals.');
  const response = await httpsCallable(getFirebaseFunctions(), 'staffDisposalLocator')(data);
  if (auth.currentUser !== owner) throw new Error('Dispatch account changed.');
  return response.data;
}
