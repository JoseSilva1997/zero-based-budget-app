/* ============================================================
   Money moved in and out of a bank's pots. It never leaves the bank, so it
   is not spending, yet a statement or a bank connection can list both
   sides: the same name, the same moment, opposite amounts.
   ============================================================ */

export interface Move {
  /** What both sides share: the name and when. */
  key: string;
  /** Signed, money out negative; null when it could not be read. */
  cents: number | null;
}

/** Indexes of the moves that pair off with their opposite, each used once. */
export function pairedMoves(moves: Move[]): Set<number> {
  const open = new Map<string, number[]>();
  const paired = new Set<number>();
  moves.forEach(({ key, cents }, i) => {
    if (cents === null || cents === 0) return;
    const partner = open.get(`${key}\u0000${-cents}`)?.shift();
    if (partner !== undefined) {
      paired.add(partner).add(i);
      return;
    }
    const mine = `${key}\u0000${cents}`;
    open.set(mine, [...(open.get(mine) ?? []), i]);
  });
  return paired;
}
