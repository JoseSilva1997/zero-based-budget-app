/* ============================================================
   Shared domain types.

   Two layers live here:

   1. DB-layer entity types - one per table in `schema`. All money is
      `number` (integer cents); all dates are `string`.
   2. The renderer `AppState` "blob" types - the exact shape the existing
      frontend loads/saves through `window.api`. NOTE: in the blob, money is
      expressed in DOLLARS (float), ids are STRINGS, and actual-entry dates
      are "M/DD" (no year). The repository layer converts between the two.
   ============================================================ */

/* ---------- 1. DB-layer entities (mirror `schema`) ----------------------- */

export type GroupKind = 'spend' | 'savings' | 'debt';
export type BankAccountKind = 'main' | 'joint' | 'wallet' | 'savings' | 'other';

export interface HouseholdMember {
  id: number;
  name: string;
  color: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface BankAccount {
  id: number;
  name: string;
  kind: BankAccountKind;
  owner_member_id: number | null;
  color: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  /** Upload transactions: the bank whose statements this account reads. */
  bank_id: number | null;
  /** From the first statement imported (Lloyds and NatWest name it). */
  account_identifier: string | null;
  /** The Revolut product this account is ('Current'). */
  bank_product: string | null;
}

/** The built-in statement readers, one per bank. */
export type BankPreset = 'monzo' | 'lloyds' | 'revolut' | 'natwest';

export interface Bank {
  id: number;
  name: string;
  preset: BankPreset;
  created_at: string;
  updated_at: string;
}

export interface BudgetMonth {
  id: number;
  month: string; // YYYY-MM
  /** The days the month counts, where picked; null means the default. */
  period_from: string | null;
  period_to: string | null;
  created_at: string;
  updated_at: string;
}

export interface BudgetIncome {
  id: number;
  budget_month_id: number;
  household_member_id: number;
  label: string;
  amount_cents: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  /** 'money_back': money in from an upload that isn't earnings. */
  kind: 'earned' | 'money_back';
  import_row_id: number | null;
  refund_of_entry_id: number | null;
}

/** Month-independent: a group's name, kind and collapsed state apply to every
 *  month it shows in. */
/** Month Budget's two columns: 0 left, 1 right. */
export type GroupColumn = 0 | 1;

export interface BudgetGroup {
  id: number;
  name: string;
  /** A lucide icon's name and its "#rrggbb"; null for no icon. */
  icon: string | null;
  icon_color: string | null;
  kind: GroupKind;
  collapsed: number;
  archived: number;
  sort_order: number;
  /** Month Budget's column: 0 left, 1 right. Global, like sort_order. */
  col: GroupColumn;
  created_at: string;
  updated_at: string;
}

/** What a plan line and its spending are FOR ("Groceries"), the same in every
 *  month. 'bank_account_id' is only the default a new plan line starts with. */
export interface Category {
  id: number;
  group_id: number;
  name: string;
  bank_account_id: number | null;
  archived: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

/** A month's plan line for one category (at most one per month). */
export interface BudgetItem {
  id: number;
  budget_month_id: number;
  category_id: number;
  planned_cents: number;
  bank_account_id: number | null;
  sort_order: number; // within its group, in this month
  created_at: string;
  updated_at: string;
}

export interface BudgetItemActualEntry {
  id: number;
  budget_item_id: number;
  spent_on: string; // YYYY-MM-DD
  amount_cents: number;
  name: string | null; // short label: what the spend was
  note: string | null; // optional longer detail
  created_at: string;
  updated_at: string;
  import_row_id: number | null;
  /** 'refund': money back for a purchase this month; amount_cents < 0. */
  kind: 'spend' | 'refund';
  refund_of_entry_id: number | null;
}

/* ---------- 2. Renderer "blob" (AppState) -------------------------------- */
/* These match `renderer/store.jsx` exactly. Money is DOLLARS (float). */

export interface BlobMember {
  id: string;
  name: string;
  color: string;
}

export type BlobAccountType = 'joint' | 'main' | 'wallet' | 'savings' | 'other';

export interface BlobAccount {
  id: string;
  name: string;
  color: string;
  owner: string | null; // member id, or null = shared
  type: BlobAccountType;
}

/* 'daily' was offered once but never implemented, and was then dropped: the app
   is not opened every day, so a daily schedule had nothing to run on. A stored
   'daily' (or anything else unknown) is read as 'onclose' by readAutoBackupMode
   in database/repositories/meta.ts. */
export type AutoBackupMode = 'off' | 'onclose';

export interface BlobSettings {
  currency: string;
  /** A [data-theme] id from renderer/lib/theme.js. */
  theme: string;
  members: BlobMember[];
  accounts: BlobAccount[];
  autoBackup: AutoBackupMode;
  lastBackup: string | null;
}

export interface BlobActual {
  id: string;
  amount: number; // dollars
  name: string;
  note: string;
  date: string; // "M/DD"
}

export interface BlobItem {
  id: string;
  name: string;
  allocated: number; // dollars
  account: string | null; // account id
  actuals: BlobActual[];
}

export interface BlobGroup {
  id: string;
  name: string;
  icon?: string | null;
  iconColor?: string | null;
  isSavings: boolean;
  collapsed: boolean;
  items: BlobItem[];
}

export interface BlobIncome {
  id: string;
  memberId: string;
  amount: number; // dollars
  label: string;
}

export interface BlobMonth {
  id: string; // == month key "YYYY-MM"
  period?: MonthPeriod;
  incomes: BlobIncome[];
  groups: BlobGroup[];
}

export interface AppState {
  settings: BlobSettings;
  months: Record<string, BlobMonth>;
  order: string[];
  activeMonth: string;
}

/* ---------- 3. SQL-computed read models ---------------------------------- */
/* Returned over IPC to the renderer. Money is DOLLARS (float), ids are the
   DB-owned INTEGER PKs, and actual-entry dates carry both the raw "YYYY-MM-DD"
   ('spent_on') and the UI's "M/DD" ('date'). */

export interface ActualRead {
  id: number;
  amount: number; // dollars; negative for a refund
  name: string;
  note: string;
  date: string; // "M/DD"
  spent_on: string; // "YYYY-MM-DD"
  kind: 'spend' | 'refund';
  /** A refund: the purchase it gives back for (null if that is gone). */
  refundOf: PurchaseNote | null;
  /** A spend: what came back for it, in this month or as money back later. */
  returns: RefundNote[];
}

/** Money that came back for a purchase. */
export interface RefundNote {
  amount: number; // dollars, positive
  spent_on: string | null; // "YYYY-MM-DD", when the bank says it arrived
  month: string; // "YYYY-MM", the budget month it counts in
}

/** The purchase a refund or money back is of. */
export interface PurchaseNote {
  name: string;
  spent_on: string; // "YYYY-MM-DD"
  amount: number; // dollars
  month: string; // "YYYY-MM"
}

export interface ItemRead {
  id: number; // the plan line (budget_items.id)
  category_id: number;
  name: string; // the category's
  allocated: number; // dollars
  account: number | null; // bank_account id
  actuals: ActualRead[];
  /** The category has a plan line in an earlier month, so a rename or a move
   *  asks whether to change those months too. */
  inEarlierMonths: boolean;
}

export interface GroupRead {
  id: number;
  name: string;
  icon: string | null;
  iconColor: string | null;
  isSavings: boolean;
  collapsed: boolean;
  kind: GroupKind;
  /** 0 left, 1 right: the column its card stays in on Month Budget. */
  column: GroupColumn;
  items: ItemRead[];
}

/** A global group a month has not adopted: what the Add group field offers. */
export interface GroupOption {
  id: number;
  name: string;
  icon: string | null;
  iconColor: string | null;
  kind: GroupKind;
}

export interface IncomeRead {
  id: number;
  memberId: number;
  amount: number; // dollars
  label: string;
  kind: 'earned' | 'money_back';
  /** Money back from an upload: when the bank says it arrived. */
  receivedOn: string | null;
  /** Money back for a purchase: that purchase (null for none, or gone). */
  refundOf: PurchaseNote | null;
}

export interface MonthTree {
  id: number; // budget_months.id
  month: string; // "YYYY-MM"
  period: MonthPeriod;
  incomes: IncomeRead[];
  groups: GroupRead[];
}

/** The first and last day a month counts, both "YYYY-MM-DD". */
export interface MonthPeriod {
  from: string;
  to: string;
}

export interface MonthTotals {
  income: number;
  allocated: number;
  actual: number;
  savings: number;
  unallocated: number;
}

export interface FundingPlanRow {
  account: BankAccount | null; // null = unassigned bucket
  allocated: number;
  actual: number;
  count: number;
}

export interface OverBudgetRow {
  group: string;
  item: string;
  over: number;
  allocated: number;
  actual: number;
}

export interface TrendPoint {
  id: number;
  month: string; // "YYYY-MM"
  income: number;
  alloc: number;
  actual: number;
  savings: number;
  byGroup: Record<string, number>; // group name -> actual (dollars)
  savingsByCat: Record<string, number>; // item name -> allocated (dollars)
  overCount: number;
  over: OverBudgetRow[]; // the over-budget items themselves
  byDay: number[]; // length 32, index 1..31 -> dollars spent on that day-of-month (a date in the month before counts on day 1)
  /* What the Dashboard's cards read. "Spending" in these means money out of
     spend and debt groups: what went into a savings group is not spending. */
  savingsActual: number; // actual entered against savings groups (dollars)
  byGroupId: Record<number, number>; // group id -> actual (dollars), every kind
  byCategoryId: Record<number, number>; // category id -> actual (dollars), every kind
  savingsByCatId: Record<number, number>; // savings category id -> allocated (dollars)
  purchases: number; // spend entries outside savings groups (refunds not counted)
  purchaseTotal: number; // what those purchases add up to (dollars)
  purchaseAmounts: number[]; // each of those purchases (dollars), for the median purchase
  weekendSpend: number; // spending on a Saturday or Sunday, net of refunds (dollars)
  spendByDay: number[]; // like byDay, without savings
}

/** One of the Dashboard's cards: which stat it shows, the choice that stat
 *  needs (if any), and where it sits on the 4-column, 3-row card grid. The
 *  stat ids are the renderer's (renderer/lib/dashboardStats.js); the main
 *  process only checks the shape. */
export interface DashboardCard {
  stat: string;
  of?: { kind: 'group' | 'category'; id: number }; // a group or category to look at
  goal?: number; // a savings category id
  percent?: number; // a share of income, for the saving streak
  x: number; // column of the top-left cell, 1-4
  y: number; // row of the top-left cell, 1-3
  w: number; // columns it spans
  h: number; // rows it spans
}

/** A category as the Settings list shows it, with what archiving or merging
 *  it would touch. */
export interface CategoryRead {
  id: number;
  name: string;
  groupId: number;
  groupName: string;
  groupKind: GroupKind;
  archived: boolean;
  lines: number; // months it has a plan line in
  entries: number; // spending entries logged against it, every month
}

/** What merging one category into another moves, for the confirmation
 *  ("Moves 143 entries across 9 months into Groceries") and the toast. */
export interface MergeImpact {
  entries: number;
  months: number;
}

/** A merge as it reports back: the impact, plus the backup taken first. */
export interface MergeResult extends MergeImpact {
  backup: string; // file name, in the backups list
}

export interface ReusableCandidate {
  categoryId: number;
  name: string;
  allocated: number; // dollars
  account: number | null;
  groupName: string;
  isSavings: boolean;
  month: string; // "YYYY-MM"
}

/** A spending-entry name logged before, offered back for central logging.
 *  'itemId' is the item in the TARGET month it should land under, or null when
 *  that month has no item by the same name and the user must choose one. */
export interface EntrySuggestion {
  name: string; // the entry name as last written
  amount: number; // dollars, the most recent amount logged under this name
  itemId: number | null; // destination in the target month, null = unresolved
  itemName: string; // the item it was last logged under
  groupName: string; // that item's group
  month: string; // "YYYY-MM" it was last logged in
  uses: number; // how many times this name+item pair has been logged
}

export interface BootstrapSettings {
  currency: string;
  /** As persisted: may name a theme that no longer ships. The renderer
   *  validates it against THEME_IDS and falls back. */
  theme: string;
  autoBackup: AutoBackupMode;
  lastBackup: string | null;
  /** Sidebar collapsed to the icon rail. Not part of BlobSettings: a backup
   *  carries the household's budget, not the shape of the window it was last
   *  looked at in. */
  sidebarCollapsed: boolean;
  /** Upload review: transfers can't be ticked. Off, ticking a transfer
   *  makes it a spend. Not in BlobSettings, like sidebarCollapsed. */
  lockTransfers: boolean;
  /** The Dashboard's cards, or null when none were ever chosen (or
   *  the saved value could not be read): the renderer then uses its
   *  defaults. Not in BlobSettings, like sidebarCollapsed. */
  dashboardCards: DashboardCard[] | null;
  members: HouseholdMember[];
  accounts: BankAccount[];
}

/** The one-shot read the renderer issues on startup (and after a restore). */
export interface BootstrapData {
  settings: BootstrapSettings;
  monthList: BudgetMonth[];
  activeMonth: string | null; // "YYYY-MM", null on a fresh/empty DB
}

/** What bootstrap resolves to instead of throwing when the database was saved
 *  by a newer House Budget (main/db.ts DatabaseTooNewError): schema versions,
 *  the file's and the highest this build reads. */
export interface DbTooNew {
  status: 'db_too_new';
  message: string;
  found: number;
  supported: number;
}

/* ---------- 4. IPC envelope + payloads ----------------------------------- */

/** A refusal may carry a machine-readable 'code' (and 'detail') beside its
 *  user-facing message, for the renderer to act on: 'needs_bank' from
 *  import:addFile, 'db_too_new' from any read of a newer build's database. */
export type IpcResult<T> = { data: T } | { error: string; code?: string; detail?: unknown };

/* ---------- Upload transactions (main/ipc/imports.ts) ---------------------
   Money here is integer PENCE and dates "YYYY-MM-DD", unlike the blob. */

export type ImportLabelKey =
  | 'ok'
  | 'uncategorised'
  | 'low_confidence'
  | 'not_in_month'
  | 'possible_duplicate'
  | 'out_of_month'
  | 'transfer'
  | 'credit'
  | 'refund'
  | 'money_back'
  | 'purchase_skipped'
  | 'already_imported'
  | 'parse_error'
  | 'not_completed';

export interface ImportLabel {
  key: ImportLabelKey;
  severity: 'none' | 'info' | 'warn' | 'block';
  /** The chip's text; '' for 'ok', which has no chip. */
  text: string;
}

/** An existing entry an upload row may be the same spend as. */
export interface ImportDuplicate {
  id: number;
  spentOn: string;
  amountCents: number;
  name: string | null;
  categoryName: string;
}

export interface ImportRowRead {
  id: number;
  fileId: number;
  rowIndex: number;
  /* The bank's facts, as parsed (dates, amount and direction are null only
     on a parse error). */
  postedOn: string | null;
  spentOn: string | null;
  amountCents: number | null;
  direction: 'debit' | 'credit' | null;
  descriptorRaw: string;
  descriptorClean: string;
  features: Record<string, string>;
  parseError: string | null;
  notCompleted: boolean;
  /* Effective: your decision where you made one, else the default. */
  categoryId: number | null;
  name: string;
  kind: 'spend' | 'transfer';
  included: boolean;
  /** Unticked, but confirming trains the classifier on it: a spend whose
   *  category you picked, not matched and not blocked. */
  teaches: boolean;
  /** The classifier's guess (a category id, or 'transfer'), or null. */
  prediction: { label: number | 'transfer'; confidence: number } | null;
  /** The other side of a transfer between your accounts: which account, and
   *  when it is dated there (null when only its number was given), and
   *  its row when that is in this upload. */
  transferMatch: { accountName: string; on: string | null; rowId: number | null } | null;
  /** Rows of this upload that could be its other side: the same amount the
   *  other way on another account, not yet paired. Closest first. */
  transferOptions: number[];
  /** Undecided, and it resembles transfers you marked before. */
  maybeTransfer: boolean;
  labels: ImportLabel[];
  duplicates: ImportDuplicate[];
  /** What Confirm writes for it if ticked: an entry, a refund (a negative
   *  entry on its purchase's line), money back (an income line), or nothing. */
  writesAs: 'entry' | 'refund' | 'money_back' | null;
  /** Money in only: the purchase it refunds (chosen, or suggested when
   *  'suggested'), or null for none. */
  refund: { purchase: ImportRefundPurchase; suggested: boolean } | null;
  /** Money in only: the purchases it could be a refund of, best first. */
  refundCandidates: ImportRefundPurchase[];
  /** What you decided; null means "the default". */
  decisions: {
    categoryId: number | null;
    name: string | null;
    kind: 'spend' | 'transfer' | null;
    included: boolean | null;
    linkedEntryId: number | null;
    /** The note the entry is written with; null for none. */
    note: string | null;
    /** Money in: the purchase you chose, 'none' for no purchase, null for
     *  the suggestion. */
    refundOf: ImportRefundOf;
  };
}

/** A purchase money in may give back for: an entry already in the budget,
 *  or a row of this upload that is being imported. */
export interface ImportRefundPurchase {
  ref: { kind: 'entry' | 'row'; id: number };
  spentOn: string;
  amountCents: number;
  /** What is still unrefunded. */
  remainingCents: number;
  name: string;
  categoryId: number | null;
  categoryName: string | null;
  /** The budget month it is in, 'YYYY-MM'. */
  month: string;
  /** In the upload's month: its refund nets against it there. Otherwise the
   *  refund is money back in the upload's month. */
  sameMonth: boolean;
}

export type ImportRefundOf = { entryId: number } | { rowId: number } | 'none' | null;

export interface ImportFileRead {
  id: number;
  filename: string;
  rowCount: number;
  createdAt: string;
}

export interface ImportReviewAccount {
  account: BankAccount;
  bank: Bank | null;
  files: ImportFileRead[];
  rows: ImportRowRead[];
}

/** A plan line in the target month, for "Over plan after import". */
export interface ImportPlanLine {
  itemId: number;
  categoryId: number;
  name: string;
  plannedCents: number;
  actualCents: number;
}

/** A category the picker offers. */
export interface ImportCategoryOption {
  id: number;
  name: string;
  groupId: number;
  groupName: string;
  /** Has a plan line in the target month (listed first). */
  inMonth: boolean;
}

export interface ImportReview {
  month: { id: number; month: string };
  batch: { id: number; status: 'pending'; createdAt: string } | null;
  accounts: ImportReviewAccount[];
  plan: ImportPlanLine[];
  categories: ImportCategoryOption[];
}

export interface ImportRowPatch {
  categoryId?: number | null;
  name?: string | null;
  kind?: 'spend' | 'transfer' | null;
  included?: boolean | null;
  linkedEntryId?: number | null;
  note?: string | null;
  /** Money in only: the purchase it refunds, 'none', or null for the
   *  suggestion. */
  refundOf?: ImportRefundOf;
}

export interface ImportAddedFile {
  id: number;
  batchId: number;
  accountId: number;
  filename: string;
  rowCount: number;
}

/** 'import:guessAccount': the account a statement is most likely for, or
 *  null when the household has to choose. */
export interface ImportAccountGuess {
  accountId: number | null;
}

/** What the preload's importAddFile resolves to. 'needs_bank' is not an
 *  error to show: the account needs its bank (or Revolut product) chosen,
 *  and the file can then be sent again. */
export type ImportAddOutcome =
  | { status: 'added'; file: ImportAddedFile }
  | {
      status: 'needs_bank';
      message: string;
      /** The bank the file looks like, or null for none House Budget reads. */
      preset: BankPreset | null;
      /** Revolut only: the products in the file, to pick the account's. */
      products: string[] | null;
    };

export interface ImportConfirmResult {
  /** Entries written. */
  entries: number;
  totalCents: number;
  /** Rows matched to an existing entry instead. */
  linked: number;
  /** Plan lines created at £0 for categories the month didn't have. */
  linesCreated: number;
  /** Unticked rows that trained the classifier without becoming entries. */
  learnt: number;
  /** Refunds written as negative entries, and what they give back. */
  refunds: number;
  refundCents: number;
  /** Money in written as money-back income lines. */
  moneyBack: number;
  moneyBackCents: number;
}

/** An imported batch, as "Previous imports" lists it. */
export interface ImportHistoryRow {
  id: number;
  importedAt: string;
  filenames: string[];
  /** Entries it created that still exist. */
  entries: number;
}

/**
 * One documented keyboard shortcut, as the Settings section renders it.
 * `keys` is already resolved for this platform ("Ctrl" or "⌘", "←"/"→"),
 * so the renderer only has to draw the chips.
 */
export interface ShortcutDoc {
  group: string;
  label: string;
  keys: string[];
}

/**
 * The outcome of 'month:delete'. The active month key is echoed back because
 * the delete may have had to repoint it, and the renderer should settle on the
 * month the database now considers active rather than one of its own choosing.
 */
export interface MonthDeleteResult {
  ok: true;
  activeMonth: string | null;
}

export interface BackupInfo {
  path: string;
  fileName: string;
  savedAt: string; // ISO-ish display string
  size: number;
}

/** What a database holds, used to tell the user what a restore would replace. */
export interface DbSummary {
  months: number;
  entries: number;
}

/** A validated restore candidate: file metadata plus its contents. */
export interface BackupSummary extends BackupInfo, DbSummary {}

/** Both sides of a pending restore, so the confirm can name what is at risk. */
export interface RestorePreview {
  live: DbSummary;
  incoming: BackupSummary;
}

/** A restore candidate as the list shows it: this device's own snapshot, or a
 *  copy in the cloud backup folder, named by the device that made it. */
export interface ListedBackup extends BackupInfo {
  source: 'local' | 'cloud';
  device: string | null;
}

/** The cloud backup folder as Settings shows it. Per machine: this lives in
 *  userData/cloud-backup.json, never in the database, so a restore cannot
 *  bring in another device's folder or name. */
export interface CloudStatus {
  folder: string | null; // the "House Budget" folder inside the one picked
  device: string | null;
  ready: boolean; // folder set AND its marker file is there
  lastCopyAt: string | null;
  lastError: string | null;
}

/** What happened to the cloud copy after a local backup succeeded. */
export type CloudCopyResult =
  | { state: 'off' }
  | { state: 'copied' }
  | { state: 'failed'; error: string };


/* ---------- 5. CI  ---------------------------------------------- */

export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'none' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'downloaded'; version: string }
  | { state: 'error'; message: string }
/* ---------- Bank connection (main/ipc/bankSync.ts) ------------------------- */

/** What Settings shows of the BankSync connection. The API key itself never
 *  reaches the renderer. */
export interface BankSyncStatus {
  /** False when the computer has no keychain: nothing can be saved. */
  encryptionAvailable: boolean;
  hasKey: boolean;
  /** The accounts the key could read when last asked. 'label' is the name
   *  the user gave the account, or else 'bankLabel', BankSync's own. */
  accounts: Array<{
    key: string; label: string; bankLabel: string; currency: string | null; linkedAccountId: number | null;
  }>;
}
