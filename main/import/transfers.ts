/* ============================================================
   Which rows are money moved between your own accounts. Only two things
   prove that: the same amount leaving one account and arriving in another
   within a day (weekends left out), or a description that gives the number of another of
   your accounts. A description that merely resembles past transfers proves
   nothing (it may be a friend), so the classifier's guess is only offered.

   Names do help choose. Once a name on one account has twice been the other
   half of a move with one particular account, it is expected to be again, so
   it can settle which of several halves of the same amount belong together.
   It never makes a transfer of a row with no other half.

   A transfer is not imported, so a wrong match hides a spend. Every rule
   here therefore leaves a doubtful row alone: it waits for you instead.
   ============================================================ */

/** How far apart, in days, the two sides may be dated to be paired for you:
 *  a transfer takes minutes, but one bank may book it the next working day. */
const TRANSFER_DAYS = 1;
/** How far apart, weekends included, they may be and still be offered when
 *  you ask. */
export const OFFER_DAYS = 3;

export interface Movement {
  id: number;
  accountId: number;
  /** 'YYYY-MM-DD'. */
  on: string;
  cents: number;
  direction: 'debit' | 'credit';
  /** The bank's signals, as the preset read them. */
  features: Record<string, string>;
  /** You marked it a transfer yourself, so the bank's signals don't matter. */
  marked: boolean;
  /** You said it is not a transfer: offered as a half, never paired for you. */
  freed: boolean;
  /** The bank's own description. */
  raw: string;
  /** The cleaned description. */
  name: string;
  /** Your other account whose number the description gives, or null. */
  names: number | null;
}

/** The other side of a transfer. */
export interface TransferMatch {
  accountId: number;
  /** When the other side is dated; null when only an account number says so. */
  on: string | null;
  /** The other side's movement; null when only an account number says so. */
  otherId: number | null;
}

/** Card payments, direct debits, cash and charges, as each bank writes them. */
const NOT_A_TRANSFER = /^(deb|pos|dd|d\/d|cpt|c\/l|atm|chg|int)$|card|direct debit|cash/i;
/** The bank's own categories a move between accounts can carry. A bank feed
 *  calls every row it can't place 'uncategorized'. */
const NEUTRAL_CATEGORY = /^(transfers?|savings|general|income|uncategori[sz]ed)?$/i;

/** A card payment by its description, "1234 05SEP26 CD THE SHOP": a bank feed
 *  leaves the type out, so only the wording says it was a card. */
const CARD_WORDING = /^\d{4} \d{2}[A-Z]{3}\d{2}\b/i;

function couldMove(m: Movement): boolean {
  if (m.marked) return true;
  return !CARD_WORDING.test(m.raw.trim()) && !NOT_A_TRANSFER.test((m.features.type ?? '').trim()) && NEUTRAL_CATEGORY.test((m.features.category ?? '').trim());
}

const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/** Whether two dates are a day apart, or have only a weekend between them: a
 *  bank that books on working days dates Friday evening's transfer on Monday.
 *  The review panel has its own copy (`renderer/lib/imports.js`). */
function withinADay(a: string, b: string): boolean {
  const [from, to] = [Date.parse(a), Date.parse(b)].sort((x, y) => x - y);
  // Only a Monday can be reached across a weekend.
  const weekday = new Date(from).getUTCDay();
  const reach = new Date(to).getUTCDay() !== 1 ? 1 : weekday === 5 ? 3 : weekday === 6 ? 2 : 1;
  return to - from <= reach * TRANSFER_DAYS * 86_400_000;
}

interface Link {
  d: Movement;
  c: Movement;
  gap: number;
}

/** Each movement once, the closest dates first. */
function closest(links: Link[]): Link[] {
  const taken = new Set<Movement>();
  return [...links]
    .sort((a, b) => a.gap - b.gap || a.d.id - b.d.id || a.c.id - b.c.id)
    .filter(({ d, c }) => {
      if (taken.has(d) || taken.has(c)) return false;
      taken.add(d).add(c);
      return true;
    });
}

/** Pairs within each set of movements that could pair with each other, when
 *  all of the set pairs off; else none of it: two payments out and one
 *  arrival do not say which was yours. */
function balanced(links: Link[]): Link[] {
  const of = new Map<Movement, Link[]>();
  for (const l of links) for (const m of [l.d, l.c]) of.set(m, [...(of.get(m) ?? []), l]);
  const visited = new Set<Movement>();
  const out: Link[] = [];
  for (const start of of.keys()) {
    if (visited.has(start)) continue;
    const set = [start];
    visited.add(start);
    for (const m of set) {
      for (const { d, c } of of.get(m) ?? []) {
        for (const n of [d, c]) if (!visited.has(n)) { visited.add(n); set.push(n); }
      }
    }
    const pairs = closest(set.filter((m) => m.direction === 'debit').flatMap((d) => of.get(d) ?? []));
    if (pairs.length * 2 === set.length) out.push(...pairs);
  }
  return out;
}

/** Which account a name on an account moves money to or from. */
export type Partners = Map<string, number>;

const partnerKey = (m: Movement): string | null => {
  const name = m.name.toLowerCase().split(/\s+/).filter((w) => w && !/\d/.test(w)).join(' ');
  return name ? `${m.accountId}|${m.direction}|${name}` : null;
};

/** What the pairs found so far teach: a name seen at least twice, always
 *  with the same other account. */
export function learnPartners(movements: Movement[], matches: Map<number, TransferMatch>): Partners {
  const seen = new Map<string, number[]>();
  for (const m of movements) {
    const match = matches.get(m.id), key = partnerKey(m);
    if (match && key) seen.set(key, [...(seen.get(key) ?? []), match.accountId]);
  }
  const out: Partners = new Map();
  for (const [key, ids] of seen) if (ids.length >= 2 && ids.every((id) => id === ids[0])) out.set(key, ids[0]);
  return out;
}

export interface Pairing {
  matches: Map<number, TransferMatch>;
  /** For a movement left unpaired, the ones it could still pair with. */
  options: Map<number, number[]>;
}

/**
 * Pairs money out of one account with the same amount into another, surest
 * first: two halves you marked; then halves whose names or account numbers
 * point at each other; then whatever is left with only one way to pair. Last,
 * a half you marked takes its only possible partner.
 */
export function pairTransfers(movements: Movement[], partners: Partners = new Map()): Pairing {
  const able = movements.filter((m) => m.cents > 0 && couldMove(m));
  const credits = new Map<number, Movement[]>();
  for (const m of able) if (m.direction === 'credit') credits.set(m.cents, [...(credits.get(m.cents) ?? []), m]);
  const links: Link[] = [];
  for (const d of able) {
    if (d.direction !== 'debit') continue;
    for (const c of credits.get(d.cents) ?? []) {
      const gap = daysApart(c.on, d.on);
      if (c.accountId !== d.accountId && gap <= OFFER_DAYS) links.push({ d, c, gap });
    }
  }

  const matches = new Map<number, TransferMatch>();
  const unpaired = () => links.filter(({ d, c }) => !matches.has(d.id) && !matches.has(c.id));
  // A half too far away to be paired for you is still a rival: without it, an
  // unrelated payment of the same amount would look like the only fit.
  const free = () => unpaired().filter(({ d, c }) => !d.freed && !c.freed);
  const take = (found: Link[]) => {
    for (const { d, c } of found) {
      if (!withinADay(d.on, c.on) && !(d.marked && c.marked)) continue;
      matches.set(d.id, { accountId: c.accountId, on: c.on, otherId: c.id });
      matches.set(c.id, { accountId: d.accountId, on: d.on, otherId: d.id });
    }
  };
  const expects = (m: Movement) => m.names ?? partners.get(partnerKey(m) ?? '') ?? null;
  const agrees = ({ d, c }: Link) => [[d, c], [c, d]].every(([m, other]) => { const e = expects(m); return e === null || e === other.accountId; });

  take(closest(links.filter(({ d, c }) => d.marked && c.marked)));
  take(balanced(free().filter((l) => agrees(l) && (expects(l.d) !== null || expects(l.c) !== null))));
  take(balanced(free().filter(agrees)));
  const left = new Map<Movement, number>();
  for (const { d, c } of free()) for (const m of [d, c]) left.set(m, (left.get(m) ?? 0) + 1);
  take(closest(free().filter(({ d, c }) => (d.marked && left.get(d) === 1) || (c.marked && left.get(c) === 1))));

  const options = new Map<number, number[]>();
  for (const { d, c } of unpaired().sort((a, b) => a.gap - b.gap)) {
    options.set(d.id, [...(options.get(d.id) ?? []), c.id]);
    options.set(c.id, [...(options.get(c.id) ?? []), d.id]);
  }
  return { matches, options };
}

/** Your other account whose number the bank's description gives, or null.
 *  The number on record may start with a sort code; the last eight digits
 *  are the account's. */
export function namedAccount(
  descriptorRaw: string,
  ownAccountId: number,
  accounts: Array<{ id: number; account_identifier: string | null }>
): number | null {
  const given = new Set(descriptorRaw.match(/(?<!\d)\d{8}(?!\d)/g) ?? []);
  if (given.size === 0) return null;
  const hit = accounts.find((a) => {
    const number = (a.account_identifier ?? '').replace(/\D/g, '').slice(-8);
    return a.id !== ownAccountId && number.length === 8 && given.has(number);
  });
  return hit ? hit.id : null;
}
