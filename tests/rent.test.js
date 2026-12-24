import test from 'node:test'
import assert from 'node:assert/strict'
import { rentState, allocate, changeRate, unpaidMonths, settlement, suggestRooms, bedLabel, bedsOf, rateFor, dayOf } from '../src/rent.js'

const now = dayOf('2026-12-24')
const T = (x = {}) => ({ id: 't', status: 'approved', active: true, rent: 9500, maintenance: 0, maintenanceMonthly: false, dueDay: 14, joinedOn: '2026-11-01', rates: [], ...x })
const pay = (period, amount, waived = 0) => ({ id: period + amount, tenantId: 't', period, amount, waived, at: 1 })
const charge = (dueOn, amount) => ({ id: 'c' + dueOn, tenantId: 't', label: 'x', dueOn, amount })
const state = (t, p = [], c = [], n = now) => rentState(t, p, 3, c, n)

test('a part payment leaves the rest due', () => {
  const t = T()
  assert.equal(state(t).amount, 19000)
  const shares = allocate(t, [], [], 1000, now)
  assert.deepEqual(shares, [{ period: '2026-11', amount: 1000, left: 8500 }])
  const s = state(t, [pay('2026-11', 1000)])
  assert.equal(s.amount, 18000)
  assert.equal(s.status, 'overdue')
  assert.equal(s.partPaid, true)
})
test('two part payments clear a month', () => {
  const s = state(T(), [pay('2026-11', 9500), pay('2026-12', 5000), pay('2026-12', 4500)])
  assert.equal(s.status, 'paid')
  assert.equal(s.amount, 0)
  assert.equal(s.period, '2027-01')
})
test('paying more than is due becomes an advance', () => {
  assert.deepEqual(allocate(T(), [], [], 20000, now), [
    { period: '2026-11', amount: 9500, left: 0 },
    { period: '2026-12', amount: 9500, left: 0 },
    { period: '2027-01', amount: 1000, left: 8500 },
  ])
  const s = state(T(), [pay('2026-11', 9500), pay('2026-12', 9500), pay('2027-01', 1000)])
  assert.equal(s.next, 8500)
})
test('months closed before this update stay closed', () => {
  assert.equal(state(T(), [pay('2026-11', 500, 9000), pay('2026-12', 9500)]).amount, 0)
})
test('raising the rent does not touch earlier months', () => {
  const before = T()
  const after = { ...before, rent: 10500 }
  after.rates = changeRate(before, after, '2026-12')
  assert.equal(rateFor(after, '2026-11'), 9500)
  assert.equal(rateFor(after, '2026-12'), 10500)
  assert.equal(state(after).amount, 20000)
  const again = { ...after, rent: 11000 }
  again.rates = changeRate(after, again, '2027-02')
  assert.deepEqual(['2026-11', '2026-12', '2027-01', '2027-02'].map((p) => rateFor(again, p)), [9500, 10500, 10500, 11000])
})
test('extra charges are added once, from their own date', () => {
  const p = [pay('2026-11', 9500), pay('2026-12', 9500)]
  const s = state(T(), p, [charge('2026-12-24', 700)])
  assert.equal(s.amount, 700)
  assert.equal(s.status, 'today')
  assert.equal(state(T(), p, [charge('2026-12-20', 700)]).status, 'overdue')
  assert.equal(state(T(), [...p, pay('2026-12', 700)], [charge('2026-12-24', 700)]).amount, 0)
})
test('a joining charge counts even when rent starts next month', () => {
  const t = T({ joinedOn: '2026-12-20' })
  assert.equal(state(t, [], [charge('2026-12-20', 1000)]).amount, 1000)
  assert.equal(state(t).status, 'scheduled')
  assert.deepEqual(allocate(t, [], [charge('2026-12-20', 1000)], 10500, now).map((x) => [x.period, x.amount]), [['2026-12', 1000], ['2027-01', 9500]])
})
test('someone who moved out still owes until settled, and no further rent is added', () => {
  const t = T({ active: false, movedOutOn: '2026-12-10' })
  assert.equal(state(t).amount, 9500)
  assert.equal(state({ ...t, settledOn: '2026-12-11' }).amount, 0)
})
test('before the due date nothing is owed; soon shows what is left', () => {
  const t = T({ dueDay: 26, joinedOn: '2026-12-01' })
  assert.equal(state(t).status, 'soon')
  assert.equal(state(t, [pay('2026-12', 4000)]).amount, 5500)
  assert.equal(unpaidMonths(t, [], [], now).length, 0)
})
test('due day 30 in February uses the last day', () => {
  const t = T({ dueDay: 30, joinedOn: '2027-02-01' })
  assert.equal(state(t, [], [], dayOf('2027-02-28')).status, 'today')
})
test('deposit settlement', () => {
  assert.deepEqual(settlement({ deposit: 19000, dues: 9500, deductions: 500 }), { deposit: 19000, dues: 9500, deductions: 500, net: 9000, refund: 9000, owes: 0 })
  assert.equal(settlement({ deposit: 5000, dues: 9500 }).owes, 4500)
})
test('rooms are suggested from typed text and nobody shares a bed', () => {
  const r = suggestRooms([{ id: 1, room: '101-A' }, { id: 2, room: '101 b' }, { id: 3, room: '101-A' }, { id: 4, room: '102' }, { id: 5, room: '' }, { id: 6, room: 'Room 102' }])
  assert.deepEqual(r.map((x) => [x.name, x.beds]), [['101', 3], ['102', 2]])
  assert.equal(new Set(r[0].people.map((p) => p.bed)).size, 3)
  assert.equal(bedLabel({ name: '101', beds: 3 }, 2), '101-B')
  assert.equal(bedsOf({ id: 'r', beds: 2 }, [{ active: true, roomId: 'r', bed: 2 }]).filter((b) => b.tenant).length, 1)
})
