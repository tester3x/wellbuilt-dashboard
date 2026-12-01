import {sharedPullApplies} from '../sharedPullAccounting';
import * as functions from 'firebase-functions/v1';
import * as admin from 'firebase-admin';
import {inferOutsideWithdrawal, OUTSIDE_WITHDRAWAL_WELLS} from './outsideWithdrawals';

/** Event driven, prospective, separate ledger. Never writes packets, wells,
 * outgoing projections, production, performance, tickets, or canonical jobs. */
export const recordOutsideHaulerWithdrawal = functions.runWith({failurePolicy: true})
  .database.ref('packets/processed/{packetId}').onCreate(async (snapshot, context) => {
    const current = snapshot.val(), well = current?.wellName;
    if (!OUTSIDE_WITHDRAWAL_WELLS.includes(well)) return;
    const db = admin.database();
    const policy = (await db.ref(`outside_withdrawal_policies/${well}`).once('value')).val();
    if (policy?.enabled !== true || Date.parse(current.dateTimeUTC) < Date.parse(policy.enabledAt)) return;
    const config=(await db.ref(`well_config/${well}`).once('value')).val()||{};
    if(sharedPullApplies(well,config,current.dateTimeUTC))return;
    const history = (await db.ref('packets/processed').orderByChild('wellName').equalTo(well).once('value')).val() || {};
    // Exclude future packets if deliveries overlap; deterministic exact ID.
    const candidate = inferOutsideWithdrawal({...history, [context.params.packetId]: current}, context.params.packetId, policy);
    if (!candidate) return;
    // Transaction is retry safe; duplicate trigger delivery cannot append again.
    await db.ref(`outside_hauler_withdrawals/${well}/${candidate.identity}`).transaction(existing => existing || candidate);
  });
