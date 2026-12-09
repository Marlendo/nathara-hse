/**
 * Anti-replay state (in-memory, TTL 60 dtk). Satu code = SATU POST edge.
 * State terklaim TIDAK boleh ditukar ulang. Scale-out >1 instance = butuh
 * store sentral → eskalasi (warisan R-B-4).
 */
const CLAIM_TTL_MS = 60_000;
const claimedStates = new Map<string, number>();

export function claimState(state: string): { ok: boolean } {
  const now = Date.now();
  for (const [key, at] of claimedStates) {
    if (now - at > CLAIM_TTL_MS) claimedStates.delete(key);
  }
  if (claimedStates.has(state)) return { ok: false };
  claimedStates.set(state, now);
  return { ok: true };
}

export function isClaimed(state: string): boolean {
  return claimedStates.has(state);
}

export function __testResetClaimState(): void {
  claimedStates.clear();
}
