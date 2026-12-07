type Time = { isEqual(other: unknown): boolean };
type RevisionSnapshot = { createTime?: Time; updateTime?: Time };

/** A submit receipt is server-only. Governed edits update it with the ticket
 * in one WB-T transaction; a direct ticket write leaves revisions unequal. */
export function hasGovernedTicketRevision(
  ticket: RevisionSnapshot, proof: RevisionSnapshot,
  proofData: { correctionVersion?: unknown },
): boolean {
  if (!ticket.createTime || !proof.createTime ||
      !ticket.createTime.isEqual(proof.createTime) || !ticket.updateTime) return false;
  if (ticket.createTime.isEqual(ticket.updateTime)) return true;
  return proofData.correctionVersion === 1 && !!proof.updateTime &&
    ticket.updateTime.isEqual(proof.updateTime);
}
