// The "someone else changed this" flow, as a small state machine so the dialog and the tests agree.
//   idle --stale--> open --reload--> idle (form replaced by theirs)
//                   open --diff----> diff --back--> open
//                   open/diff --keep--> keeping --done--> idle (mine saved over the latest version; theirs stays in Revisions)
//                   keeping --fail--> open (error shown)
export type ConflictState = { phase: 'idle' } | { phase: 'open'; error?: string } | { phase: 'diff' } | { phase: 'keeping' };
export type ConflictEvent = 'stale' | 'reload' | 'diff' | 'back' | 'keep' | 'done' | { fail: string };

export function conflictStep(s: ConflictState, e: ConflictEvent): ConflictState {
  if (typeof e === 'object') return s.phase === 'keeping' ? { phase: 'open', error: e.fail } : s;
  switch (e) {
    case 'stale':
      return s.phase === 'idle' ? { phase: 'open' } : s;
    case 'reload':
      return s.phase === 'open' || s.phase === 'diff' ? { phase: 'idle' } : s;
    case 'diff':
      return s.phase === 'open' ? { phase: 'diff' } : s;
    case 'back':
      return s.phase === 'diff' ? { phase: 'open' } : s;
    case 'keep':
      return s.phase === 'open' || s.phase === 'diff' ? { phase: 'keeping' } : s;
    case 'done':
      return s.phase === 'keeping' ? { phase: 'idle' } : s;
  }
}
