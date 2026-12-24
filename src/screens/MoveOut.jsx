// Moving out: leaving date, unpaid rent, deductions and the deposit refund, in one place.
import { useEffect, useState } from 'react'
import { LogOut, Check } from 'lucide-react'
import { moveOut, settleMoveOut, rentState, settlement, isoDay, today } from '../store'
import { inr } from '../reminders'
import { Sheet, Field, Segmented, useToast } from '../ui'
import { useOwner } from './Owner'

/** Also used later for someone who has already left but isn't settled. */
export function MoveOutSheet({ tenant: t, open, onClose, onDone }) {
  const { payments, charges } = useOwner()
  const toast = useToast()
  const [f, setF] = useState({ date: '', dues: null, deductions: '', reason: '', method: 'UPI' })
  useEffect(() => {
    if (!open || !t) return
    setF({ date: t.movedOutOn || isoDay(today()), dues: null, deductions: t.settlement?.deductions || '', reason: t.settlement?.reason || '', method: 'UPI' })
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!t) return null

  const validDate = f.date >= t.joinedOn && f.date <= isoDay(today())
  const owed = validDate ? rentState({ ...t, active: false, movedOutOn: f.date, settledOn: null }, payments, 0, charges).amount : 0
  const dues = f.dues ?? owed
  const n = settlement({ deposit: t.deposit, dues, deductions: f.deductions })

  const save = (done) => {
    if (!validDate) return toast('Choose a leaving date between the move-in date and today.', { tone: 'danger' })
    if (n.deductions > 0 && !f.reason.trim()) return toast('Say what the deduction is for.', { tone: 'danger' })
    const settle = { dues, deductions: f.deductions, reason: f.reason, method: f.method, done }
    try {
      if (t.active) moveOut(t.id, { date: f.date, settle })
      else settleMoveOut(t.id, settle)
      toast(done ? `${t.name} is settled${t.active ? ' and moved out' : ''}` : `${t.name} moved out · deposit still to settle`, { tone: 'ok' })
      onClose()
      onDone?.()
    } catch (x) {
      toast(x.message, { tone: 'danger' })
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={t.active ? 'Move out' : 'Settle the deposit'} subtitle={t.name} size="sm">
      <div className="stack">
        <Field label="Leaving date" type="date" min={t.joinedOn} max={isoDay(today())} value={f.date} disabled={!t.active} onChange={(e) => setF({ ...f, date: e.target.value, dues: null })}
          hint={t.active ? 'Leaving later? Close this and set “Leaving on” in Edit details.' : undefined} />
        <Field label="Unpaid rent and charges (₹)" type="number" min="0" inputMode="numeric" value={dues} onChange={(e) => setF({ ...f, dues: e.target.value })}
          hint={owed ? `The app counts ${inr(owed)}. Change it if you agreed something else.` : 'Nothing is owed.'} />
        <Field label="Other deductions (₹)" type="number" min="0" inputMode="numeric" value={f.deductions} placeholder="0" onChange={(e) => setF({ ...f, deductions: e.target.value })} />
        {Number(f.deductions) > 0 && <Field label="What for?" value={f.reason} maxLength={200} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Broken lock, cleaning…" />}
        <dl className="sums">
          <div><dt>Deposit held</dt><dd>{inr(n.deposit)}</dd></div>
          <div><dt>Unpaid rent and charges</dt><dd>− {inr(n.dues)}</dd></div>
          <div><dt>Other deductions</dt><dd>− {inr(n.deductions)}</dd></div>
          <div className="total"><dt>{n.owes ? 'Resident still owes' : 'Refund to resident'}</dt><dd>{inr(n.owes || n.refund)}</dd></div>
        </dl>
        {(n.refund > 0 || n.owes > 0) && (
          <div className="field">
            <span className="field-label">{n.owes ? 'Received by' : 'Refunded by'}</span>
            <Segmented id="settle-method" value={f.method} onChange={(method) => setF({ ...f, method })} options={[['UPI', 'UPI'], ['Cash', 'Cash'], ['Bank transfer', 'Bank']]} />
          </div>
        )}
        <button className="btn primary lg" onClick={() => save(true)}>
          <Check size={17} /> {n.owes ? `${inr(n.owes)} received` : n.refund ? `${inr(n.refund)} refunded` : 'Settle'}{t.active ? ', move out' : ''}
        </button>
        {t.active && <button className="btn" onClick={() => save(false)}><LogOut size={15} /> Move out now, settle later</button>}
      </div>
    </Sheet>
  )
}
