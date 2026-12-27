/* ============================================================
   Income - a panel down the right edge, opened from the Total Income card.

   Add an income entry at the top (who, where it came from, how much), and
   below it everything already entered this month, editable in place. The card
   keeps the total; this is where the entries themselves live.
   ============================================================ */
import { useRef, useState } from 'react';
import { Avatar, EmptyState, FieldChip, Icons, MoneyInput, Sheet, TextInline } from './ui/index.js';
import { evalMoney, fmt, isExpr, moneyBackNote, monthIncome, monthLabel } from './lib/index.js';
import { useStore } from './store.jsx';

const WIDTH = { key: "income", width: 480, min: 400 };

function IncomeSheet({ mo, month, currency, members, dispatch, onClose }) {
  const { toast } = useStore();
  const [memberId, setMemberId] = useState(members[0] ? members[0].id : "");
  const [label, setLabel] = useState("");
  const [amt, setAmt] = useState("");
  const labelRef = useRef(null);
  const amtRef = useRef(null);
  const count = mo.incomes.length;

  const amtValue = evalMoney(amt);
  const amtPreview = isExpr(amt) ? amtValue : null;

  /* 'addIncome' only takes a member and creates a blank row, which the store
     hands back; the source and the amount go onto it in a second write. */
  const add = async () => {
    if (amtValue === null || amtValue <= 0) { amtRef.current && amtRef.current.focus(); return; }
    if (memberId === "") return;
    const typed = { label, amt };
    setLabel(""); setAmt("");
    const { ok, value } = await dispatch({ type: "addIncome", month, memberId });
    if (!ok || !value) { setLabel(typed.label); setAmt(typed.amt); return; }
    dispatch({ type: "updateIncome", month, id: value.id, patch: { label: typed.label.trim(), amount: amtValue } });
    requestAnimationFrame(() => labelRef.current && labelRef.current.focus());
  };

  /* No confirm dialog: a removed row is one member, one label and one number,
     and the toast can put all three back. */
  const removeIncome = (inc, memberName) => {
    dispatch({ type: "removeIncome", month, id: inc.id });
    // Money back came from an upload; putting it back means importing again.
    if (inc.kind === "money_back") { toast(`Removed money back ${inc.label ? `"${inc.label}"` : ""} for ${memberName}.`, "success"); return; }
    toast(`Removed ${inc.label ? `"${inc.label}"` : "income"} for ${memberName}.`, "success", {
      label: "Undo",
      onAct: async () => {
        const { ok, value } = await dispatch({ type: "addIncome", month, memberId: inc.memberId });
        if (!ok || !value) return;
        dispatch({ type: "updateIncome", month, id: value.id, patch: { label: inc.label || "", amount: inc.amount } });
      },
    });
  };

  const onEnter = (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } };

  return (
    <Sheet label="Income" className="quick-sheet" resize={WIDTH} closeLabel="Close income" onClose={onClose}
      head={
        <div className="qe-head-id">
          <div className="qe-head-title">Income</div>
          <div className="qe-head-sub">
            {monthLabel(month).mo} {monthLabel(month).yr} · <span className="num">{fmt(currency, monthIncome(mo))}</span> from <span className="num">{count}</span> {count === 1 ? "source" : "sources"}
          </div>
        </div>
      }>
      <div className="inc-form">
        <div className="qe-row">
          <span className="qe-label">Who</span>
          <select className="tinput tray qe-field inc-who" value={memberId} aria-label="Who this income belongs to"
            onChange={(e) => setMemberId(e.target.value)}>
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </div>
        <div className="qe-row">
          <span className="qe-label">Source</span>
          <input ref={labelRef} data-autofocus className="tinput tray qe-field" value={label} aria-label="Where this income comes from (optional)"
            placeholder="Source (optional)" autoComplete="off" onChange={(e) => setLabel(e.target.value)} onKeyDown={onEnter} />
        </div>
        <div className="qe-row">
          <span className="qe-label">Amount</span>
          <div className="qe-amt-cell">
            <input ref={amtRef} className="minput tray qe-field qe-amt-input" aria-label="Amount of income" inputMode="text"
              value={amt} onChange={(e) => setAmt(e.target.value)} placeholder={`${currency}0.00`} onKeyDown={onEnter} />
            {amtPreview !== null && <FieldChip tight>= {fmt(currency, amtPreview)}</FieldChip>}
          </div>
        </div>
        <button className="btn btn-sm btn-primary qe-log-btn" onClick={add}
          title={amtValue !== null && amtValue > 0 ? "Add this income" : "Enter an amount"}><Icons.plus size={14} /> Add income</button>
      </div>

      <div className="inc-list">
        <div className="eyebrow inc-list-head">This month</div>
        {count === 0 && <EmptyState icon={Icons.coins} inline panel={false}>No income entered yet for this month.</EmptyState>}
        {mo.incomes.map((inc) => {
          const m = members.find((x) => x.id === inc.memberId) || members[0];
          const who = m ? m.name : "this household";
          return (
            <div className="income-row inc-row" key={inc.id}>
              <div className="income-who">
                <Avatar member={m} />
                <select value={inc.memberId} aria-label="Who this income belongs to" className="sel income-member"
                  onChange={(e) => dispatch({ type: "updateIncome", month, id: inc.id, patch: { memberId: e.target.value } })}>
                  {members.map((mm) => <option key={mm.id} value={mm.id}>{mm.name}</option>)}
                </select>
              </div>
              <TextInline value={inc.label} className="income-label" col="incomeLabel" label="Income source" allowEmpty placeholder="Income"
                onCommit={(v) => dispatch({ type: "updateIncome", month, id: inc.id, patch: { label: v } })} />
              <MoneyInput value={inc.amount} currency={currency} col="income" label="Income amount"
                onCommit={(v) => dispatch({ type: "updateIncome", month, id: inc.id, patch: { amount: v } })} />
              <div className="row-actions row-actions-column">
                <button className="icon-btn row-icon is-delete" title="Remove" onClick={() => removeIncome(inc, who)}
                  aria-label={`Remove ${inc.label ? `"${inc.label}"` : "unnamed"} income of ${fmt(currency, inc.amount)} for ${who}`}><Icons.trash size={16} /></button>
              </div>
              {inc.kind === "money_back" && <div className="income-meta" data-income-meta={inc.id}>{moneyBackNote(inc)}</div>}
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}

export { IncomeSheet };
