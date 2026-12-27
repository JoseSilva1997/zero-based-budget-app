/* ============================================================
   Import engine test: the pure pieces of "Upload transactions" between the
   parsed rows and the database.

   1. Fingerprints: the stable identity a statement row keeps across uploads,
      so a re-upload is recognised as already imported.
   2. The classifier: TF-IDF over the descriptor and the bank's signals, then
      kNN, predicting a category or a transfer, with a confidence. Trained on
      invented descriptors here, never on anyone's statements.
   3. Labels: what the review says about a row, and what that row is
      effectively (category, name, kind, ticked) from its labels and your
      decisions.

   Requires a prior `npm run build` (loads build/main/import/**).
   Run with (ELECTRON_RUN_AS_NODE must be unset so require('electron').app works):
     npx electron tests/import-engine-electron.cjs
   ============================================================ */
const { app } = require('electron');
const path = require('path');

app.disableHardwareAcceleration();

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function eq(a, b, msg) {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja !== jb) throw new Error(`${msg}: got ${ja}, want ${jb}`);
}

const root = path.join(__dirname, '..');
const imp = (...p) => require(path.join(root, 'build', 'main', 'import', ...p));

/** A parsed row with only what a test cares about filled in. */
function row(fields) {
  return {
    rowIndex: 0,
    postedOn: '2026-09-02',
    spentOn: '2026-09-02',
    amountCents: 1250,
    direction: 'debit',
    descriptorRaw: 'TESCO STORES 2656',
    descriptorClean: 'TESCO STORES',
    features: {},
    raw: {},
    ...fields,
  };
}

app.whenReady().then(() => {
  let code = 0;
  try {
    /* ---- fingerprints ---- */
    {
      const { fingerprintRows } = imp('fingerprint.js');
      const coffee = row({ descriptorRaw: 'CAFE NERO', amountCents: 320 });
      const shop = row({ descriptorRaw: 'TESCO STORES 2656' });
      const [a1, a2] = fingerprintRows(7, [coffee, shop]);
      const [b1] = fingerprintRows(7, [{ ...coffee, rowIndex: 40, descriptorClean: 'renamed' }]);
      eq(b1, a1, 'the same row in another file has the same fingerprint, wherever it sits');
      assert(a1 !== a2, 'different rows differ');
      assert(typeof a1 === 'string' && a1.length >= 32, 'a fingerprint is a hash string');

      // Two identical coffees on one day are two rows, told apart by order.
      const [c1, c2] = fingerprintRows(7, [coffee, coffee]);
      assert(c1 !== c2, 'identical rows in one file get different fingerprints');
      eq(c1, a1, 'the first of them is the lone coffee');
      eq(fingerprintRows(7, [shop, coffee, coffee])[2], c2, 'the second keeps its number when other rows come between');

      const changed = (f) => fingerprintRows(7, [{ ...coffee, ...f }])[0] !== a1;
      assert(fingerprintRows(8, [coffee])[0] !== a1, 'another account differs');
      assert(changed({ spentOn: '2026-09-03' }), 'another date differs');
      assert(changed({ amountCents: 321 }), 'another amount differs');
      assert(changed({ direction: 'credit' }), 'another direction differs');
      assert(changed({ descriptorRaw: 'CAFE NERO 2' }), 'another raw descriptor differs');
    }

    /* ---- the classifier ---- */
    {
      const { train } = imp('classifier.js');
      const GROCERIES = 11;
      const EATING_OUT = 12;
      const ex = (descriptorClean, label, more = {}) => ({
        descriptorClean, features: {}, accountId: 1, amountCents: 1500, label, ...more,
      });
      const model = train([
        ex('TESCO STORES', GROCERIES),
        ex('TESCO EXPRESS', GROCERIES),
        ex('SAINSBURYS S/MKTS', GROCERIES),
        ex('PIZZA EXPRESS', EATING_OUT),
        ex('NANDOS LONDON', EATING_OUT),
      ]);
      const guess = model.predict({ descriptorClean: 'TESCO STORES', features: {}, accountId: 1, amountCents: 1500 });
      eq(guess && guess.label, GROCERIES, 'a known shop is predicted as its category');
      assert(guess.confidence > 0.9 && guess.confidence <= 1, `and confidently (${guess && guess.confidence})`);

      const q = (descriptorClean, more = {}) => ({ descriptorClean, features: {}, accountId: 1, amountCents: 1500, ...more });
      eq(model.predict(q('DENTIST SMILES')), null, 'a descriptor like nothing seen has no prediction');
      eq(train([]).predict(q('TESCO STORES')), null, 'nothing learned, nothing predicted');

      // A partial resemblance is a weaker guess than an exact one.
      const loose = model.predict(q('TESCO PETROL'));
      eq(loose.label, GROCERIES, 'a shared word still points at the category');
      assert(loose.confidence < guess.confidence, 'but less confidently');

      // Transfers are a class of their own.
      const withTransfers = train([
        ex('TESCO STORES', GROCERIES),
        ex('ALEX EXAMPLE', 'transfer', { features: { type: 'Faster payment' } }),
        ex('SAM EXAMPLE', 'transfer', { features: { type: 'Faster payment' } }),
      ]);
      eq(withTransfers.predict(q('ALEX EXAMPLE', { features: { type: 'Faster payment' } })).label, 'transfer', 'a transfer is predicted as one');

      // The bank's own signals and the account tell apart one descriptor.
      const amazon = train([
        ex('AMAZON', GROCERIES, { features: { category: 'Groceries' } }),
        ex('AMAZON', GROCERIES, { features: { category: 'Groceries' } }),
        ex('AMAZON', EATING_OUT, { features: { category: 'Eating out' } }),
        ex('AMAZON', EATING_OUT, { features: { category: 'Eating out' } }),
      ]);
      eq(amazon.predict(q('AMAZON', { features: { category: 'Eating out' } })).label, EATING_OUT, "the bank's category breaks a tie");
      const byAccount = train([
        ex('PAYPAL', GROCERIES, { accountId: 1 }), ex('PAYPAL', GROCERIES, { accountId: 1 }),
        ex('PAYPAL', EATING_OUT, { accountId: 2 }), ex('PAYPAL', EATING_OUT, { accountId: 2 }),
      ]);
      eq(byAccount.predict(q('PAYPAL', { accountId: 2 })).label, EATING_OUT, 'so does the account');

      // Neighbours that disagree make an unsure guess.
      const split = train([ex('CORNER SHOP', GROCERIES), ex('CORNER SHOP', GROCERIES), ex('CORNER SHOP', EATING_OUT)]);
      const unsure = split.predict(q('CORNER SHOP'));
      eq(unsure.label, GROCERIES, 'the majority wins');
      assert(unsure.confidence < 0.7, `with a lower confidence (${unsure.confidence})`);
    }

    /* ---- the thresholds ---- */
    {
      const { HIGH_CONFIDENCE, LOW_CONFIDENCE } = imp('classifier.js');
      assert(0 < LOW_CONFIDENCE && LOW_CONFIDENCE < HIGH_CONFIDENCE && HIGH_CONFIDENCE <= 1, 'LOW is below HIGH, both within 0..1');
    }

    /* ---- labels and what a row effectively is ---- */
    {
      const { assessRow, maybeTransfer, LABELS } = imp('labels.js');
      const { HIGH_CONFIDENCE, LOW_CONFIDENCE } = imp('classifier.js');
      const GROC = 11;
      const sure = { label: GROC, confidence: 0.95 };
      const facts = (more = {}) => ({
        monthKey: '2026-09',
        spentOn: '2026-09-04',
        direction: 'debit',
        descriptorClean: 'TESCO STORES',
        parseError: null,
        notCompleted: false,
        alreadyImported: false,
        duplicates: 0,
        prediction: sure,
        inMonth: (id) => id === GROC,
        stored: { categoryId: null, name: null, kind: null, included: null, linkedEntryId: null },
        ...more,
      });
      const keys = (r) => r.labels.map((l) => l.key);
      const stored = (s) => ({ stored: { categoryId: null, name: null, kind: null, included: null, linkedEntryId: null, ...s } });

      // A confident prediction in a planned category is simply ticked.
      const plain = assessRow(facts());
      eq(keys(plain), ['ok'], 'a confident, planned, in-month spend is ok');
      eq(plain.labels[0].severity, 'none', 'ok is no chip');
      eq([plain.categoryId, plain.name, plain.kind, plain.included], [GROC, 'TESCO STORES', 'spend', true], 'and ticked with the prediction and the cleaned name');

      // Your decisions win over the prediction.
      const mine = assessRow(facts(stored({ categoryId: 12, name: 'Weekly shop', included: 0 })));
      eq([mine.categoryId, mine.name, mine.included], [12, 'Weekly shop', false], 'stored category, name and tick win');
      eq(keys(mine), ['not_in_month'], 'a chosen category with no plan line this month says so');
      const unplanned = assessRow(facts({ prediction: { label: 13, confidence: 0.95 } }));
      eq([unplanned.categoryId, keys(unplanned), unplanned.included], [null, ['uncategorised'], false], 'one with no plan line is never suggested, however sure');

      // Confidence bands.
      const unsure = assessRow(facts({ prediction: { label: GROC, confidence: (HIGH_CONFIDENCE + LOW_CONFIDENCE) / 2 } }));
      eq([keys(unsure), unsure.categoryId, unsure.included], [['low_confidence'], GROC, false], 'a middling guess is pre-filled, flagged and unticked');
      eq(unsure.labels[0], { key: 'low_confidence', severity: 'warn', text: 'Check category' }, 'with its chip');
      const wild = assessRow(facts({ prediction: { label: GROC, confidence: LOW_CONFIDENCE / 2 } }));
      eq([keys(wild), wild.categoryId, wild.included], [['uncategorised'], null, false], 'a wild guess is no category');
      // A first import is mostly rows like this, so the chip is a warning
      // (Lantern Amber), not a refusal; the tick still waits for a category.
      eq(wild.labels[0], { key: 'uncategorised', severity: 'warn', text: 'No category' }, 'with an amber chip');
      eq(assessRow(facts({ prediction: null, duplicates: 1, ...stored({ included: 1 }) })).included, false, 'and no tick counts until a category is picked');
      eq(assessRow(facts({ prediction: null })).labels[0].text, 'No category', 'nor is no guess');
      const picked = assessRow(facts({ prediction: null, ...stored({ categoryId: GROC }) }));
      eq([keys(picked), picked.included], [['ok'], true], 'picking a category makes it ok and ticked');
      const forced = assessRow(facts({ prediction: null, ...stored({ included: 1 }) }));
      eq(forced.included, false, 'a tick without a category does not count');

      // Transfers.
      const guess = { prediction: { label: 'transfer', confidence: 0.9 } };
      const guessed = assessRow(facts(guess));
      eq([keys(guessed), guessed.kind, guessed.included], [['uncategorised'], 'spend', false], 'a guessed transfer waits for you, however sure the guess');
      eq([maybeTransfer(facts(guess)), maybeTransfer(facts({ prediction: { label: 'transfer', confidence: LOW_CONFIDENCE / 2 } })), maybeTransfer(facts())], [true, false, false], 'and is offered as one, unless the guess is wild');
      eq([stored({ kind: 'spend' }), stored({ categoryId: GROC }), stored({ linkedEntryId: 5 }), { ownTransfer: true }].map((x) => maybeTransfer(facts({ ...guess, ...x }))), [false, false, false, false], 'but not once it is decided');
      const own = assessRow(facts({ prediction: null, ownTransfer: true }));
      eq([keys(own), own.kind, own.included], [['transfer'], 'transfer', false], 'one between your own accounts is a transfer, unticked');
      eq(assessRow(facts({ ownTransfer: true, ...stored({ kind: 'spend', categoryId: GROC, included: 1 }) })).included, true, 'unless you say it is a spend');
      const back = assessRow(facts({ prediction: { label: 'transfer', confidence: 0.9 }, ...stored({ kind: 'spend', categoryId: GROC, included: 1 }) }));
      eq([keys(back), back.kind, back.included], [['ok'], 'spend', true], 'switched back to spend, it can be ticked');
      const marked = assessRow(facts(stored({ kind: 'transfer' })));
      eq([keys(marked), marked.kind], [['transfer'], 'transfer'], 'you can mark a spend a transfer');
      // A transfer writes nothing, so a category, a duplicate or the month says nothing about it.
      const busy = { ownTransfer: true, prediction: { label: 'transfer', confidence: (HIGH_CONFIDENCE + LOW_CONFIDENCE) / 2 }, duplicates: 1, spentOn: '2026-10-02' };
      eq(keys(assessRow(facts(busy))), ['transfer'], 'a transfer shows only its own chip');
      eq(keys(assessRow(facts({ ...busy, direction: 'credit', descriptorClean: 'ALEX EXAMPLE' }))), ['transfer'], 'and so does a transfer in');

      // A month takes dates anywhere in the month before as well as its own:
      // its budget is made on the last Friday of that month.
      for (const on of ['2026-08-01', '2026-08-30', '2026-08-31', '2026-09-01', '2026-09-30']) {
        const r = assessRow(facts({ spentOn: on }));
        eq([keys(r), r.included], [['ok'], true], `${on} is in September's month`);
      }
      eq(keys(assessRow(facts({ monthKey: '2027-01', spentOn: '2026-12-15' }))), ['ok'], "December is in January's month, across the year");
      eq(keys(assessRow(facts({ monthKey: '2027-01', spentOn: '2026-11-30' }))), ['out_of_month'], "but November is not");
      eq(keys(assessRow(facts({ spentOn: '2026-07-31' }))), ['out_of_month'], 'two months back is outside the month');
      eq(keys(assessRow(facts({ spentOn: '2026-10-01' }))), ['out_of_month'], 'and so is the month after');
      eq(keys(assessRow(facts({ direction: 'credit', descriptorClean: 'HM ONLINE', refundTarget: 'same_month', spentOn: '2026-08-20' }))), ['refund'], 'money in from the month before is in the month too');

      // Out of month and duplicates warn and start unticked; a tick overrides.
      const early = assessRow(facts({ spentOn: '2026-07-30' }));
      eq([keys(early), early.included], [['out_of_month'], false], 'outside the month is a warning');
      eq(assessRow(facts({ spentOn: '2026-07-30', ...stored({ included: 1 }) })).included, true, 'that you can tick through');
      const dup = assessRow(facts({ duplicates: 2 }));
      eq([keys(dup), dup.labels[0].text, dup.included], [['possible_duplicate'], 'Possible duplicate', false], 'a possible duplicate starts unticked');

      // Linked to an existing entry: never imported again.
      eq(assessRow(facts({ duplicates: 1, ...stored({ linkedEntryId: 5, included: 1 }) })).included, false, 'a linked row is never ticked');

      // Hard blocks can't be ticked, whatever is stored, and say nothing else.
      for (const [more, key, text] of [
        [{ alreadyImported: true }, 'already_imported', 'Already imported'],
        [{ parseError: 'Value "x" is not an amount', direction: null }, 'parse_error', "Couldn't read"],
        [{ notCompleted: true }, 'not_completed', 'Not completed'],
      ]) {
        const r = assessRow(facts({ ...more, duplicates: 1, ...stored({ included: 1 }) }));
        eq([keys(r), r.included], [[key], false], `${key} blocks the row`);
        eq([r.labels[0].severity, r.labels[0].text], ['block', text], `${key}'s chip`);
      }

      // Several labels at once.
      eq(keys(assessRow(facts({ spentOn: '2026-10-01', duplicates: 1, prediction: { label: GROC, confidence: 0.4 } }))).sort(),
        ['low_confidence', 'out_of_month', 'possible_duplicate'], 'a row can carry several labels');

      // Teaching without importing: an unticked spend whose category you
      // picked trains the classifier on confirm, though it writes no entry.
      const teaches = (more) => assessRow(facts(more)).teaches;
      eq(teaches(stored({ categoryId: GROC, included: 0 })), true, 'a category you picked, unticked, teaches');
      eq(teaches({ prediction: null, ...stored({ categoryId: GROC, included: 0 }) }), true, 'whatever the row started as');
      eq(teaches(stored({ categoryId: 12, included: 0 })), true, 'including a corrected guess');
      eq(teaches({ duplicates: 1, ...stored({ categoryId: GROC }) }), true, 'a possible duplicate left unticked teaches');
      eq(teaches({ spentOn: '2026-07-30', ...stored({ categoryId: GROC }) }), true, 'and so does a row outside the month');
      eq(teaches(stored({ categoryId: GROC })), false, 'a ticked row is imported, not only taught');
      eq(teaches(stored({ included: 0 })), false, 'an unticked guess you never chose does not teach');
      eq(teaches({ prediction: null, ...stored({ included: 0 }) }), false, 'nor does a row with no category');
      eq(teaches(stored({ categoryId: GROC, kind: 'transfer' })), false, 'a transfer teaches transfer, not its category');
      eq(teaches({ prediction: { label: 'transfer', confidence: 0.9 }, ...stored({ categoryId: GROC, included: 0 }) }), true, 'your category beats a guess that it is a transfer');
      eq(teaches({ duplicates: 1, ...stored({ categoryId: GROC, linkedEntryId: 5 }) }), false, 'a matched row teaches through its entry');
      for (const more of [{ alreadyImported: true }, { notCompleted: true }]) {
        eq(teaches({ ...more, ...stored({ categoryId: GROC, included: 0 }) }), false, `a blocked row does not teach (${Object.keys(more)[0]})`);
      }

      // Money in: a refund, money back, or a plain "Money in".
      const credit = (more = {}) => assessRow(facts({ direction: 'credit', descriptorClean: 'HM ONLINE', ...more }));
      const inOut = (r) => [keys(r), r.included, r.writesAs, r.categoryId];
      eq(inOut(credit({ refundTarget: 'same_month' })), [['refund'], true, 'refund', null], "a refund of this month's purchase is ticked, written as a refund");
      eq(inOut(credit({ refundTarget: 'earlier_month' })), [['money_back'], true, 'money_back', null], "of an earlier month's, as money back");
      eq(inOut(credit({ refundTarget: null })), [['credit'], false, 'money_back', null], 'money in with no purchase starts unticked');
      eq(credit({ refundTarget: null }).labels[0], { key: 'credit', severity: 'warn', text: 'Money in' }, 'with an amber "Money in" chip');
      eq(credit({ refundTarget: null, ...stored({ included: 1 }) }).included, true, 'and can be ticked, as money back');
      eq(inOut(credit({ refundTarget: 'skipped', ...stored({ included: 1 }) })), [['purchase_skipped'], false, null, null], "a refund of a purchase that isn't imported can't be ticked");
      eq(inOut(credit({ refundTarget: 'same_month', ...stored({ included: 0 }) })), [['refund'], false, 'refund', null], 'a refund can be unticked');
      eq(keys(credit({ refundTarget: 'same_month', spentOn: '2026-10-02' })), ['refund', 'out_of_month'], 'outside the month it says so');
      eq(credit({ refundTarget: 'same_month', spentOn: '2026-10-02' }).included, false, 'and starts unticked');
      eq(inOut(credit({ refundTarget: 'same_month', ...stored({ kind: 'transfer' }) })), [['transfer'], false, null, null], 'money in marked a transfer writes nothing');
      eq(keys(credit({ prediction: { label: 'transfer', confidence: 0.9 } })), ['credit'], 'a guessed transfer in waits too');
      eq(credit({ refundTarget: 'same_month', prediction: { label: 'transfer', confidence: 0.9 } }).included, false, 'and is not taken for a refund unasked');
      eq(credit({ ...stored({ categoryId: GROC, included: 0 }) }).teaches, false, 'money in never teaches');
      eq(credit({ refundTarget: 'same_month', duplicates: 1 }).labels.map((l) => l.key), ['refund'], 'and is never a possible duplicate');

      // The catalogue covers every label with display text.
      eq(Object.keys(LABELS).sort(), ['already_imported', 'credit', 'low_confidence', 'money_back', 'not_completed', 'not_in_month', 'ok', 'out_of_month', 'parse_error', 'possible_duplicate', 'purchase_skipped', 'refund', 'transfer', 'uncategorised'], 'every label is catalogued');
      eq(LABELS.not_in_month.text, "Not in this month's plan", 'not_in_month copy');
      eq(LABELS.out_of_month.text, 'Outside this month', 'out_of_month copy');
      eq(LABELS.transfer.severity, 'info', 'a transfer is info');
    }

    /* ---- transfers between your own accounts ---- */
    {
      const { learnPartners, pairTransfers, namedAccount } = imp('transfers.js');
      let next = 0;
      const move = (accountId, on, pounds, features = {}, marked = false) =>
        ({ id: ++next, accountId, on, cents: Math.abs(pounds) * 100, direction: pounds < 0 ? 'debit' : 'credit', features, marked, freed: false, raw: '', name: '', names: null });
      const pairs = (...m) => { const got = pairTransfers(m).matches; return m.map((x) => { const t = got.get(x.id); return t ? [t.accountId, t.on] : null; }); };
      eq(pairs(move(1, '2026-09-04', -50), move(2, '2026-09-05', 50)), [[2, '2026-09-05'], [1, '2026-09-04']], 'the same amount out of one account and into another is a transfer');
      eq(pairs(move(1, '2026-09-08', -50), move(2, '2026-09-10', 50)), [null, null], 'not two days later');
      eq(pairs(move(1, '2026-09-04', -50), move(2, '2026-09-07', 50)), [[2, '2026-09-07'], [1, '2026-09-04']], 'but Friday to Monday is one day');
      eq(pairs(move(1, '2026-09-07', -50), move(2, '2026-09-05', 50)), [[2, '2026-09-05'], [1, '2026-09-07']], 'and Saturday to Monday, whichever side is first');
      eq([['04', '06'], ['04', '08'], ['03', '07']].map(([a, b]) => pairs(move(1, '2026-09-' + a, -50), move(2, '2026-09-' + b, 50))[0]), [null, null, null], 'not Friday to Sunday or Tuesday, nor Thursday to Monday');
      {
        const [d, c, late] = [move(1, '2026-09-08', -50, {}, true), move(2, '2026-09-11', 50), move(2, '2026-09-12', 50)];
        const got = pairTransfers([d, c, late]);
        eq([got.matches.size, got.options.get(d.id)], [0, [c.id]], 'though one three days away is offered');
        eq(pairs(d, { ...c, marked: true })[0], [2, '2026-09-11'], 'and pairs when you mark both');
        const [real, shop, arrival] = [move(1, '2026-09-08', -50), move(3, '2026-09-11', -50), move(2, '2026-09-11', 50)];
        eq(pairs(real, shop, arrival), [null, null, null], 'and is a rival, so a payment on the day does not take its place');
        eq(pairs({ ...shop, raw: '1234 05SEP26 CD THE PUB' }, arrival), [null, null], 'a card payment never pairs, told by its wording when the bank gives no type');
      }
      eq(pairs(move(1, '2026-09-04', -50), move(2, '2026-09-04', 51)), [null, null], 'nor another amount');
      eq(pairs(move(1, '2026-09-04', -50), move(1, '2026-09-04', 50)), [null, null], 'nor within one account');
      for (const f of [{ type: 'DEB' }, { type: 'POS' }, { type: 'DD' }, { type: 'Card payment' }, { type: 'ATM' }, { category: 'Groceries' }]) {
        eq(pairs(move(1, '2026-09-04', -50, f), move(2, '2026-09-04', 50)), [null, null], `${JSON.stringify(f)} is never a transfer`);
      }
      eq(pairs(move(1, '2026-09-04', -50, { type: 'Faster payment', category: 'Transfers' }), move(2, '2026-09-04', 50, { type: 'FPI' }))[0], [2, '2026-09-04'], 'a bank payment can be');
      eq(pairs(move(1, '2026-09-04', -50, { category: 'uncategorized' }), move(2, '2026-09-04', 50, { category: 'uncategorized' }))[0], [2, '2026-09-04'], "and so can a bank feed's uncategorized row");
      eq(pairs(move(1, '2026-09-04', -50, { type: 'DEB' }, true), move(2, '2026-09-04', 50))[0], [2, '2026-09-04'], 'and so can anything you marked');
      eq(pairs(move(1, '2026-09-04', -50), move(1, '2026-09-05', -50), move(2, '2026-09-05', 50)), [null, null, null], 'two payments that fit one arrival are left for you');
      eq(pairs(move(1, '2026-09-04', -50), move(1, '2026-09-06', -50), move(2, '2026-09-04', 50), move(2, '2026-09-06', 50)), [[2, '2026-09-04'], [2, '2026-09-06'], [1, '2026-09-04'], [1, '2026-09-06']], 'two of each pair up by date');

      // Your word, then names, settle what the amounts alone leave open.
      const as = (name, m, more = {}) => ({ ...m, name, ...more });
      const other = (movements, partners) => { const { matches } = pairTransfers(movements, partners); return movements.map((x) => matches.get(x.id)?.otherId ?? null); };
      {
        const [a, b, c] = [move(1, '2026-09-04', -50, {}, true), move(1, '2026-09-05', -50), move(2, '2026-09-05', 50)];
        eq(other([a, b, c]), [c.id, null, a.id], 'a half you marked takes its only possible partner');
        const d = move(3, '2026-09-04', 50);
        eq(other([a, { ...c, freed: true }]), [null, null], 'nor one you said is not a transfer');
        eq(pairTransfers([a, { ...c, freed: true }]).options.get(a.id), [c.id], 'though that is still offered');
        eq(other([a, c, d]), [null, null, null], 'nor one of two');
        eq(pairTransfers([a, c, d]).options.get(a.id), [d.id, c.id], 'which are offered, closest first');
        eq(other([a, { ...c, marked: true }, d]), [c.id, a.id, null], 'and marking one settles it, though the other is closer');
      }
      {
        const past = ['2026-07-04', '2026-08-04'].flatMap((on, i) => [as('SAM EXAMPLE 12', move(1, on, -30 - i)), as('FROM SAM', move(2, on, 30 + i))]);
        const learned = learnPartners(past, pairTransfers(past).matches);
        eq([...learned.values()], [2, 1], 'a name seen twice with one account is learned, on both sides');
        const [sam, shop, c] = [as('SAM EXAMPLE 99', move(1, '2026-09-04', -50)), as('THE PUB', move(3, '2026-09-04', -50)), move(2, '2026-09-04', 50)];
        eq(other([sam, shop, c]), [null, null, null], 'two ways to pair');
        eq(other([sam, shop, c], learned), [c.id, null, sam.id], 'are settled by the name');
        eq(other([sam], learned), [null], 'but a name alone makes no transfer');
        eq(other([sam, move(3, '2026-09-04', 50)], learned), [null, null], 'nor one with an account it never goes to');
        eq(learnPartners(past.slice(0, 2), pairTransfers(past.slice(0, 2)).matches).size, 0, 'once is not enough');
        const mixed = [...past, as('SAM EXAMPLE', move(1, '2026-06-04', -90)), move(3, '2026-06-04', 90)];
        eq(learnPartners(mixed, pairTransfers(mixed).matches).has('1|debit|sam example'), false, 'nor is a name that goes to two accounts');
        const n = move(1, '2026-09-04', -50, {}); n.names = 2;
        eq(other([n, shop, c]), [c.id, null, n.id], 'an account number settles it too');
      }

      const known = [{ id: 1, account_identifier: '600000-11112222' }, { id: 2, account_identifier: '33334444' }, { id: 3, account_identifier: null }];
      eq(namedAccount('From A/C 11112222 , Via Mobile Xfer', 2, known), 1, 'an account number of yours names the account');
      eq([namedAccount('25AUG A/C 11112222', 1, known), namedAccount('From A/C 99998888', 2, known), namedAccount('REF 111122223', 2, known)], [null, null, null], "but not the row's own, a stranger's, or part of a longer number");
    }

    /* ---- refunds: which purchase money in gives back for ---- */
    {
      const { merchantWords, merchantLikeness, rankPurchases, REFUND_WINDOW_DAYS } = imp('refunds.js');
      const words = (t) => [...merchantWords(t)];
      eq(words('H&M HENNES ONLINE 4471'), ['hm', 'hennes'], "'&' joins, references and shop words go");
      eq(words('H & M'), ['hm'], 'with or without spaces');
      eq(words('ZARA.COM REFUND'), ['zara'], 'domains and refund words go');
      eq(words('4321 05OCT26 CD , ACME DIRECT , SPRINGFIELD GB'), ['acme', 'direct', 'springfield'], 'card codes and dates go');
      eq(merchantLikeness(merchantWords('ACME DIRECT'), merchantWords('ACME')), 1, 'one shared word out of the shorter name is a full match');
      eq(merchantLikeness(merchantWords('ACME'), merchantWords('ZARA')), 0, 'no shared word is no match');
      eq(REFUND_WINDOW_DAYS, 90, 'refunds look back 90 days');

      const purchase = (id, spentOn, amountCents, name, remainingCents = amountCents) =>
        ({ ref: { kind: 'entry', id }, spentOn, amountCents, remainingCents, names: [name] });
      const refund = { spentOn: '2026-10-12', amountCents: 5000, descriptor: 'HM ONLINE' };
      const ids = (list) => list.map((p) => p.ref.id);
      eq(ids(rankPurchases(refund, [
        purchase(1, '2026-10-05', 10000, 'H&M'),
        purchase(2, '2026-10-08', 10000, 'H&M'),
        purchase(3, '2026-10-09', 10000, 'ZARA'),
        purchase(4, '2026-10-10', 4000, 'H&M'),
        purchase(5, '2026-10-11', 10000, 'H&M', 3000),
        purchase(6, '2026-10-13', 10000, 'H&M'),
        purchase(7, '2026-07-13', 10000, 'H&M'),
        purchase(8, '2026-07-14', 10000, 'H&M'),
      ])), [2, 1, 8], 'same shop, enough left, in the window and not after it; most recent first');
      eq(ids(rankPurchases(refund, [purchase(1, '2026-10-12', 5000, 'HM')])), [1], 'a purchase the same day, refunded in full');
      eq(ids(rankPurchases({ ...refund, descriptor: 'HM HENNES' }, [
        purchase(1, '2026-10-11', 9000, 'HM HOME'),
        { ...purchase(2, '2026-10-01', 9000, 'Shirts'), names: ['Shirts', 'H&M HENNES'] },
      ])), [2, 1], 'the closer name wins over the more recent; any of its names will do');
    }

    /* ---- which account a statement is for: the guess at Review ---- */
    {
      const { guessStatementAccount } = imp('pipeline.js');
      const natwest = (number) => [
        'Date,Type,Description,Value,Balance,Account Name,Account Number',
        `29 Sep 2026,POS,"4321 28SEP26 CD , DELI AB1 , SPRINGFIELD GB",-2.50,850.50,Example,${number}`,
      ].join('\n');
      const monzo = [
        'ID,Created,Title,Subtitle,Amount,Currency,Categories',
        'tx_0000ZZZZ1111111111111111,"28/10/26, 09:08",Example Rail,,-9.75,GBP,transport',
      ].join('\n');
      const acc = (id, preset, account_identifier = null) => ({ id, preset, account_identifier });
      const household = [
        acc(1, 'natwest', '600000-11112222'),
        acc(2, 'natwest', '600000-33334444'),
        acc(3, 'monzo'),
        acc(4, null),
      ];
      eq(guessStatementAccount(natwest('600000-33334444'), household), 2, 'the account whose bank reads the file and whose number it names');
      eq(guessStatementAccount(natwest('600000-99990000'), household), null, 'a number no account has recorded is no guess');
      eq(guessStatementAccount(natwest('600000-11112222'), [acc(1, 'natwest'), acc(2, 'natwest')]), null, 'nor is a number when no account has recorded one yet');
      eq(guessStatementAccount(monzo, household), 3, 'a file that names no account: the one account on that format');
      eq(guessStatementAccount(monzo, [...household, acc(5, 'monzo')]), null, 'two accounts on that format is no guess');
      eq(guessStatementAccount(natwest('600000-33334444'), [acc(1, 'lloyds'), acc(2, null)]), null, 'no account on the format is no guess');
      eq(guessStatementAccount('Some,Other,Header\n1,2,3', household), null, 'a header no preset reads is no guess');
      eq(guessStatementAccount('', household), null, 'nor is an empty file');
    }

    console.log('IMPORT_ENGINE_OK');
  } catch (err) {
    console.error('IMPORT_ENGINE_FAIL', err && err.stack ? err.stack : err);
    code = 1;
  } finally {
    app.exit(code);
  }
});
