// Shalom PG data layer.
//
// Two modes, same API:
//  • Cloud  — when VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY are set (.env.local). Data, logins and
//             documents live in Supabase; every change is applied locally first (instant UI) and then
//             written to the server.
//  • Local  — no keys: everything is stored in this browser (great for trying the app out).
import { useSyncExternalStore } from 'react'
import { createClient } from '@supabase/supabase-js'
import {
  isoDay, today, periodOf, nextPeriod, dueDateFor, monthlyDue, billableMonths, changeRate, unpaidMonths, suggestRooms, allocate, settlement, bedLabel, parseRoom,
} from './rent'

export {
  isoDay, today, periodOf, nextPeriod, dueDateFor, monthlyDue, billableMonths, rentState, rateFor, monthSum, allocate, settlement, bedLabel, bedsOf, suggestRooms,
} from './rent'

const SB_URL = import.meta.env.VITE_SUPABASE_URL
const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY
export const cloud = !!(SB_URL && SB_KEY)
export const sb = cloud ? createClient(SB_URL, SB_KEY) : null
const BUCKET = 'documents'

const KEY = 'shalompg:v1'
const SKEY = 'shalompg:session'
const EMPTY = { owners: [], houses: [], tenants: [], payments: [], reminders: [], charges: [], rooms: [] }

const readLocal = () => {
  if (cloud) return { ...EMPTY }
  try {
    const v = JSON.parse(localStorage.getItem(KEY))
    return v ? { ...EMPTY, ...v } : { ...EMPTY }
  } catch {
    return { ...EMPTY }
  }
}
const readSession = () => {
  if (cloud) return null // restored from Supabase auth in boot()
  try {
    return JSON.parse(sessionStorage.getItem(SKEY) || localStorage.getItem(SKEY)) || null
  } catch {
    return null
  }
}

let db = readLocal()
let session = readSession()
let ready = !cloud
const subs = new Set()
const errSubs = new Set()
const emit = () => subs.forEach((f) => f())
const subscribe = (f) => {
  subs.add(f)
  return () => subs.delete(f)
}
export const onSyncError = (f) => {
  errSubs.add(f)
  return () => errSubs.delete(f)
}
const syncError = (msg) => errSubs.forEach((f) => f(msg))

if (!cloud) {
  addEventListener('storage', (e) => {
    if (e.key === KEY) {
      db = readLocal()
      emit()
    }
  })
}

function commit(next) {
  const prev = db
  db = next
  if (!cloud) {
    try {
      localStorage.setItem(KEY, JSON.stringify(db))
    } catch {
      db = prev
      throw new Error('This device is out of storage. Try a smaller photo, or export a backup in Settings.')
    }
  }
  emit()
}
const patchCol = (col, fn) => commit({ ...db, [col]: fn(db[col]) })

function setSession(s) {
  session = s
  if (!cloud) {
    if (s) {
      localStorage.setItem(SKEY, JSON.stringify(s))
      sessionStorage.setItem(SKEY, JSON.stringify(s))
    } else {
      localStorage.removeItem(SKEY)
      sessionStorage.removeItem(SKEY)
    }
  }
  emit()
}

export const useDB = () => useSyncExternalStore(subscribe, () => db)
export const useSession = () => useSyncExternalStore(subscribe, () => session)
export const useReady = () => useSyncExternalStore(subscribe, () => ready)

/** Run a server write in the background; on failure tell the UI and re-sync from the server. */
function remote(fn) {
  if (!cloud) return Promise.resolve()
  return Promise.resolve()
    .then(fn)
    .then((r) => {
      if (r?.error) throw r.error
      return r
    })
    .catch((e) => {
      syncError(e.message || 'Couldn’t save to the cloud. Check your connection.')
      refresh()
    })
}
const must = (r) => {
  if (r.error) throw new Error(r.error.message)
  return r.data
}

/* ---------- helpers ---------- */
export const uid = () => crypto.randomUUID()
const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const makeCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => ALPH[b % 32]).join('')
export const digits = (s) => String(s || '').replace(/\D/g, '')
export const last10 = (s) => digits(s).slice(-10)
const normEmail = (e) => String(e || '').trim().toLowerCase()
/** Turn Supabase auth errors into plain language. */
function authMsg(m = '') {
  if (/rate limit/i.test(m)) return 'Too many sign-ups in the last hour. Please wait a little and try again.'
  if (/already registered|already exists/i.test(m)) return 'This email is already registered. Sign in instead.'
  if (/invalid/i.test(m) && /email/i.test(m)) return 'That email address doesn’t look right.'
  if (/password/i.test(m) && /(short|least|weak)/i.test(m)) return 'Use a longer password (at least 6 characters).'
  return m
}

async function hash(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/* ---------- cloud row mapping ---------- */
const ownerFrom = (r) => ({
  id: r.id, name: r.name, email: r.email, phone: r.phone || '', upiId: r.upi_id || '', upiName: r.upi_name || '',
  payLink: r.pay_link || '', remindDays: r.remind_days ?? 3, template: r.template || '',
})
const ownerTo = (o) => ({
  name: o.name, phone: o.phone, upi_id: o.upiId, upi_name: o.upiName, pay_link: o.payLink, remind_days: o.remindDays, template: o.template,
})
const houseFrom = (r) => ({ id: r.id, ownerId: r.owner_id, name: r.name, address: r.address || '', hue: r.hue, joinCode: r.join_code })
const houseTo = (h) => ({ id: h.id, owner_id: h.ownerId, name: h.name, address: h.address, hue: h.hue, join_code: h.joinCode })
const tenantFrom = (r) => ({
  id: r.id, ownerId: r.owner_id, houseId: r.house_id, name: r.name, phone: r.phone, email: r.email || '',
  occupation: r.occupation || '', room: r.room || '', rent: r.rent ?? 0, deposit: r.deposit ?? 0, dueDay: r.due_day ?? 5,
  maintenance: r.maintenance ?? 0, maintenanceMonthly: !!r.maintenance_monthly,
  joinedOn: r.joined_on, photoPath: r.photo_path || '', photo: '', idType: r.id_type || 'Aadhaar',
  idDocPath: r.id_doc_path || '', idDoc: r.id_doc_path ? { name: r.id_doc_name || 'ID proof', type: r.id_doc_type || 'image/jpeg', data: '' } : null,
  emergencyName: r.emergency_name || '', emergencyPhone: r.emergency_phone || '', channel: r.channel || 'whatsapp',
  notes: r.notes || '', status: r.status, active: r.active, movedOutOn: r.moved_out_on,
  rates: r.rates || [], roomId: r.room_id || null, bed: r.bed || null, leavingOn: r.leaving_on || '', settledOn: r.settled_on || null, settlement: r.settlement || null, createdAt: new Date(r.created_at).getTime(),
})
const TENANT_COLS = {
  houseId: 'house_id', name: 'name', phone: 'phone', email: 'email', occupation: 'occupation', room: 'room', rent: 'rent',
  deposit: 'deposit', dueDay: 'due_day', maintenance: 'maintenance', maintenanceMonthly: 'maintenance_monthly', joinedOn: 'joined_on', idType: 'id_type', emergencyName: 'emergency_name',
  emergencyPhone: 'emergency_phone', channel: 'channel', notes: 'notes', status: 'status', active: 'active', movedOutOn: 'moved_out_on',
  photoPath: 'photo_path', idDocPath: 'id_doc_path',
  rates: 'rates', roomId: 'room_id', bed: 'bed', leavingOn: 'leaving_on', settledOn: 'settled_on', settlement: 'settlement',
}
function tenantTo(patch) {
  const row = {}
  for (const [k, c] of Object.entries(TENANT_COLS)) if (k in patch) row[c] = patch[k] === '' && /On$/.test(k) ? null : patch[k]
  if (patch.idDoc && patch.idDocPath) {
    row.id_doc_name = patch.idDoc.name
    row.id_doc_type = patch.idDoc.type
  }
  return row
}
const payFrom = (r) => ({ id: r.id, tenantId: r.tenant_id, ownerId: r.owner_id, period: r.period, amount: r.amount, waived: r.waived || 0, method: r.method, paidOn: r.paid_on, at: new Date(r.created_at).getTime() })
const chargeFrom = (r) => ({ id: r.id, tenantId: r.tenant_id, ownerId: r.owner_id, label: r.label, amount: r.amount, dueOn: r.due_on })
const chargeTo = (c) => ({ id: c.id, tenant_id: c.tenantId, owner_id: c.ownerId, label: c.label, amount: c.amount, due_on: c.dueOn })
const roomFrom = (r) => ({ id: r.id, ownerId: r.owner_id, houseId: r.house_id, name: r.name, beds: r.beds })
const roomTo = (r) => ({ id: r.id, owner_id: r.ownerId, house_id: r.houseId, name: r.name, beds: r.beds })
const remFrom = (r) => ({ id: r.id, tenantId: r.tenant_id, period: r.period, channel: r.channel, at: new Date(r.created_at).getTime() })

/* ---------- cloud files ---------- */
async function dataUrlToBlob(u) {
  return (await fetch(u)).blob()
}
/** Upload any new (data:) photo / ID doc on a tenant patch and return the patch with storage paths. */
async function uploadFiles(ownerId, tenantId, patch) {
  const out = { ...patch }
  const stamp = Date.now()
  if (patch.photo?.startsWith?.('data:')) {
    const path = `${ownerId}/${tenantId}/photo-${stamp}.jpg`
    must(await sb.storage.from(BUCKET).upload(path, await dataUrlToBlob(patch.photo), { contentType: 'image/jpeg', upsert: true }))
    out.photoPath = path
  }
  if (patch.idDoc?.data?.startsWith?.('data:')) {
    const ext = patch.idDoc.type === 'application/pdf' ? 'pdf' : 'jpg'
    const path = `${ownerId}/${tenantId}/id-${stamp}.${ext}`
    must(await sb.storage.from(BUCKET).upload(path, await dataUrlToBlob(patch.idDoc.data), { contentType: patch.idDoc.type, upsert: true }))
    out.idDocPath = path
  }
  return out
}
const signed = new Map() // path -> { url, until }
const LINK_TTL = 60 * 60 // seconds: document links stop working after 1 hour
async function signFiles(tenants) {
  const paths = tenants.flatMap((t) => [t.photoPath, t.idDocPath]).filter(Boolean)
  if (!paths.length) return tenants
  const now = Date.now()
  const stale = paths.filter((p) => !(signed.get(p)?.until > now))
  if (stale.length) {
    const { data } = await sb.storage.from(BUCKET).createSignedUrls(stale, LINK_TTL)
    for (const x of data || []) if (x.signedUrl) signed.set(x.path, { url: x.signedUrl, until: now + (LINK_TTL - 600) * 1000 })
  }
  const url = Object.fromEntries(paths.map((p) => [p, signed.get(p)?.url]))
  return tenants.map((t) => ({
    ...t,
    photo: url[t.photoPath] || '',
    idDoc: t.idDoc ? { ...t.idDoc, data: url[t.idDocPath] || '' } : null,
  }))
}

/* ---------- cloud boot & refresh ---------- */
let refreshing = null
export function refresh() {
  if (!cloud || !session) return Promise.resolve()
  refreshing ||= loadOwner().catch((e) => syncError(e.message)).finally(() => (refreshing = null))
  return refreshing
}
async function loadOwner() {
  const [o, h, t, p, r, c, rm] = await Promise.all([
    sb.from('owners').select('*').eq('id', session.id).single(),
    sb.from('houses').select('*').order('created_at'),
    sb.from('tenants').select('*').order('created_at'),
    sb.from('payments').select('*'),
    sb.from('reminders').select('*').order('created_at', { ascending: false }).limit(500),
    sb.from('charges').select('*'),
    sb.from('rooms').select('*'),
  ])
  const tenants = await signFiles(must(t).map(tenantFrom))
  db = {
    owners: [ownerFrom(must(o))], houses: must(h).map(houseFrom), tenants,
    payments: must(p).map(payFrom), reminders: must(r).map(remFrom), charges: must(c).map(chargeFrom), rooms: must(rm).map(roomFrom),
  }
  emit()
}
async function resolveRole(user) {
  const { data: o } = await sb.from('owners').select('id').eq('id', user.id).maybeSingle()
  return o ? { role: 'owner', id: user.id } : null
}
async function boot() {
  try {
    const { data } = await sb.auth.getSession()
    if (data.session) {
      const s = await resolveRole(data.session.user)
      if (s) {
        session = s
        await refresh()
      }
    }
  } catch (e) {
    syncError(e.message)
  }
  ready = true
  emit()
  setInterval(() => document.visibilityState === 'visible' && refresh(), 30000)
  addEventListener('visibilitychange', () => document.visibilityState === 'visible' && refresh())
}
if (cloud) boot()

/* ---------- owners ---------- */
export async function signUp({ name, email, password }) {
  email = normEmail(email)
  if (password.length < 6) throw new Error('Use at least 6 characters for the password.')
  if (cloud) {
    const r = await sb.auth.signUp({ email, password, options: { data: { role: 'owner', name: name.trim() } } })
    if (r.error) throw new Error(authMsg(r.error.message))
    if (!r.data.session) throw new Error('Almost there — confirm your email from the link we sent, then sign in.')
    setSession({ role: 'owner', id: r.data.user.id })
    await refresh()
    return db.owners[0]
  }
  if (db.owners.some((o) => o.email === email)) throw new Error('An account with this email already exists. Sign in instead.')
  const owner = {
    id: uid(), name: name.trim(), email, passHash: await hash(email + ':' + password), phone: '', upiId: '', upiName: '',
    payLink: '', remindDays: 3, template: '', createdAt: Date.now(),
  }
  patchCol('owners', (a) => [...a, owner])
  setSession({ role: 'owner', id: owner.id })
  return owner
}

/** Owners sign in with email + password. */
export async function signIn({ email, password }) {
  email = normEmail(email)
  if (cloud) {
    const r = await sb.auth.signInWithPassword({ email, password })
    if (r.error) throw new Error(r.error.message === 'Invalid login credentials' ? 'That email and password don’t match.' : r.error.message)
    const s = await resolveRole(r.data.user)
    if (!s) {
      await sb.auth.signOut()
      throw new Error('This account isn’t set up as an owner yet. Ask the family admin to add it.')
    }
    setSession(s)
    await refresh()
    return
  }
  const h = await hash(email + ':' + password)
  const o = db.owners.find((x) => x.email === email)
  if (o && o.passHash === h) return setSession({ role: 'owner', id: o.id })
  throw new Error('That email and password don’t match.')
}

export function signOut() {
  if (cloud) {
    sb.auth.signOut()
    db = { ...EMPTY }
    signed.clear()
  }
  setSession(null)
}
export async function changeOwnerPassword(password) {
  if (password.length < 6) throw new Error('Use at least 6 characters for the password.')
  if (cloud) {
    const r = await sb.auth.updateUser({ password })
    if (r.error) throw new Error(authMsg(r.error.message))
    return
  }
  const o = db.owners.find((x) => x.id === session.id)
  const h = await hash(o.email + ':' + password)
  patchCol('owners', (a) => a.map((x) => (x.id === o.id ? { ...x, passHash: h } : x)))
}
export function updateOwner(id, patch) {
  patchCol('owners', (a) => a.map((o) => (o.id === id ? { ...o, ...patch } : o)))
  const o = db.owners.find((x) => x.id === id)
  remote(() => sb.from('owners').update(ownerTo(o)).eq('id', id))
}

/* ---------- houses ---------- */
export function addHouse(ownerId, { name, address }) {
  const h = { id: uid(), ownerId, name: text(name, 120), address: text(address, 200), hue: Math.floor(Math.random() * 360), joinCode: makeCode(), createdAt: Date.now() }
  patchCol('houses', (a) => [...a, h])
  remote(() => sb.from('houses').insert(houseTo(h)))
  return h
}
export function updateHouse(id, patch) {
  patchCol('houses', (a) => a.map((h) => (h.id === id ? { ...h, ...patch } : h)))
  const h = db.houses.find((x) => x.id === id)
  remote(() => sb.from('houses').update({ name: h.name, address: h.address, hue: h.hue, join_code: h.joinCode }).eq('id', id))
}
export function deleteHouse(id) {
  if (db.tenants.some((t) => t.houseId === id && t.active)) throw new Error('Move residents out of this house before deleting it.')
  commit({ ...db, houses: db.houses.filter((h) => h.id !== id), rooms: db.rooms.filter((r) => r.houseId !== id) })
  remote(() => sb.from('houses').delete().eq('id', id))
}

/* ---------- rooms and beds ---------- */
const roomKey = (n) => String(n || '').toLowerCase().replace(/\s+/g, '')
/** Add rooms to a house: [{name, beds}]. Names already used in that house are refused. */
export async function addRooms(houseId, list) {
  const h = db.houses.find((x) => x.id === houseId)
  const used = new Set(db.rooms.filter((r) => r.houseId === houseId).map((r) => roomKey(r.name)))
  const rooms = list.map((x) => {
    const name = text(x.name, 30)
    const beds = Math.round(Number(x.beds))
    if (!name) throw new Error('Every room needs a name or number.')
    if (!(beds >= 1 && beds <= 30)) throw new Error(`Room ${name}: beds must be between 1 and 30.`)
    if (used.has(roomKey(name))) throw new Error(`Room ${name} is already in ${h.name}.`)
    used.add(roomKey(name))
    return { id: uid(), ownerId: h.ownerId, houseId, name, beds }
  })
  if (cloud) must(await sb.from('rooms').insert(rooms.map(roomTo)))
  patchCol('rooms', (a) => [...a, ...rooms])
  return rooms
}
export async function updateRoom(id, { name, beds }) {
  const room = db.rooms.find((r) => r.id === id)
  const next = { ...room, name: text(name, 30), beds: Math.round(Number(beds)) }
  if (!next.name) throw new Error('Give the room a name or number.')
  if (!(next.beds >= 1 && next.beds <= 30)) throw new Error('Beds must be between 1 and 30.')
  if (db.rooms.some((r) => r.id !== id && r.houseId === room.houseId && roomKey(r.name) === roomKey(next.name))) throw new Error(`Room ${next.name} already exists.`)
  const people = db.tenants.filter((t) => t.active && t.roomId === id)
  const outside = people.find((t) => t.bed > next.beds)
  if (outside) throw new Error(`${outside.name} is in bed ${bedLabel(room, outside.bed)}. Move them first.`)
  if (cloud) must(await sb.from('rooms').update({ name: next.name, beds: next.beds }).eq('id', id))
  patchCol('rooms', (a) => a.map((r) => (r.id === id ? next : r)))
  for (const t of people) if (t.room !== bedLabel(next, t.bed)) updateTenant(t.id, { room: bedLabel(next, t.bed) })
}
export async function deleteRoom(id) {
  if (db.tenants.some((t) => t.active && t.roomId === id)) throw new Error('Someone is staying in this room. Move them first.')
  if (cloud) must(await sb.from('rooms').delete().eq('id', id))
  patchCol('rooms', (a) => a.filter((r) => r.id !== id))
}
/** Fill in the room text from the chosen bed, and refuse a bed that is already taken. */
function placeInBed(t) {
  const room = t.roomId && db.rooms.find((r) => r.id === t.roomId)
  if (!room || room.houseId !== t.houseId || !t.active) return { ...t, roomId: null, bed: null }
  const bed = Number(t.bed)
  if (!(bed >= 1 && bed <= room.beds)) throw new Error('Choose a bed in that room.')
  const other = db.tenants.find((x) => x.id !== t.id && x.active && x.roomId === room.id && x.bed === bed)
  if (other) throw new Error(`Bed ${bedLabel(room, bed)} is taken by ${other.name}.`)
  return { ...t, bed, room: bedLabel(room, bed) }
}
/** Put a resident in a bed (or, with no room, out of the bed map). */
export const assignBed = (id, roomId, bed) => updateTenant(id, { roomId: roomId || null, bed: roomId ? bed : null })

/* ---------- tenants ---------- */
const blankTenant = {
  name: '', phone: '', email: '', occupation: '', room: '', rent: 0, deposit: 0, dueDay: 5, maintenance: 0, maintenanceMonthly: false,
  joinedOn: isoDay(new Date()), photo: '', idType: 'Aadhaar', idDoc: null,
  emergencyName: '', emergencyPhone: '', channel: 'whatsapp', notes: '',
  rates: [], roomId: null, bed: null, leavingOn: '', settledOn: null, settlement: null,
}
// Strip invisible control characters and cap length on free text.
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max)
const TEXT_FIELDS = { name: 120, occupation: 120, room: 40, emergencyName: 120, idType: 40, notes: 2000 }
export const EMAIL_RE = /^[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}$/i
/** Indian mobile → 10 digits (drops +91 / 0 prefixes). Returns '' if it isn't a valid number. */
export function normPhone(v) {
  let d = digits(v)
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2)
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  return /^[6-9]\d{9}$/.test(d) ? d : ''
}
const clean = (t) => {
  for (const [k, max] of Object.entries(TEXT_FIELDS)) if (k in t) t[k] = text(t[k], max)
  if ('rent' in t) t.rent = Math.round(Number(t.rent) || 0)
  if ('deposit' in t) t.deposit = Math.round(Number(t.deposit) || 0)
  if ('dueDay' in t) t.dueDay = Math.min(30, Math.max(1, Math.round(Number(t.dueDay)) || 1))
  if ('maintenance' in t) t.maintenance = Math.round(Number(t.maintenance) || 0)
  if ('maintenanceMonthly' in t) t.maintenanceMonthly = t.maintenanceMonthly === true || t.maintenanceMonthly === 'true'
  if ('email' in t) t.email = normEmail(t.email)
  if ('phone' in t) t.phone = normPhone(t.phone) || text(t.phone, 20)
  if ('emergencyPhone' in t) t.emergencyPhone = normPhone(t.emergencyPhone) || text(t.emergencyPhone, 20)
  return t
}
/** Returns a list of problems with a resident record (empty = OK). */
export function checkTenant(t) {
  const errs = []
  if (!t.name) errs.push('Name is missing')
  if (!normPhone(t.phone)) errs.push('Mobile must be a 10-digit Indian number')
  if (t.email && !EMAIL_RE.test(t.email)) errs.push('Email doesn’t look right')
  if (!(t.rent > 0) || t.rent > 10000000) errs.push('Monthly rent is missing')
  if (!(t.deposit >= 0) || t.deposit > 100000000) errs.push('Deposit is missing')
  if (!(t.dueDay >= 1 && t.dueDay <= 30)) errs.push('Due day must be 1–30')
  if (!(t.maintenance >= 0) || t.maintenance > 10000000) errs.push('Maintenance must be 0 or more')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.joinedOn || '') || isNaN(new Date(t.joinedOn))) errs.push('Move-in date is invalid')
  return errs
}
const assertTenant = (t) => {
  const e = checkTenant(t)
  if (e.length) throw new Error(e[0] + '.')
}

/* ---------- residents who joined a while back ---------- */
/** Payment rows that settle every unpaid month up to `upTo` ("paid before the app"). */
function backfillRows(t, upTo) {
  if (!upTo) return []
  const mine = db.payments.filter((p) => p.tenantId === t.id)
  const extra = db.charges.filter((c) => c.tenantId === t.id)
  const owed = Object.fromEntries(unpaidMonths(t, mine, extra).map((m) => [m.period, m.balance]))
  // A month not due yet (e.g. rent due on the 28th, marked paid on the 5th) is settled in full too.
  for (const p of billableMonths(t, upTo)) if (!(p in owed) && !mine.some((x) => x.period === p)) owed[p] = monthlyDue(t)
  return Object.keys(owed).filter((p) => p <= upTo).sort().map((period) => {
    const due = dueDateFor(t, period)
    return { id: uid(), tenantId: t.id, ownerId: t.ownerId, period, amount: owed[period], waived: 0, method: 'Paid earlier', paidOn: isoDay(due), at: due.getTime() }
  })
}
const payTo = (p) => ({ id: p.id, tenant_id: p.tenantId, owner_id: p.ownerId, period: p.period, amount: p.amount, waived: p.waived || 0, method: p.method, paid_on: p.paidOn })
const isPeriod = (v) => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)

/** Mark every unpaid month up to `upTo` as paid, in one go. Returns the payments created (for undo). */
export async function settleUpTo(tenantId, upTo) {
  const t = db.tenants.find((x) => x.id === tenantId)
  if (!t || !isPeriod(upTo)) return []
  const rows = backfillRows(t, upTo)
  if (!rows.length) return []
  if (cloud) must(await sb.from('payments').insert(rows.map(payTo)))
  patchCol('payments', (a) => [...a, ...rows])
  return rows
}

/** One-time maintenance is owed from move-in, unless they joined a while back and have paid already. */
const joiningCharges = (t, paidUpTo) =>
  !t.maintenanceMonthly && t.maintenance > 0 && !isPeriod(paidUpTo)
    ? [{ id: uid(), tenantId: t.id, ownerId: t.ownerId, label: 'Maintenance (one-time)', amount: t.maintenance, dueOn: t.joinedOn }]
    : []

/** Add one resident. `paidUpTo` ('YYYY-MM', optional) marks earlier months as already paid. */
export function addTenant(ownerId, houseId, data, paidUpTo) {
  let t = clean({ ...blankTenant, ...data, id: uid(), ownerId, houseId, status: 'approved', active: true, createdAt: Date.now() })
  delete t.paidUpTo
  assertTenant(t)
  t = placeInBed(t)
  const extra = joiningCharges(t, paidUpTo)
  const pays = isPeriod(paidUpTo) ? backfillRows(t, paidUpTo) : []
  commit({ ...db, tenants: [...db.tenants, t], payments: [...db.payments, ...pays], charges: [...db.charges, ...extra] })
  remote(async () => {
    const withFiles = await uploadFiles(ownerId, t.id, t)
    const res = await sb.from('tenants').insert({ id: t.id, owner_id: ownerId, ...tenantTo(withFiles) })
    if (res.error) return res
    if (extra.length) must(await sb.from('charges').insert(extra.map(chargeTo)))
    return pays.length ? sb.from('payments').insert(pays.map(payTo)) : res
  })
  return t
}

/**
 * Add many residents at once (Excel import). Each row may name its own house (row.houseId);
 * otherwise `houseId` is used. Rows may carry `paidUpTo` ('YYYY-MM'). Rows must already be checked.
 * Returns the created residents so the import can be undone.
 */
export async function addTenants(ownerId, houseId, rows) {
  const mine = new Set(db.houses.filter((h) => h.ownerId === ownerId).map((h) => h.id))
  const list = []
  const pays = []
  const extra = []
  const taken = new Set(db.tenants.filter((t) => t.active && t.roomId).map((t) => t.roomId + ':' + t.bed))
  for (const { paidUpTo, ...data } of rows) {
    const hid = data.houseId || houseId
    if (!mine.has(hid)) throw new Error(`Choose a house for ${data.name || 'every row'}.`)
    const t = clean({ ...blankTenant, ...data, id: uid(), ownerId, houseId: hid, status: 'approved', active: true, createdAt: Date.now() })
    assertTenant(t)
    // If this house already has a bed map and the typed room matches a free bed, use it.
    const typed = parseRoom(t.room)
    const room = typed && db.rooms.find((x) => x.houseId === hid && roomKey(x.name) === roomKey(typed.name))
    if (room) {
      const free = Array.from({ length: room.beds }, (_, i) => i + 1).filter((b) => !taken.has(room.id + ':' + b))
      const bed = typed.bed ? free.find((b) => b === typed.bed) : free[0]
      if (bed) {
        taken.add(room.id + ':' + bed)
        Object.assign(t, { roomId: room.id, bed, room: bedLabel(room, bed) })
      }
    }
    list.push(t)
    extra.push(...joiningCharges(t, paidUpTo))
    if (isPeriod(paidUpTo)) pays.push(...backfillRows(t, paidUpTo))
  }
  if (cloud) {
    // All-or-nothing for the residents; their earlier payments follow in one more request.
    must(await sb.from('tenants').insert(list.map((t) => ({ id: t.id, owner_id: ownerId, ...tenantTo(t) }))))
    if (extra.length) must(await sb.from('charges').insert(extra.map(chargeTo)))
    if (pays.length) must(await sb.from('payments').insert(pays.map(payTo)))
  }
  commit({ ...db, tenants: [...db.tenants, ...list], payments: [...db.payments, ...pays], charges: [...db.charges, ...extra] })
  return list
}

/** The month a rent change should normally start: this month, or next month if this one already has a payment. */
export function rentChangeStart(t) {
  const cur = periodOf(today())
  const mine = db.payments.filter((p) => p.tenantId === t.id)
  if (!mine.length) return periodOf(new Date(t.joinedOn + 'T00:00:00')) // nothing paid yet: a correction
  let p = cur
  while (mine.some((x) => x.period === p)) p = nextPeriod(p)
  return p
}

/** Owner edits (any field). When the monthly amount changes, `rateFrom` says from which month; earlier months keep the old rent. */
export function updateTenant(id, { rateFrom, ...patch }) {
  patch = clean({ ...patch })
  delete patch.passHash
  const before = db.tenants.find((x) => x.id === id)
  let merged = { ...before, ...patch }
  if (merged.active) assertTenant(merged)
  if (monthlyDue(before) !== monthlyDue(merged)) patch.rates = changeRate(before, merged, isPeriod(rateFrom) ? rateFrom : rentChangeStart(before))
  if (['roomId', 'bed', 'houseId', 'active'].some((k) => k in patch)) {
    const placed = placeInBed(merged)
    Object.assign(patch, { roomId: placed.roomId, bed: placed.bed, room: placed.room })
  }
  merged = { ...merged, ...patch }
  patchCol('tenants', (a) => a.map((t) => (t.id === id ? merged : t)))
  remote(async () => {
    const withFiles = await uploadFiles(before.ownerId, id, patch)
    const res = await sb.from('tenants').update(tenantTo(withFiles)).eq('id', id)
    if (res.error) return res
    // Replaced documents: delete the old file so no stale copy of someone's ID is left behind.
    const old = [
      withFiles.photoPath && before.photoPath !== withFiles.photoPath && before.photoPath,
      withFiles.idDocPath && before.idDocPath !== withFiles.idDocPath && before.idDocPath,
    ].filter(Boolean)
    if (old.length) await sb.storage.from(BUCKET).remove(old)
    patchCol('tenants', (a) => a.map((t) => (t.id === id ? { ...t, photoPath: withFiles.photoPath || t.photoPath, idDocPath: withFiles.idDocPath || t.idDocPath } : t)))
    return res
  })
}

/** Permanently erase a resident: their record, payments, reminders, photo and ID document. */
export async function deleteTenant(id) {
  const t = db.tenants.find((x) => x.id === id)
  if (!t) return
  if (cloud) {
    const { data: files } = await sb.storage.from(BUCKET).list(`${t.ownerId}/${id}`, { limit: 100 })
    const paths = (files || []).map((f) => `${t.ownerId}/${id}/${f.name}`)
    if (paths.length) must(await sb.storage.from(BUCKET).remove(paths))
    must(await sb.from('tenants').delete().eq('id', id))
  }
  commit({
    ...db,
    tenants: db.tenants.filter((x) => x.id !== id),
    payments: db.payments.filter((p) => p.tenantId !== id),
    reminders: db.reminders.filter((x) => x.tenantId !== id),
    charges: db.charges.filter((x) => x.tenantId !== id),
  })
}

/**
 * Move someone out on `date`. Their bed is freed and unpaid rent stays on record until it's settled.
 * `settle` ({dues, deductions, reason, method, done}) records the deposit settlement; done = money has changed hands.
 */
export function moveOut(id, { date, settle } = {}) {
  const t = db.tenants.find((x) => x.id === id)
  const day = date || isoDay(today())
  if (day < t.joinedOn) throw new Error('The leaving date is before they moved in.')
  updateTenant(id, { active: false, movedOutOn: day, leavingOn: '', ...settlePatch(t, settle) })
}
function settlePatch(t, settle) {
  if (!settle) return {}
  const n = settlement({ deposit: t.deposit, dues: settle.dues, deductions: settle.deductions })
  return {
    settlement: { ...n, reason: text(settle.reason, 200), method: settle.method || '' },
    settledOn: settle.done ? isoDay(today()) : null,
  }
}
export function settleMoveOut(id, settle) {
  updateTenant(id, settlePatch(db.tenants.find((x) => x.id === id), settle))
}
/** Undo a move-out. If it was already settled, they start afresh from today. */
export function moveBackIn(id) {
  const t = db.tenants.find((x) => x.id === id)
  updateTenant(id, { active: true, movedOutOn: null, settledOn: null, settlement: null, ...(t.settledOn ? { joinedOn: isoDay(today()) } : {}) })
}

/* ---------- payments, charges & reminders ---------- */
/**
 * Record money received. It clears the oldest balance first; anything extra is an advance on the next months.
 * With `writeOff`, whatever is still owed today is forgiven instead of staying due.
 * Returns the rows created (for undo).
 */
export function recordPayment(tenantId, { amount, method = 'UPI', paidOn, writeOff = false, only }) {
  const t = db.tenants.find((x) => x.id === tenantId)
  const total = Math.round(Number(amount) || 0)
  if (total < 0 || total > 100000000) throw new Error('Check the amount.')
  const shares = only ? [{ period: only, amount: total, left: 0 }] : allocate(t, db.payments, db.charges, total)
  const day = paidOn || isoDay(today())
  const row = (period, amt, waived) => ({ id: uid(), tenantId, ownerId: t.ownerId, period, amount: amt, waived, method: amt ? method : 'Written off', paidOn: day, at: paidOn && paidOn !== isoDay(today()) ? new Date(paidOn).getTime() : Date.now() })
  const rows = shares.map((x) => row(x.period, x.amount, 0))
  if (writeOff) {
    for (const m of unpaidMonths(t, db.payments.filter((p) => p.tenantId === tenantId), db.charges.filter((c) => c.tenantId === tenantId))) {
      const got = rows.find((x) => x.period === m.period)
      const left = m.balance - (got?.amount || 0)
      if (left <= 0) continue
      if (got) got.waived = left
      else rows.push(row(m.period, 0, left))
    }
  }
  if (!rows.length) throw new Error('Enter the amount received.')
  patchCol('payments', (a) => [...a, ...rows])
  remote(() => sb.from('payments').insert(rows.map(payTo)))
  return rows
}
/** Put money that was written off back on the resident's dues. */
export function restoreWaived(tenantId, period) {
  const ids = db.payments.filter((p) => p.tenantId === tenantId && p.period === period && p.waived).map((p) => p.id)
  patchCol('payments', (a) => a.map((p) => (ids.includes(p.id) ? { ...p, waived: 0 } : p)))
  remote(() => sb.from('payments').update({ waived: 0 }).in('id', ids))
}
export function addCharge(tenantId, { label, amount, dueOn }) {
  const t = db.tenants.find((x) => x.id === tenantId)
  const c = { id: uid(), tenantId, ownerId: t.ownerId, label: text(label, 80), amount: Math.round(Number(amount) || 0), dueOn: dueOn || isoDay(today()) }
  if (!c.label) throw new Error('Say what the charge is for.')
  if (!(c.amount > 0 && c.amount <= 10000000)) throw new Error('Enter an amount above 0.')
  patchCol('charges', (a) => [...a, c])
  remote(() => sb.from('charges').insert(chargeTo(c)))
  return c
}
export function deleteCharge(id) {
  patchCol('charges', (a) => a.filter((c) => c.id !== id))
  remote(() => sb.from('charges').delete().eq('id', id))
}
export function undoPayment(id) {
  patchCol('payments', (a) => a.filter((p) => p.id !== id))
  remote(() => sb.from('payments').delete().eq('id', id))
}

export function logReminder(tenantId, period, channel) {
  const t = db.tenants.find((x) => x.id === tenantId)
  const r = { id: uid(), tenantId, period, channel, at: Date.now() }
  patchCol('reminders', (a) => [...a, r])
  remote(() => sb.from('reminders').insert({ id: r.id, tenant_id: tenantId, owner_id: t.ownerId, period, channel }))
}

/* ---------- backup ---------- */
export function exportOwner(ownerId) {
  const houses = db.houses.filter((h) => h.ownerId === ownerId)
  // In the cloud, leave out the temporary document links so the file can't be used to open anyone's ID.
  const tenants = db.tenants
    .filter((t) => t.ownerId === ownerId)
    .map(({ passHash, ...t }) => (cloud ? { ...t, photo: '', idDoc: t.idDoc ? { ...t.idDoc, data: '' } : null } : t)) // eslint-disable-line no-unused-vars
  const ids = new Set(tenants.map((t) => t.id))
  return {
    app: 'shalom-pg', version: 1, exportedAt: new Date().toISOString(),
    owner: { ...db.owners.find((o) => o.id === ownerId), passHash: undefined },
    houses, tenants,
    payments: db.payments.filter((p) => ids.has(p.tenantId)),
    reminders: db.reminders.filter((r) => ids.has(r.tenantId)),
    charges: db.charges.filter((c) => ids.has(c.tenantId)),
    rooms: db.rooms.filter((r) => r.ownerId === ownerId),
  }
}
export function importOwner(ownerId, data) {
  if (cloud) throw new Error('Restoring a backup is only available in offline mode.')
  if (data?.app !== 'shalom-pg') throw new Error('That file isn’t a Shalom PG backup.')
  const fix = (x) => ({ ...x, ownerId })
  const keep = (col, list = []) => [...db[col].filter((x) => !list.some((y) => y.id === x.id)), ...list]
  commit({
    ...db,
    houses: keep('houses', data.houses.map(fix)),
    tenants: keep('tenants', data.tenants.map(fix)),
    payments: keep('payments', data.payments),
    reminders: keep('reminders', data.reminders),
    charges: keep('charges', data.charges),
    rooms: keep('rooms', (data.rooms || []).map(fix)),
  })
}

/* ---------- demo (offline mode only) ---------- */
export async function seedDemo() {
  if (cloud) return
  const email = 'demo@shalompg.app'
  const existing = db.owners.find((x) => x.email === email)
  if (existing) return setSession({ role: 'owner', id: existing.id })
  const o = await signUp({ name: 'Demo Owner', email, password: 'demo1234' })
  updateOwner(o.id, { phone: '9800000000' })
  const h1 = addHouse(o.id, { name: 'Lotus House', address: '14, 3rd Cross, Koramangala' })
  const h2 = addHouse(o.id, { name: 'Banyan Residency', address: '7 Church Road, Indiranagar' })
  updateHouse(h1.id, { hue: 152 })
  updateHouse(h2.id, { hue: 24 })
  const now = today()
  const d = now.getDate()
  const back = (months) => isoDay(new Date(now.getFullYear(), now.getMonth() - months, 1))
  const dayIn = (n) => ((d - 1 + n + 28) % 28) + 1 // due day n days from today (wraps within 1..28)
  const people = [
    [h1, 'Ananya Rao', '9876543210', 'ananya.rao@example.com', '101', 9500, dayIn(0), 'Software engineer'],
    [h1, 'Rohit Menon', '9845012345', 'rohit.m@example.com', '102', 9000, dayIn(-4), 'MBA student'],
    [h1, 'Priya Shah', '9900112233', 'priya.shah@example.com', '201', 11000, dayIn(1), 'Designer'],
    [h1, 'Karan Gill', '9811122233', 'karan.gill@example.com', '202', 9500, dayIn(-10), 'Analyst'],
    [h2, 'Meera Iyer', '9822334455', 'meera.i@example.com', 'A1', 8500, dayIn(1), 'Nurse'],
    [h2, 'Arjun Das', '9833445566', 'arjun.das@example.com', 'A2', 8500, dayIn(-2), 'Student'],
    [h2, 'Sneha Kulkarni', '9844556677', 'sneha.k@example.com', 'B1', 10000, dayIn(12), 'Teacher'],
    [h2, 'Dev Malhotra', '9866778899', 'dev.m@example.com', 'B2', 9000, dayIn(5), 'Photographer'],
  ]
  for (const [h, name, phone, mail, room, rent, dueDay, occupation] of people) {
    const t = addTenant(o.id, h.id, {
      name, phone, email: mail, room, rent, deposit: rent * 2, dueDay, occupation, joinedOn: back(3),
      emergencyName: 'Parent', emergencyPhone: '9000000000',
    })
    let p = periodOf(new Date(t.joinedOn))
    const cur = periodOf(now)
    while (p < cur) {
      if (dueDateFor(t, p) >= new Date(t.joinedOn + 'T00:00:00')) recordPayment(t.id, { amount: rent, only: p, paidOn: isoDay(dueDateFor(t, p)) })
      p = nextPeriod(p)
    }
    if (name === 'Sneha Kulkarni') recordPayment(t.id, { amount: rent, only: cur })
    if (name === 'Karan Gill') undoPayment(db.payments.filter((x) => x.tenantId === t.id).sort((a, b) => b.period.localeCompare(a.period))[0].id)
  }
  for (const h of [h1, h2]) {
    const here = db.tenants.filter((t) => t.houseId === h.id)
    const rooms = await addRooms(h.id, [...suggestRooms(here).map((r) => ({ name: r.name, beds: 2 })), { name: h === h1 ? '203' : 'B3', beds: 3 }])
    for (const t of here) assignBed(t.id, rooms.find((r) => r.name === t.room).id, 1)
  }
  setSession({ role: 'owner', id: o.id })
}
