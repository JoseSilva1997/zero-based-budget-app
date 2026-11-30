/* ============================================================
   BankSync transactions turned into the import pipeline's rows.

   Pure: no network, no database. The same ParsedRow a statement preset
   produces, so a fetched transaction goes through the same review,
   duplicate checks and classifier as a CSV row.

   What BankSync sends (checked against a real Lloyds response):
   - 'amount' is signed, money out negative, and equals creditAmount -
     debitAmount. It is a JSON number with 0, 1 or 2 decimals, so it is
     turned into pence by rounding, never kept as a float.
   - 'date' is YYYY-MM-DD; there is no separate spent-on date.
   - 'merchantName' is there for most card payments; 'description' always.
   - 'pending' marks a transaction not yet settled.
   'raw' keeps only BankSync's id, not the account or the merchant.
   ============================================================ */
import { cleanDescriptor } from '../import/clean';
import { validIso } from '../import/presets/common';
import type { ParsedRow } from '../import/presets/types';

export interface BsTransaction {
  id?: string;
  date?: string;
  description?: string;
  merchantName?: string | null;
  amount?: number;
  currency?: string;
  category?: string | null;
  providerCategory?: string | null;
  pending?: boolean;
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function toParsedRows(transactions: BsTransaction[]): ParsedRow[] {
  return transactions.map((t, rowIndex): ParsedRow => {
    const problems: string[] = [];
    const date = text(t.date) ? validIso(text(t.date).slice(0, 10)) : null;
    if (!date) problems.push(`Date "${text(t.date)}" is not a date`);

    const ok = typeof t.amount === 'number' && Number.isFinite(t.amount);
    if (!ok) problems.push(`Amount "${String(t.amount)}" is not an amount`);
    const cents = ok ? Math.round(Math.abs(t.amount as number) * 100) : null;
    const direction = ok ? ((t.amount as number) < 0 ? 'debit' : 'credit') : null;

    const description = text(t.description);
    const merchant = text(t.merchantName);
    const features: Record<string, string> = {};
    const category = text(t.providerCategory) || text(t.category);
    if (category) features.category = category;

    return {
      rowIndex,
      postedOn: date,
      spentOn: date,
      amountCents: cents,
      direction,
      descriptorRaw: description || merchant,
      descriptorClean: cleanDescriptor(merchant || description),
      features,
      ...(problems.length ? { parseError: problems.join('; ') } : {}),
      ...(t.pending ? { notCompleted: true } : {}),
      raw: { source: 'banksync', id: text(t.id) },
    };
  });
}
