// Rent engine: works out what each resident owes, month by month.
// Pure functions only (no database, no browser), so the money rules can be tested: `npm test`.
//
// How a month ('YYYY-MM') adds up:
//   charge  = the rent (plus monthly maintenance) that applied in that month + any extra charges dated in it
//   settled = payments received for that month + anything the owner chose to write off
//   balance = charge − settled. The month is paid only when the balance reaches zero.

const pad = (n) => String(n).padStart(2, '0')
const DAY = 864e5
export const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const dayOf = (iso) => new Date(iso + 'T00:00:00')
export const today = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}
export const periodOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
export const nextPeriod = (p) => {
  let [y, m] = p.split('-').map(Number)
  m++
  if (m > 12) { m = 1; y++ }
  return `${y}-${pad(m)}`
}
export function dueDateFor(t, period) {
  const [y, m] = period.split('-').map(Number)
  const dim = new Date(y, m, 0).getDate()
  return new Date(y, m - 1, Math.min(t.dueDay, dim))
}

/** What a resident pays each month now: rent, plus maintenance if it's charged monthly. */
export const monthlyDue = (t) => (t.rent || 0) + (t.maintenanceMonthly ? t.maintenance || 0 : 0)

/** The monthly amount that applied in `period`, honouring earlier rents ({from, amount} steps, oldest first). */
export function rateFor(t, period) {
  const steps = t.rates || []
  if (!steps.length) return monthlyDue(t)
  let amount = steps[0].amount
  for (const s of steps) if (s.from <= period) amount = s.amount
  return amount
}
/** Rent steps after changing the monthly amount from `before` to `after`, starting with month `from`. */
export function changeRate(before, after, from) {
  const old = monthlyDue(before)
  const now = monthlyDue(after)
  const steps = before.rates?.length ? before.rates : [{ from: '0000-01', amount: old }]
  if (old === now) return before.rates || []
  return [...steps.filter((s) => s.from < from), { from, amount: now }]
}

/** Billable months from move-in up to (and including) `upTo`. */
export function billableMonths(t, upTo) {
  if (!t?.joinedOn || !upTo) return []
  const joined = dayOf(t.joinedOn)
  const out = []
  let p = periodOf(joined)
  for (let guard = 0; p <= upTo && guard < 600; guard++) {
    if (dueDateFor(t, p) >= joined) out.push(p)
    p = nextPeriod(p)
  }
  return out
}

/** One month's sums. `payments` and `charges` must already be this resident's. */
export function monthSum(t, period, payments, charges = [], asOf = null) {
  const joined = dayOf(t.joinedOn)
  const due = dueDateFor(t, period)
  const end = !t.active && t.movedOutOn ? dayOf(t.movedOutOn) : null
  const rent = due >= joined && !(end && due > end) && !(asOf && due > asOf) ? rateFor(t, period) : 0
  const extras = charges.filter((c) => c.dueOn.slice(0, 7) === period && !(asOf && dayOf(c.dueOn) > asOf))
  const extra = extras.reduce((a, c) => a + c.amount, 0)
  let paid = 0
  let waived = 0
  for (const x of payments) {
    if (x.period !== period) continue
    paid += x.amount
    waived += x.waived || 0
  }
  const charge = rent + extra
  const balance = Math.max(0, charge - paid - waived)
  // Rent is settled first; what's left over goes to extra charges, which have their own dates.
  const rentLeft = rent > paid + waived
  const owedSince = rentLeft || !extras.length ? due : dayOf([...extras].sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0].dueOn)
  return { period, rent, extra, charge, paid, waived, balance, owedSince }
}

/** Months with money still owed as of `now`: [{period, balance, owedSince, …}], oldest first. */
export function unpaidMonths(t, payments, charges = [], now = today()) {
  const mine = payments.filter((p) => p.tenantId === t.id)
  const extra = charges.filter((c) => c.tenantId === t.id)
  const last = periodOf(now)
  const out = []
  let p = periodOf(dayOf(t.joinedOn))
  for (const c of extra) if (c.dueOn.slice(0, 7) < p) p = c.dueOn.slice(0, 7)
  for (let guard = 0; p <= last && guard < 600; guard++) {
    const m = monthSum(t, p, mine, extra, now)
    if (m.balance > 0) out.push(m)
    p = nextPeriod(p)
  }
  return out
}

/**
 * Where a resident stands right now.
 * status: 'pending' | 'overdue' | 'today' | 'soon' | 'paid' | 'scheduled' | 'left'
 */
export function rentState(t, payments, remindDays = 3, charges = [], now = today()) {
  const none = { amount: 0, unpaid: [], balances: {}, months: 0 }
  if (t.status === 'pending') return { status: 'pending', ...none }
  const mine = payments.filter((p) => p.tenantId === t.id)
  const extra = charges.filter((c) => c.tenantId === t.id)
  const owed = t.settledOn ? [] : unpaidMonths(t, mine, extra, now)
  const total = owed.reduce((a, m) => a + m.balance, 0)
  const balances = Object.fromEntries(owed.map((m) => [m.period, m.balance]))
  const lastPayment = [...mine].sort((a, b) => b.at - a.at)[0]
  if (!t.active) return { status: 'left', amount: total, unpaid: owed.map((m) => m.period), balances, months: owed.length, lastPayment }

  const joined = dayOf(t.joinedOn)
  const cur = periodOf(now)
  let status, period, due, amount
  if (owed.length) {
    const first = [...owed].sort((a, b) => a.owedSince - b.owedSince)[0]
    period = first.period
    due = first.owedSince
    amount = total
    status = due < now ? 'overdue' : 'today'
  } else {
    // Nothing owed today: find the next month that still needs money (skips months paid in advance).
    period = cur
    let m
    for (let guard = 0; guard < 600; guard++) {
      due = dueDateFor(t, period)
      m = monthSum(t, period, mine, extra)
      if (due >= joined && due >= now && m.balance > 0) break
      period = nextPeriod(period)
    }
    amount = m.balance
    const curDue = dueDateFor(t, cur)
    const curPaid = curDue >= joined && period > cur
    const d = Math.round((due - now) / DAY)
    status = d <= remindDays ? 'soon' : curPaid ? 'paid' : 'scheduled'
  }
  const unpaid = owed.map((m) => m.period)
  return {
    status,
    period,
    due,
    days: Math.round((due - now) / DAY), // negative = late
    unpaid,
    balances: owed.length ? balances : { [period]: amount },
    months: owed.length || (status === 'soon' ? 1 : 0),
    amount: owed.length || status === 'soon' ? amount : 0,
    next: amount, // what the next (or current) payment should be
    partPaid: owed.some((m) => m.paid > 0),
    lastPayment,
  }
}

/**
 * Share an amount received across months: oldest balance first, then months ahead (an advance).
 * Returns [{period, amount, left}] where `left` is what that month still needs afterwards.
 */
export function allocate(t, payments, charges, amount, now = today()) {
  const mine = payments.filter((p) => p.tenantId === t.id)
  const extra = charges.filter((c) => c.tenantId === t.id)
  let rest = Math.round(Number(amount) || 0)
  const out = []
  const take = (m) => {
    const give = Math.min(rest, m.balance)
    if (give > 0) out.push({ period: m.period, amount: give, left: m.balance - give })
    rest -= give
  }
  const done = new Set()
  for (const m of unpaidMonths(t, mine, extra, now)) {
    if (rest <= 0) return out
    take(m)
    done.add(m.period)
  }
  let p = periodOf(now)
  const joined = dayOf(t.joinedOn)
  for (let guard = 0; rest > 0 && guard < 120; guard++) {
    if (!done.has(p) && dueDateFor(t, p) >= joined && rateFor(t, p) > 0) take(monthSum(t, p, mine, extra))
    p = nextPeriod(p)
  }
  return out
}

/** Deposit settlement at move-out. Positive `net` is refunded; negative is still owed by the resident. */
export function settlement({ deposit = 0, dues = 0, deductions = 0 }) {
  const n = (v) => Math.max(0, Math.round(Number(v) || 0))
  const net = n(deposit) - n(dues) - n(deductions)
  return { deposit: n(deposit), dues: n(dues), deductions: n(deductions), net, refund: Math.max(0, net), owes: Math.max(0, -net) }
}

/* ---------- rooms and beds ---------- */
export const BED_LETTERS = 'ABCDEFGHIJKLMNOPQRST'
/** "101" with several beds → "101-A"; a single-bed room is just "101". */
export const bedLabel = (room, bed) => (room ? (room.beds > 1 ? `${room.name}-${BED_LETTERS[bed - 1] || bed}` : room.name) : '')

/** Every bed in a room with who is in it: [{bed, tenant|null}]. */
export function bedsOf(room, tenants) {
  const here = tenants.filter((t) => t.active && t.roomId === room.id)
  return Array.from({ length: room.beds }, (_, i) => ({ bed: i + 1, tenant: here.find((t) => t.bed === i + 1) || null }))
}

/** Split a typed room like "101-A", "101 b" or "101" into its room name and bed letter. */
export function parseRoom(text) {
  const s = String(text || '').trim().replace(/^room\s*(no\.?)?\s*/i, '')
  if (!s) return null
  const m = s.match(/^(.*\d)\s*[-/ ]?\s*([A-Ta-t])$/)
  return m ? { name: m[1].trim(), bed: BED_LETTERS.indexOf(m[2].toUpperCase()) + 1 } : { name: s, bed: 0 }
}

/**
 * Suggest rooms from what was typed for each resident, and which bed each person gets.
 * Two people typed into the same bed are given different beds, so nobody is lost.
 */
export function suggestRooms(tenants) {
  const rooms = new Map()
  for (const t of tenants) {
    const r = parseRoom(t.room)
    if (!r) continue
    const k = r.name.toLowerCase().replace(/\s+/g, '')
    if (!rooms.has(k)) rooms.set(k, { name: r.name, beds: 1, people: [] })
    rooms.get(k).people.push({ id: t.id, want: r.bed })
  }
  const list = [...rooms.values()]
  for (const room of list) {
    const used = new Set()
    const waiting = []
    for (const p of room.people) {
      if (p.want && !used.has(p.want)) { p.bed = p.want; used.add(p.want) } else waiting.push(p)
    }
    let b = 1
    for (const p of waiting) {
      while (used.has(b)) b++
      p.bed = b
      used.add(b)
    }
    room.beds = Math.max(1, ...used)
  }
  return list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
}
