/* ============================================================
   Enable Banking transactions turned into the import pipeline's rows.

   Pure: no network, no database. The same ParsedRow a statement preset
   produces, so a fetched transaction goes through the same review, duplicate
   checks and classifier as a CSV row.

   - Direction comes from credit_debit_indicator (DBIT out, CRDT in); the
     amount is always positive pence, read from the text, never a float.
   - The name is the other party: the creditor for money out, the debtor for
     money in, then the first line of the remittance information.
   - Spent on is the transaction date where the bank gives one, else the
     booking date, else the value date.
   - A pending or held transaction is kept but marked not completed; a
     cancelled or rejected one is dropped.
   - 'raw' keeps only an id and the dates, not the parties or their accounts.
   ============================================================ */
import { cleanDescriptor } from '../import/clean';
import { parseSignedCents, validIso } from '../import/presets/common';
import type { ParsedRow } from '../import/presets/types';

export interface EbTransaction {
  entry_reference?: string | null;
  transaction_id?: string | null;
  merchant_category_code?: string | null;
  transaction_amount?: { amount?: string; currency?: string } | null;
  creditor?: { name?: string | null } | null;
  debtor?: { name?: string | null } | null;
  bank_transaction_code?: { description?: string | null; code?: string | null } | null;
  credit_debit_indicator?: string | null;
  status?: string | null;
  booking_date?: string | null;
  value_date?: string | null;
  transaction_date?: string | null;
  remittance_information?: string[] | null;
  note?: string | null;
}

const DROPPED = new Set(['CNCL', 'RJCT']);
const NOT_SETTLED = new Set(['PDNG', 'HOLD', 'SCHD']);

const date = (text: string | null | undefined): string | null => (text ? validIso(text.slice(0, 10)) : null);
const text = (v: string | null | undefined): string => (v ?? '').trim();

export function toParsedRows(transactions: EbTransaction[]): ParsedRow[] {
  const rows: ParsedRow[] = [];
  transactions.forEach((t, rowIndex) => {
    if (DROPPED.has(text(t.status))) return;
    const problems: string[] = [];

    const posted = date(t.booking_date) ?? date(t.value_date) ?? date(t.transaction_date);
    const spent = date(t.transaction_date) ?? posted;
    if (!spent) problems.push('The bank gave no date');

    const cents = parseSignedCents(text(t.transaction_amount?.amount));
    const indicator = text(t.credit_debit_indicator).toUpperCase();
    const direction = indicator === 'DBIT' ? 'debit' : indicator === 'CRDT' ? 'credit' : null;
    if (cents === null) problems.push(`Amount "${text(t.transaction_amount?.amount)}" is not an amount`);
    if (!direction) problems.push(`Direction "${indicator}" is not DBIT or CRDT`);

    const remittance = (t.remittance_information ?? []).map(text).filter(Boolean);
    const party = text(direction === 'credit' ? t.debtor?.name : t.creditor?.name);
    const name = party || remittance[0] || text(t.note);
    const descriptorRaw = [party, ...remittance].filter(Boolean).join(' ') || name;

    const features: Record<string, string> = {};
    const kind = text(t.bank_transaction_code?.description);
    if (kind) features.type = kind;
    const mcc = text(t.merchant_category_code);
    if (mcc) features.mcc = mcc;

    rows.push({
      rowIndex,
      postedOn: posted,
      spentOn: spent,
      amountCents: cents === null ? null : Math.abs(cents),
      direction,
      descriptorRaw,
      descriptorClean: cleanDescriptor(name),
      features,
      ...(problems.length ? { parseError: problems.join('; ') } : {}),
      ...(NOT_SETTLED.has(text(t.status)) ? { notCompleted: true } : {}),
      raw: {
        source: 'enable-banking',
        id: text(t.entry_reference) || text(t.transaction_id),
        booked: text(t.booking_date),
        status: text(t.status),
      },
    });
  });
  return rows;
}
