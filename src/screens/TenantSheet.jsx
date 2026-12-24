import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Phone, MessageCircle, Mail, Bell, Check, FileText, Pencil, LogOut, ShieldCheck, Copy, Undo2, X, Send, Wallet, Trash2, Plus,
} from 'lucide-react'
import {
  addTenant, updateTenant, deleteTenant, moveBackIn, recordPayment, restoreWaived, addCharge, deleteCharge, undoPayment, logReminder, periodOf, nextPeriod, today, isoDay,
  monthlyDue, monthSum, allocate, rentChangeStart, billableMonths, settleUpTo,
} from '../store'
import { inr, monthName, fmtDate, ordinal, buildMessage, whatsappUrl, mailUrl, subjectFor, waNumber } from '../reminders'
import { Sheet, Avatar, Chip, Field, PhotoPick, DocPick, Lightbox, Segmented, useToast, listParent, listItem } from '../ui'
import { useOwner, ago } from './Owner'
import { BedField } from './Beds'
import { MoveOutSheet } from './MoveOut'

export const ID_TYPES = ['Aadhaar', 'PAN', 'Passport', 'Driving licence', 'Voter ID', 'College / office ID', 'Other']

export async function openDoc(doc, setLightbox) {
  if (!doc) return
  if (doc.type?.startsWith('image/')) return setLightbox({ src: doc.data, type: doc.type })
  // Always re-label the bytes as a PDF so the browser shows its PDF viewer and never runs it as a page.
  const bytes = await (await fetch(doc.data)).arrayBuffer()
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
  window.open(url, '_blank', 'noopener')
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

/* ---------------- resident detail ---------------- */
export function TenantSheet({ id, onClose }) {
  const { tenants, states, houseOf, payments, charges, remind, pay, lastReminder } = useOwner()
  const toast = useToast()
  const [lightbox, setLightbox] = useState(null)
  const [editing, setEditing] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [charging, setCharging] = useState(false)
  const t = tenants.find((x) => x.id === id)
  const live = t && states[t.id]
  // Remember the last resident + rent state so the sheet can animate closed even after they're deleted.
  const [keep, setKeep] = useState(null)
  useEffect(() => { if (t && live) setKeep({ t, s: live }) }, [t, live])
  const tt = t || keep?.t
  const s = live || keep?.s
  const h = tt && houseOf[tt.houseId]

  // Month-by-month history since move-in (latest first, last 12).
  const history = []
  const mineCharges = tt ? charges.filter((c) => c.tenantId === tt.id) : []
  if (tt && s) {
    const mine = payments.filter((p) => p.tenantId === tt.id)
    const cur = periodOf(tt.active || !tt.movedOutOn ? today() : new Date(tt.movedOutOn + 'T00:00:00'))
    const last = [cur, ...mine.map((p) => p.period)].sort().pop() // show advances too
    for (let p = tt.joinedOn.slice(0, 7); p <= last; p = nextPeriod(p)) {
      const sum = monthSum(tt, p, mine, mineCharges)
      history.unshift({ ...sum, pays: mine.filter((x) => x.period === p), extras: mineCharges.filter((c) => c.dueOn.slice(0, 7) === p), late: s.unpaid.includes(p) })
    }
  }
  const needs = s && ['overdue', 'today', 'soon'].includes(s.status)
  const r = tt && lastReminder[tt.id]

  return (
    <>
      <Sheet open={!!t} onClose={onClose} title="Resident" size="lg"
        footer={tt && (tt.active ? (
          <>
            <button className="btn" onClick={() => setEditing(true)}><Pencil size={15} /> Edit details</button>
            <button className="btn ghost danger-text" onClick={() => setLeaving(true)}><LogOut size={15} /> Move out</button>
          </>
        ) : (
          <>
            <button className="btn" onClick={() => {
              try {
                moveBackIn(tt.id)
                toast(`${tt.name} moved back in`)
              } catch (x) {
                toast(x.message + ' Edit their details first.', { tone: 'danger' })
              }
            }}>Move back in</button>
            <button className="btn ghost danger-text" onClick={async () => {
              if (!confirm(`Permanently delete ${tt.name}? Their details, photo, ID document and payment history will be erased. This can’t be undone.`)) return
              try {
                await deleteTenant(tt.id)
                onClose()
                toast(`${tt.name}’s data was erased`)
              } catch (x) {
                toast(x.message, { tone: 'danger' })
              }
            }}><Trash2 size={15} /> Delete permanently</button>
          </>
        ))}
      >
        {tt && (
          <motion.div variants={listParent} initial="initial" animate="animate" className="tenant">
            <motion.div variants={listItem} className="tenant-hero">
              <button className="tenant-photo" onClick={() => tt.photo && setLightbox({ src: tt.photo, type: 'image/jpeg' })} aria-label="View photo">
                <Avatar name={tt.name} src={tt.photo} size={92} />
              </button>
              <div>
                <h2>{tt.name}</h2>
                <p className="muted">{h?.name}{tt.room ? ` · Room ${tt.room}` : ''}</p>
                <Chip status={s.status} />
              </div>
            </motion.div>

            <motion.div variants={listItem} className="quick">
              <a href={`tel:${tt.phone}`} className="quick-btn"><Phone size={18} /><span>Call</span></a>
              <a href={`https://wa.me/${waNumber(tt.phone)}`} target="_blank" rel="noreferrer" className="quick-btn wa"><MessageCircle size={18} /><span>WhatsApp</span></a>
              <a href={tt.email ? `mailto:${tt.email}` : undefined} className={'quick-btn' + (tt.email ? '' : ' off')}><Mail size={18} /><span>Email</span></a>
              {tt.active && <button className="quick-btn" onClick={() => remind(tt.id)}><Bell size={18} /><span>Remind</span></button>}
            </motion.div>

            {tt.active && (
              <motion.div variants={listItem} className={'rent-card ' + s.status}>
                <div>
                  <p className="stat-label">{needs ? (s.status === 'overdue' ? 'Overdue' : 'Due') : 'Rent'}</p>
                  <p className="rent-amt">{inr(needs ? s.amount : s.next || monthlyDue(tt))}</p>
                  <p className="small">
                    {s.status === 'overdue' && `Since ${fmtDate(s.due)} · ${-s.days} days late${s.months > 1 ? ` · ${s.months} months` : ''}`}
                    {s.status === 'today' && 'Due today'}
                    {s.partPaid && ' · part paid'}
                    {s.status === 'soon' && `Due ${fmtDate(s.due, { weekday: 'short', day: 'numeric', month: 'short' })}`}
                    {s.status === 'paid' && `${monthName(periodOf(today()), true)} paid · next due ${fmtDate(s.due)}`}
                    {s.status === 'scheduled' && `Next due ${fmtDate(s.due)}`}
                  </p>
                  {r && <p className="small muted">Last reminded {ago(r.at)} via {r.channel}</p>}
                </div>
                <div className="rent-card-actions">
                  {needs ? <button className="btn" onClick={() => remind(tt.id)}><Bell size={15} /> Remind</button> : null}
                  <button className="btn" onClick={() => setCharging(true)}><Plus size={15} /> Add charge</button>
                  <button className={'btn' + (needs ? ' primary' : '')} onClick={() => pay(tt.id)}><Wallet size={15} /> {needs ? 'Record payment' : 'Record advance'}</button>
                </div>
              </motion.div>
            )}
            {!tt.active && (
              <motion.div variants={listItem} className={'rent-card ' + (tt.settledOn ? 'paid' : 'today')}>
                <div>
                  <p className="stat-label">{tt.settledOn ? 'Settled' : 'Deposit to settle'}</p>
                  {tt.settlement ? (
                    <>
                      <p className="rent-amt">{inr(tt.settlement.owes || tt.settlement.refund)}</p>
                      <p className="small">{tt.settlement.owes ? (tt.settledOn ? 'received from resident' : 'still owed by resident') : tt.settledOn ? 'refunded' : 'to refund'}{tt.settledOn && tt.settlement.method ? ` · ${tt.settlement.method} · ${fmtDate(tt.settledOn)}` : ''}</p>
                      <p className="small muted">Deposit {inr(tt.settlement.deposit)} − dues {inr(tt.settlement.dues)} − deductions {inr(tt.settlement.deductions)}{tt.settlement.reason ? ` (${tt.settlement.reason})` : ''}</p>
                    </>
                  ) : <p className="small">Moved out{tt.movedOutOn ? ` on ${fmtDate(tt.movedOutOn)}` : ''}</p>}
                </div>
                {!tt.settledOn && <div className="rent-card-actions"><button className="btn primary" onClick={() => setLeaving(true)}><Wallet size={15} /> Settle now</button></div>}
              </motion.div>
            )}

            <motion.div variants={listItem} className="info-grid">
              <Info label="Phone" value={tt.phone} />
              <Info label="Email" value={tt.email} />
              <Info label="Monthly rent" value={inr(tt.rent)} />
              <Info label="Due date" value={`${ordinal(tt.dueDay)} of every month`} />
              <Info label="Deposit" value={tt.deposit ? inr(tt.deposit) : '—'} />
              <Info label="Maintenance" value={tt.maintenance ? `${inr(tt.maintenance)} ${tt.maintenanceMonthly ? 'every month' : 'one-time'}` : '—'} />
              <Info label="Moved in" value={tt.joinedOn ? fmtDate(tt.joinedOn, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'} />
              {tt.leavingOn && tt.active && <Info label="Leaving on" value={fmtDate(tt.leavingOn, { day: 'numeric', month: 'short', year: 'numeric' })} />}
              <Info label="Occupation" value={tt.occupation} />
              <Info label="Reminders via" value={{ whatsapp: 'WhatsApp', email: 'Email', both: 'WhatsApp + Email' }[tt.channel]} />
              <Info label="Emergency contact" value={tt.emergencyName ? `${tt.emergencyName}${tt.emergencyPhone ? ' · ' + tt.emergencyPhone : ''}` : ''} wide />
              {tt.notes && <Info label="Notes" value={tt.notes} wide />}
            </motion.div>

            <motion.div variants={listItem}>
              <h4 className="sub-head"><ShieldCheck size={16} /> Documents</h4>
              <div className="docs">
                <button className="doc-tile" onClick={() => tt.photo && setLightbox({ src: tt.photo, type: 'image/jpeg' })} disabled={!tt.photo}>
                  {tt.photo ? <img src={tt.photo} alt="" /> : <span className="doc-missing"><X size={18} /></span>}
                  <span><strong>Photo</strong><small>{tt.photo ? 'Tap to view' : 'Not uploaded'}</small></span>
                </button>
                <button className="doc-tile" onClick={() => openDoc(tt.idDoc, setLightbox)} disabled={!tt.idDoc}>
                  {tt.idDoc ? (tt.idDoc.type.startsWith('image/') ? <img src={tt.idDoc.data} alt="" /> : <span className="doc-pdf"><FileText size={20} /></span>) : <span className="doc-missing"><X size={18} /></span>}
                  <span><strong>{tt.idType || 'ID proof'}</strong><small>{tt.idDoc ? 'Tap to view' : 'Not uploaded'}</small></span>
                </button>
              </div>
            </motion.div>

            {history.length > 0 && (
              <motion.div variants={listItem}>
                <h4 className="sub-head">Payment history</h4>
                {tt.active && s?.unpaid?.length > 1 && <CatchUp t={tt} unpaid={s.unpaid} />}
                <div className="history">
                  {history.slice(0, 12).map((m) => <Month key={m.period} m={m} t={tt} />)}
                </div>
              </motion.div>
            )}
          </motion.div>
        )}
      </Sheet>
      <Lightbox src={lightbox?.src} type={lightbox?.type} onClose={() => setLightbox(null)} />
      <MoveOutSheet tenant={tt} open={leaving} onClose={() => setLeaving(false)} />
      <ChargeSheet tenant={tt} open={charging} onClose={() => setCharging(false)} />
      {tt && <TenantFormSheet open={editing} onClose={() => setEditing(false)} tenant={tt} houseId={tt.houseId} />}
    </>
  )
}

/** One month in the payment history: what was charged, each payment, and what's left. */
function Month({ m, t }) {
  const toast = useToast()
  const { period, charge, paid, waived, balance, pays, extras, late } = m
  const full = charge > 0 && balance === 0
  const label = !charge && !paid
    ? 'Nothing to pay'
    : balance && paid ? `${inr(paid)} of ${inr(charge)} · ${inr(balance)} ${late ? 'still due' : 'to come'}`
    : balance ? `${inr(balance)} ${late ? 'not paid' : 'not due yet'}`
    : `${inr(paid)} received`
  return (
    <div className={'hist ' + (full ? 'paid' : late ? 'late' : 'open')}>
      <span className="hist-dot">{full ? <Check size={13} /> : null}</span>
      <div>
        <strong>{monthName(period)}</strong>
        <small>{label}</small>
        {pays.filter((p) => p.amount > 0).map((p) => (
          <span key={p.id} className="hist-line">
            {inr(p.amount)} · {p.method} · {fmtDate(p.paidOn)}
            <button className="link" onClick={() => { undoPayment(p.id); toast(`${inr(p.amount)} for ${monthName(period, true)} removed`) }}>Undo</button>
          </span>
        ))}
        {extras.map((c) => (
          <span key={c.id} className="hist-line">
            + {inr(c.amount)} {c.label}
            <button className="link" onClick={() => { deleteCharge(c.id); toast(`${c.label} removed`) }}>Remove</button>
          </span>
        ))}
        {waived > 0 && (
          <span className="hist-line">
            {inr(waived)} not collected
            <button className="link" onClick={() => { restoreWaived(t.id, period); toast(`${inr(waived)} is back on the dues`) }}>Still owed</button>
          </span>
        )}
      </div>
      {t.active && balance > 0 && (
        <button className="btn xs" onClick={() => {
          const made = recordPayment(t.id, { amount: balance, only: period })
          toast(`${inr(balance)} for ${monthName(period, true)} marked paid`, { tone: 'ok', action: { label: 'Undo', run: () => made.forEach((p) => undoPayment(p.id)) } })
        }}><Check size={13} /> Paid</button>
      )}
    </div>
  )
}

/** An extra, one-time amount: electricity, a lost key, one-time maintenance… */
function ChargeSheet({ tenant, open, onClose }) {
  const toast = useToast()
  const [f, setF] = useState({ label: '', amount: '' })
  useEffect(() => { if (open) setF({ label: '', amount: '' }) }, [open])
  return (
    <Sheet open={open} onClose={onClose} title="Add a charge" subtitle={tenant && `${tenant.name} · added to what they owe today`} size="sm">
      <form className="stack" onSubmit={(e) => {
        e.preventDefault()
        try {
          const c = addCharge(tenant.id, f)
          toast(`${inr(c.amount)} added for ${c.label}`, { tone: 'ok', action: { label: 'Undo', run: () => deleteCharge(c.id) } })
          onClose()
        } catch (x) {
          toast(x.message, { tone: 'danger' })
        }
      }}>
        <div className="month-chips">
          {['Electricity', 'Maintenance', 'Lost key', 'Repair'].map((x) => (
            <button type="button" key={x} className={'month-chip' + (f.label === x ? ' on' : '')} onClick={() => setF({ ...f, label: x })}>{x}</button>
          ))}
        </div>
        <Field label="What for?" value={f.label} maxLength={80} required onChange={(e) => setF({ ...f, label: e.target.value })} />
        <Field label="Amount (₹)" type="number" min="1" inputMode="numeric" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
        <button className="btn primary lg"><Plus size={17} /> Add charge</button>
      </form>
    </Sheet>
  )
}

/** For people who joined a while back: settle many unpaid months in one step. */
function CatchUp({ t, unpaid }) {
  const toast = useToast()
  const [upTo, setUpTo] = useState(unpaid[unpaid.length - 2] || unpaid[0])
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!unpaid.includes(upTo)) setUpTo(unpaid[unpaid.length - 2] || unpaid[0]) }, [unpaid.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const count = unpaid.filter((p) => p <= upTo).length
  return (
    <div className="catch-up">
      <p><strong>{unpaid.length} months show as unpaid.</strong> If they were paid before you started using the app, mark them in one go:</p>
      <div className="catch-up-row">
        <label className="field">
          <span className="field-label">Paid up to and including</span>
          <select value={upTo} onChange={(e) => setUpTo(e.target.value)}>
            {[...unpaid].reverse().map((p) => <option key={p} value={p}>{monthName(p)}</option>)}
          </select>
        </label>
        <button
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              const made = await settleUpTo(t.id, upTo)
              toast(`${made.length} month${made.length === 1 ? '' : 's'} marked as paid earlier`, {
                tone: 'ok',
                ms: 8000,
                action: { label: 'Undo', run: () => made.forEach((p) => undoPayment(p.id)) },
              })
            } catch (x) {
              toast(x.message, { tone: 'danger' })
            } finally {
              setBusy(false)
            }
          }}
        >
          <Check size={15} /> Mark {count} month{count === 1 ? '' : 's'} paid
        </button>
      </div>
    </div>
  )
}

function Info({ label, value, wide }) {
  return (
    <div className={'info' + (wide ? ' wide' : '')}>
      <small>{label}</small>
      <span>{value || '—'}</span>
    </div>
  )
}

/* ---------------- add / edit resident ---------------- */
export function TenantFormSheet({ open, onClose, tenant, houseId, start }) {
  const { owner, houses } = useOwner()
  const toast = useToast()
  const nameRef = useRef()
  const blank = { name: '', phone: '', email: '', room: '', rent: '', deposit: '', maintenance: '', maintenanceMonthly: false, dueDay: 5, joinedOn: isoDay(new Date()), occupation: '', emergencyName: '', emergencyPhone: '', idType: 'Aadhaar', channel: 'whatsapp', notes: '', photo: '', idDoc: null, houseId, paidUpTo: '', roomId: null, bed: null, leavingOn: '', ...start }
  const [f, setF] = useState(blank)
  const [added, setAdded] = useState(0)
  useEffect(() => {
    if (!open) return
    setF(tenant ? { ...blank, ...tenant, rateFrom: rentChangeStart(tenant) } : blank)
    setAdded(0)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e?.target ? e.target.value : e }))

  // Months this person could already have paid for (move-in month → this month).
  const months = !tenant && /^\d{4}-\d{2}-\d{2}$/.test(f.joinedOn || '')
    ? billableMonths({ joinedOn: f.joinedOn, dueDay: Number(f.dueDay) || 1 }, periodOf(today()))
    : []
  useEffect(() => {
    if (f.paidUpTo && !months.includes(f.paidUpTo)) setF((x) => ({ ...x, paidUpTo: '' }))
  }, [f.joinedOn, f.dueDay]) // eslint-disable-line react-hooks/exhaustive-deps

  // Rent changed? Ask from which month, so months already gone keep the old rent.
  const newDue = monthlyDue({ rent: Number(f.rent) || 0, maintenance: Number(f.maintenance) || 0, maintenanceMonthly: f.maintenanceMonthly })
  const rentChanged = tenant && newDue !== monthlyDue(tenant)
  const fromMonths = []
  if (rentChanged) for (let p = tenant.joinedOn.slice(0, 7), end = [nextPeriod(nextPeriod(periodOf(today()))), f.rateFrom].sort().pop(); p <= end; p = nextPeriod(p)) fromMonths.push(p)

  const submit = (e) => {
    e.preventDefault()
    const again = e.nativeEvent.submitter?.value === 'again'
    try {
      if (tenant) {
        const { id, ...rest } = f // eslint-disable-line no-unused-vars
        updateTenant(tenant.id, rest)
        toast('Details saved', { tone: 'ok' })
        return onClose()
      }
      const { paidUpTo, ...data } = f
      addTenant(owner.id, f.houseId, data, paidUpTo)
      toast(`${f.name} added${paidUpTo ? ` · paid up to ${monthName(paidUpTo, true)}` : ''}`, { tone: 'ok' })
      if (!again) return onClose()
      // Keep the stay details (same house, rent, deposit, due day…) and clear the person.
      setF((x) => ({
        ...x, name: '', phone: '', email: '', occupation: '', room: '', roomId: null, bed: null, photo: '', idDoc: null,
        emergencyName: '', emergencyPhone: '', notes: '',
      }))
      setAdded((n) => n + 1)
      setTimeout(() => nameRef.current?.focus(), 50)
    } catch (x) {
      toast(x.message, { tone: 'danger' })
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={tenant ? 'Edit resident' : 'Add a resident'} subtitle={tenant ? tenant.name : added ? `${added} added so far · same house, rent and due day kept` : 'Fields marked * are required.'} size="lg">
      <form className="stack" onSubmit={submit}>
        <PhotoPick value={f.photo} onChange={set('photo')} name={f.name} />
        <div className="grid-2">
          <Field label="Full name *" value={f.name} onChange={set('name')} required ref={nameRef} />
          <Field label="Mobile *" type="tel" value={f.phone} onChange={set('phone')} required placeholder="98765 43210" />
          <Field label="Email (optional)" type="email" value={f.email} onChange={set('email')} placeholder="For email reminders" />
          <Field label="Occupation" value={f.occupation} onChange={set('occupation')} placeholder="Student, engineer…" />
        </div>
        <h4 className="sub-head">Stay</h4>
        <div className="grid-3">
          <Field label="House">
            <select value={f.houseId} onChange={(e) => setF((x) => ({ ...x, houseId: e.target.value, roomId: null, bed: null }))}>
              {houses.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          </Field>
          <BedField houseId={f.houseId} tenantId={tenant?.id} roomId={f.roomId} bed={f.bed} room={f.room} onText={set('room')} onPick={(roomId, bed) => setF((x) => ({ ...x, roomId, bed }))} />
          <Field label="Moved in *" type="date" value={f.joinedOn} onChange={set('joinedOn')} required />
          <Field label="Monthly rent (₹) *" type="number" min="1" value={f.rent} onChange={set('rent')} required />
          <Field label="Rent due on (day) *" type="number" min="1" max="30" value={f.dueDay} onChange={set('dueDay')} required hint="1–30. In shorter months, the last day." />
          <Field label="Security deposit (₹) *" type="number" min="0" value={f.deposit} onChange={set('deposit')} required hint="Refundable. Enter 0 if none." />
          <Field label="Maintenance (₹)" type="number" min="0" value={f.maintenance} onChange={set('maintenance')} placeholder="0" />
          <Field label="Maintenance is charged">
            <select value={f.maintenanceMonthly ? 'monthly' : 'once'} onChange={(e) => setF((x) => ({ ...x, maintenanceMonthly: e.target.value === 'monthly' }))}>
              <option value="once">One-time</option>
              <option value="monthly">Every month, with rent</option>
            </select>
          </Field>
        </div>
        {f.maintenanceMonthly && Number(f.maintenance) > 0 && (
          <p className="hint-box">Each month’s total due: {inr((Number(f.rent) || 0) + (Number(f.maintenance) || 0))} (rent + maintenance)</p>
        )}
        {rentChanged && (
          <div className="paid-upto">
            <Field label="New rent starts from" hint={`${inr(monthlyDue(tenant))} → ${inr(newDue)} a month. Earlier months keep the old amount.`}>
              <select value={f.rateFrom} onChange={set('rateFrom')}>{fromMonths.map((p) => <option key={p} value={p}>{monthName(p)}</option>)}</select>
            </Field>
          </div>
        )}
        {!f.maintenanceMonthly && Number(f.maintenance) > 0 && (
          <p className="hint-box">{tenant ? 'To charge something once, close this and tap “Add charge”.' : f.paidUpTo ? 'One-time maintenance is taken as already paid, because earlier months are.' : `${inr(f.maintenance)} is added once to what they owe from move-in.`}</p>
        )}
        {tenant?.active && (
          <Field label="Leaving on (if they have given notice)" type="date" min={tenant.joinedOn} value={f.leavingOn || ''} onChange={set('leavingOn')} hint="Their bed shows as leaving soon. Tap Move out on the day." />
        )}
        {!tenant && months.length > 0 && (
          <div className="paid-upto">
            <Field label="Rent already paid up to" hint={f.paidUpTo
              ? `${billableMonths({ joinedOn: f.joinedOn, dueDay: Number(f.dueDay) || 1 }, f.paidUpTo).length} month(s) will be marked “paid earlier”. Anything after that shows as due.`
              : 'For someone who joined a while back: pick the last month they’ve already paid for.'}>
              <select value={f.paidUpTo} onChange={set('paidUpTo')}>
                <option value="">Nothing paid yet</option>
                {[...months].reverse().map((p) => <option key={p} value={p}>{monthName(p)}</option>)}
              </select>
            </Field>
          </div>
        )}
        <h4 className="sub-head">ID & safety</h4>
        <div className="grid-2">
          <Field label="ID type">
            <select value={f.idType} onChange={set('idType')}>{ID_TYPES.map((x) => <option key={x}>{x}</option>)}</select>
          </Field>
          <Field label="Send reminders on">
            <select value={f.channel} onChange={set('channel')}>
              <option value="whatsapp">WhatsApp</option>
              <option value="email">Email</option>
              <option value="both">Both</option>
            </select>
          </Field>
        </div>
        <DocPick value={f.idDoc} onChange={set('idDoc')} label="ID proof" />
        <div className="grid-2">
          <Field label="Emergency contact name *" value={f.emergencyName} onChange={set('emergencyName')} required />
          <Field label="Emergency contact phone *" type="tel" value={f.emergencyPhone} onChange={set('emergencyPhone')} required />
        </div>
        <Field label="Notes (only you see these)">
          <textarea rows={2} value={f.notes} onChange={set('notes')} />
        </Field>
        {tenant ? (
          <button className="btn primary lg">Save changes</button>
        ) : (
          <div className="form-actions">
            <button className="btn lg" name="action" value="again">Save &amp; add another</button>
            <button className="btn primary lg" name="action" value="done">Add resident</button>
          </div>
        )}
      </form>
    </Sheet>
  )
}

/* ---------------- reminder composer ---------------- */
export function ReminderSheet({ id, onClose }) {
  const { owner, tenants, states, houseOf } = useOwner()
  const toast = useToast()
  const t = tenants.find((x) => x.id === id)
  const [text, setText] = useState('')
  useEffect(() => {
    if (t) setText(buildMessage({ owner, house: houseOf[t.houseId], tenant: t, state: states[t.id] }))
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  const send = (channel) => {
    const s = states[t.id]
    if (channel === 'whatsapp') window.open(whatsappUrl(t.phone, text), '_blank')
    if (channel === 'email') location.href = mailUrl(t.email, subjectFor(houseOf[t.houseId], s), text)
    if (channel === 'copy') navigator.clipboard.writeText(text)
    logReminder(t.id, s.period, channel === 'copy' ? 'copied text' : channel === 'whatsapp' ? 'WhatsApp' : 'email')
    toast(channel === 'copy' ? 'Message copied' : `Reminder opened in ${channel === 'whatsapp' ? 'WhatsApp' : 'your email app'}`, { tone: 'ok' })
    if (channel !== 'copy') onClose()
  }

  return (
    <Sheet open={!!t} onClose={onClose} title="Send a reminder" subtitle={t && `${t.name} · ${inr(states[t.id].amount || states[t.id].next)}`} size="md">
      {t && (
        <div className="stack">
          <div className="wa-preview edit">
            <textarea className="wa-bubble" value={text} onChange={(e) => setText(e.target.value)} rows={11} aria-label="Message" />
          </div>
          {!owner.payLink && (
            <p className="hint-box">Tip: add a payment link in Settings to include it in reminders. Your UPI ID is never put in messages.</p>
          )}
          <div className="send-grid">
            <button className="btn wa lg" onClick={() => send('whatsapp')}><MessageCircle size={18} /> WhatsApp</button>
            <button className="btn lg" onClick={() => send('email')} disabled={!t.email} title={t.email ? '' : 'No email on file'}><Mail size={18} /> Email</button>
            <button className="btn ghost" onClick={() => send('copy')}><Copy size={16} /> Copy text</button>
          </div>
          <p className="muted small center">WhatsApp opens with the message ready — just press send.</p>
        </div>
      )}
    </Sheet>
  )
}

/* ---------------- remind a whole group ---------------- */
export function BulkRemindSheet({ group, onClose }) {
  const { owner, tenants, states, houseOf } = useOwner()
  const toast = useToast()
  const [sent, setSent] = useState({})
  useEffect(() => { if (group) setSent({}) }, [group])
  const list = (group?.ids || []).map((id) => tenants.find((t) => t.id === id)).filter(Boolean)
  const msg = (t) => buildMessage({ owner, house: houseOf[t.houseId], tenant: t, state: states[t.id] })
  const send = (t, channel) => {
    const st = states[t.id]
    if (channel === 'whatsapp') window.open(whatsappUrl(t.phone, msg(t)), '_blank')
    else location.href = mailUrl(t.email, subjectFor(houseOf[t.houseId], st), msg(t))
    logReminder(t.id, st.period, channel === 'whatsapp' ? 'WhatsApp' : 'email')
    setSent((x) => ({ ...x, [t.id]: channel }))
  }
  const next = list.find((t) => !sent[t.id])
  const done = list.length - list.filter((t) => !sent[t.id]).length
  const prefer = (t) => (t.channel === 'email' && t.email ? 'email' : 'whatsapp')

  return (
    <Sheet open={!!group} onClose={onClose} title={group ? `Remind: ${group.title.toLowerCase()}` : ''} subtitle={group && `${list.length} resident${list.length === 1 ? '' : 's'} · ${inr(list.reduce((a, t) => a + (states[t.id].amount || states[t.id].next), 0))} in total`} size="md"
      footer={group && (
        next ? (
          <button className="btn wa lg grow" onClick={() => send(next, prefer(next))}>
            <Send size={17} /> Send to {next.name.split(' ')[0]} ({done + 1} of {list.length})
          </button>
        ) : (
          <button className="btn primary lg grow" onClick={() => { toast(`${list.length} reminder${list.length === 1 ? '' : 's'} sent`, { tone: 'ok' }); onClose() }}>
            <Check size={17} /> All {list.length} sent. Done
          </button>
        )
      )}
    >
      {group && (
        <div className="stack">
          <div className="bulk-progress"><motion.i animate={{ width: `${list.length ? (done / list.length) * 100 : 0}%` }} /></div>
          <p className="muted small">Each tap opens WhatsApp (or email) with that person’s own message ready. Press send there, then come back for the next one.</p>
          <motion.div className="list" variants={listParent} initial="initial" animate="animate">
            {list.map((t) => {
              const st = states[t.id]
              const did = sent[t.id]
              return (
                <motion.div key={t.id} variants={listItem} className={'row bulk-row' + (did ? ' done' : '')}>
                  <Avatar name={t.name} src={t.photo} size={40} />
                  <div className="row-main">
                    <strong>{t.name}</strong>
                    <small>{inr(st.amount || st.next)} · {houseOf[t.houseId]?.name}{t.room ? ` · ${t.room}` : ''}</small>
                    {did && <small className="row-due paid">Sent on {did === 'whatsapp' ? 'WhatsApp' : 'email'}</small>}
                  </div>
                  <div className="row-actions">
                    <button className="icon-btn soft wa" title="WhatsApp" aria-label={`WhatsApp ${t.name}`} onClick={() => send(t, 'whatsapp')}><MessageCircle size={16} /></button>
                    <button className="icon-btn soft" title="Email" aria-label={`Email ${t.name}`} disabled={!t.email} onClick={() => send(t, 'email')}><Mail size={16} /></button>
                  </div>
                </motion.div>
              )
            })}
          </motion.div>
        </div>
      )}
    </Sheet>
  )
}

/* ---------------- record a payment ---------------- */
const METHODS = [['UPI', 'UPI'], ['Cash', 'Cash'], ['Bank transfer', 'Bank']]
export function PaySheet({ id, onClose }) {
  const { tenants, states, payments, charges } = useOwner()
  const toast = useToast()
  const t = tenants.find((x) => x.id === id)
  const st = t && states[t.id]
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('UPI')
  const [date, setDate] = useState(isoDay(new Date()))
  const [rest, setRest] = useState('keep')
  useEffect(() => {
    if (!t) return
    setAmount(String(st.amount || st.next))
    setMethod('UPI')
    setDate(isoDay(new Date()))
    setRest('keep')
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  const total = Number(amount) || 0
  const shares = t ? allocate(t, payments, charges, total) : []
  const short = t && st.unpaid.length ? Math.max(0, st.amount - total) : 0

  const submit = (e) => {
    e.preventDefault()
    try {
      const made = recordPayment(t.id, { amount: total, method, paidOn: date, writeOff: short > 0 && rest === 'drop' })
      toast(`${inr(total)} from ${t.name.split(' ')[0]} recorded${short && rest === 'keep' ? ` · ${inr(short)} still due` : ''}`, {
        tone: 'ok',
        ms: 6000,
        action: { label: 'Undo', run: () => made.forEach((p) => undoPayment(p.id)) },
      })
      onClose()
    } catch (x) {
      toast(x.message, { tone: 'danger' })
    }
  }

  return (
    <Sheet open={!!t} onClose={onClose} title="Record payment" subtitle={t && (st.amount ? `${t.name} · ${inr(st.amount)} due` : `${t.name} · nothing due now, this is an advance`)} size="sm">
      {t && (
        <form className="stack" onSubmit={submit}>
          <Field label="Amount received (₹)" type="number" min="1" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          {shares.length > 0 && (
            <ul className="shares" aria-live="polite">
              {shares.map((x) => (
                <li key={x.period}><span>{monthName(x.period)}</span><strong>{inr(x.amount)}</strong><small className={x.left ? '' : 'ok'}>{x.left ? `${inr(x.left)} left` : 'cleared'}</small></li>
              ))}
            </ul>
          )}
          {short > 0 && total > 0 && (
            <div className="field">
              <span className="field-label">The other {inr(short)}</span>
              <Segmented id="pay-rest" value={rest} onChange={setRest} options={[['keep', 'Still due'], ['drop', 'Don’t collect']]} />
            </div>
          )}
          <div className="field">
            <span className="field-label">Paid by</span>
            <Segmented id="pay-method" value={method} onChange={setMethod} options={METHODS} />
          </div>
          <Field label="Date received" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          <button className="btn primary lg"><Check size={18} /> Record {inr(total)}</button>
        </form>
      )}
    </Sheet>
  )
}
