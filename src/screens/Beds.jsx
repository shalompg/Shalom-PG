// Bed map: rooms and beds of a house, who is in each bed, and what's free.
import { useEffect, useMemo, useState } from 'react'
import { BedDouble, Plus, Pencil, Trash2, X, UserPlus, ArrowRight } from 'lucide-react'
import { addRooms, updateRoom, deleteRoom, assignBed, bedsOf, bedLabel, suggestRooms } from '../store'
import { fmtDate } from '../reminders'
import { Sheet, Field, Avatar, Empty, Segmented, useToast } from '../ui'
import { useOwner } from './Owner'

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })
export const roomsIn = (rooms, houseId) => rooms.filter((r) => r.houseId === houseId).sort(byName)

/** Bed counts for one house: total, taken, free. */
export function bedNumbers(rooms, tenants, houseId) {
  const beds = roomsIn(rooms, houseId).flatMap((r) => bedsOf(r, tenants))
  const taken = beds.filter((b) => b.tenant).length
  return { total: beds.length, taken, free: beds.length - taken }
}

export function BedMap({ house, onAdd }) {
  const { rooms, tenants, open } = useOwner()
  const list = roomsIn(rooms, house.id)
  const live = tenants.filter((t) => t.active && t.houseId === house.id)
  const loose = live.filter((t) => !t.roomId)
  const n = bedNumbers(rooms, tenants, house.id)
  const [setup, setSetup] = useState(false)
  const [editing, setEditing] = useState(null)
  const [placing, setPlacing] = useState(null) // resident waiting for a bed, or {room, bed} waiting for a person

  return (
    <section className="block">
      <div className="block-head">
        <h2><BedDouble size={18} /> Beds</h2>
        {list.length > 0 && <button className="btn sm" onClick={() => setSetup(true)}><Plus size={14} /> Add rooms</button>}
      </div>

      {list.length === 0 ? (
        <Empty icon={BedDouble} title="Set up the bed map" action={<button className="btn primary" onClick={() => setSetup(true)}><Plus size={18} /> Set up rooms</button>}>
          Add the rooms and beds in {house.name} once, then see at a glance which beds are free.
        </Empty>
      ) : (
        <>
          <p className="bed-summary">
            <strong>{n.free} free</strong> of {n.total} beds
            <span className="bed-key"><i className="k-free" /> Free <i className="k-taken" /> Taken <i className="k-leaving" /> Leaving soon</span>
          </p>
          <div className="rooms">
            {list.map((room) => (
              <div key={room.id} className="room">
                <div className="room-head">
                  <strong>Room {room.name}</strong>
                  <button className="icon-btn" aria-label={`Edit room ${room.name}`} onClick={() => setEditing(room)}><Pencil size={15} /></button>
                </div>
                {bedsOf(room, tenants).map(({ bed, tenant: t }) => (
                  <button
                    key={bed}
                    className={'bed ' + (t ? (t.leavingOn ? 'leaving' : 'taken') : 'free')}
                    onClick={() => (t ? open(t.id) : loose.length ? setPlacing({ room, bed }) : onAdd({ roomId: room.id, bed }))}
                  >
                    {t ? <Avatar name={t.name} src={t.photo} size={32} /> : <span className="bed-plus"><Plus size={16} /></span>}
                    <span className="bed-text">
                      <span>{t ? t.name : 'Free'}</span>
                      <small>{room.beds > 1 ? `Bed ${bedLabel(room, bed).split('-').pop()}` : 'Single bed'}{t?.leavingOn ? ` · leaves ${fmtDate(t.leavingOn)}` : ''}</small>
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
          {loose.length > 0 && (
            <div className="loose">
              <h4 className="sub-head">No bed chosen yet ({loose.length})</h4>
              {loose.map((t) => (
                <button key={t.id} className="bed taken" onClick={() => setPlacing({ tenant: t })}>
                  <Avatar name={t.name} src={t.photo} size={32} />
                  <span className="bed-text"><span>{t.name}</span><small>{t.room ? `Typed as “${t.room}”` : 'No room typed'}</small></span>
                  <span className="bed-go">Choose bed <ArrowRight size={14} /></span>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      <RoomSetup open={setup} onClose={() => setSetup(false)} house={house} />
      <RoomEdit room={editing} onClose={() => setEditing(null)} />
      <PlaceSheet what={placing} onClose={() => setPlacing(null)} rooms={list} loose={loose} onAdd={onAdd} />
    </section>
  )
}

/* ---------- choose a person for a bed, or a bed for a person ---------- */
function PlaceSheet({ what, onClose, rooms, loose, onAdd }) {
  const { tenants } = useOwner()
  const toast = useToast()
  const put = (t, room, bed) => {
    try {
      assignBed(t.id, room.id, bed)
      toast(`${t.name} is in ${bedLabel(room, bed)}`, { tone: 'ok' })
      onClose()
    } catch (x) {
      toast(x.message, { tone: 'danger' })
    }
  }
  const free = what?.tenant ? rooms.flatMap((room) => bedsOf(room, tenants).filter((b) => !b.tenant).map((b) => ({ room, bed: b.bed }))) : []
  return (
    <Sheet open={!!what} onClose={onClose} size="sm" title={what?.tenant ? 'Choose a bed' : 'Who is in this bed?'} subtitle={what && (what.tenant ? what.tenant.name : bedLabel(what.room, what.bed))}>
      {what?.tenant && (
        free.length ? (
          <div className="month-chips">
            {free.map(({ room, bed }) => <button key={room.id + bed} className="month-chip" onClick={() => put(what.tenant, room, bed)}>{bedLabel(room, bed)}</button>)}
          </div>
        ) : <p className="muted">Every bed in this house is taken. Add a room, or move someone first.</p>
      )}
      {what?.room && (
        <div className="stack">
          <button className="btn primary lg" onClick={() => { onAdd({ roomId: what.room.id, bed: what.bed }); onClose() }}><UserPlus size={17} /> Add a new resident</button>
          <div>
            <h4 className="sub-head">Or someone already here</h4>
            {loose.map((t) => (
              <button key={t.id} className="bed taken" onClick={() => put(t, what.room, what.bed)}>
                <Avatar name={t.name} src={t.photo} size={32} />
                <span className="bed-text"><span>{t.name}</span><small>{t.room ? `Typed as “${t.room}”` : 'No room typed'}</small></span>
              </button>
            ))}
          </div>
        </div>
      )}
    </Sheet>
  )
}

/* ---------- set up rooms ---------- */
function RoomSetup({ open, onClose, house }) {
  const { rooms, tenants } = useOwner()
  const toast = useToast()
  const mine = roomsIn(rooms, house.id)
  const suggested = useMemo(
    () => (open && !mine.length ? suggestRooms(tenants.filter((t) => t.active && t.houseId === house.id && !t.roomId)) : []),
    [open], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const [mode, setMode] = useState('many')
  const [list, setList] = useState([])
  const [f, setF] = useState({ from: '101', to: '104', name: '', beds: 2 })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setList(suggested.map((r) => ({ name: r.name, beds: r.beds, people: r.people })))
    setMode(suggested.length ? 'one' : 'many')
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const known = new Set([...mine, ...list].map((r) => r.name.toLowerCase()))
  const add = () => {
    let names = [f.name.trim()]
    if (mode === 'many') {
      const [a, b] = [Number(f.from), Number(f.to)]
      if (!Number.isInteger(a) || !Number.isInteger(b) || b < a || b - a > 99) return toast('Use room numbers like 101 to 110.', { tone: 'danger' })
      names = Array.from({ length: b - a + 1 }, (_, i) => String(a + i))
    }
    const beds = Number(f.beds)
    if (!(beds >= 1 && beds <= 30)) return toast('Beds must be between 1 and 30.', { tone: 'danger' })
    const fresh = names.filter((x) => x && !known.has(x.toLowerCase()))
    if (!fresh.length) return toast(names[0] ? 'Those rooms are already on the list.' : 'Type a room name.', { tone: 'danger' })
    setList((l) => [...l, ...fresh.map((name) => ({ name, beds }))].sort(byName))
    setF((x) => ({ ...x, name: '' }))
  }
  const setBeds = (i, beds) => setList((l) => l.map((r, k) => (k === i ? { ...r, beds } : r)))
  const save = async () => {
    setBusy(true)
    try {
      for (const r of list) {
        const need = Math.max(0, ...(r.people || []).map((p) => p.bed))
        if (Number(r.beds) < need) throw new Error(`Room ${r.name} has ${r.people.length} people, so it needs at least ${need} beds.`)
      }
      const made = await addRooms(house.id, list)
      let placed = 0
      list.forEach((r, i) => (r.people || []).forEach((p) => { assignBed(p.id, made[i].id, p.bed); placed++ }))
      toast(`${made.length} room${made.length === 1 ? '' : 's'} added${placed ? ` · ${placed} resident${placed === 1 ? '' : 's'} placed` : ''}`, { tone: 'ok' })
      onClose()
    } catch (x) {
      toast(x.message, { tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }
  const beds = list.reduce((a, r) => a + (Number(r.beds) || 0), 0)

  return (
    <Sheet open={open} onClose={onClose} title={mine.length ? 'Add rooms' : 'Set up rooms'} subtitle={house.name} size="md"
      footer={<button className="btn primary lg grow" disabled={!list.length || busy} onClick={save}>{busy ? 'Saving…' : list.length ? `Save ${list.length} room${list.length === 1 ? '' : 's'}, ${beds} beds` : 'Add a room first'}</button>}
    >
      <div className="stack">
        {suggested.length > 0 && (
          <p className="hint-box">These rooms come from what you typed for each resident. Check the number of beds in each one, including empty beds, and add any empty rooms.</p>
        )}
        {list.length > 0 && (
          <div className="room-list">
            {list.map((r, i) => (
              <div key={r.name} className="room-line">
                <span><strong>Room {r.name}</strong>{r.people?.length > 0 && <small>{r.people.length} staying</small>}</span>
                <label><span className="muted small">Beds</span> <input type="number" inputMode="numeric" min="1" max="30" value={r.beds} onChange={(e) => setBeds(i, e.target.value)} aria-label={`Beds in room ${r.name}`} /></label>
                <button type="button" className="icon-btn" aria-label={`Remove room ${r.name}`} onClick={() => setList((l) => l.filter((_, k) => k !== i))}><X size={16} /></button>
              </div>
            ))}
          </div>
        )}
        <div className="room-add">
          <Segmented id="room-mode" value={mode} onChange={setMode} options={[['many', 'Several rooms'], ['one', 'One room']]} />
          <div className="grid-3">
            {mode === 'many' ? (
              <>
                <Field label="From room" inputMode="numeric" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
                <Field label="To room" inputMode="numeric" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
              </>
            ) : (
              <Field label="Room name or number" value={f.name} maxLength={30} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="101" />
            )}
            <Field label="Beds in each" type="number" inputMode="numeric" min="1" max="30" value={f.beds} onChange={(e) => setF({ ...f, beds: e.target.value })} />
          </div>
          <button type="button" className="btn" onClick={add}><Plus size={15} /> Add to list</button>
        </div>
      </div>
    </Sheet>
  )
}

function RoomEdit({ room, onClose }) {
  const toast = useToast()
  const [f, setF] = useState({ name: '', beds: 1 })
  useEffect(() => { if (room) setF({ name: room.name, beds: room.beds }) }, [room])
  const run = async (fn, done) => {
    try {
      await fn()
      toast(done, { tone: 'ok' })
      onClose()
    } catch (x) {
      toast(x.message, { tone: 'danger' })
    }
  }
  return (
    <Sheet open={!!room} onClose={onClose} title="Edit room" subtitle={room?.name} size="sm">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); run(() => updateRoom(room.id, f), 'Room saved') }}>
        <Field label="Room name or number" value={f.name} maxLength={30} required onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Field label="Beds" type="number" inputMode="numeric" min="1" max="30" required value={f.beds} onChange={(e) => setF({ ...f, beds: e.target.value })} />
        <button className="btn primary lg">Save room</button>
        <button type="button" className="btn ghost danger-text" onClick={() => confirm(`Delete room ${room.name}?`) && run(() => deleteRoom(room.id), 'Room deleted')}><Trash2 size={15} /> Delete room</button>
      </form>
    </Sheet>
  )
}

/** Room + bed pickers for the resident form. Falls back to a plain text box until the house has rooms. */
export function BedField({ houseId, tenantId, roomId, bed, room, onPick, onText }) {
  const { rooms, tenants } = useOwner()
  const list = roomsIn(rooms, houseId)
  if (!list.length) return <Field label="Room / bed" value={room} onChange={(e) => onText(e.target.value)} placeholder="101-A" />
  const free = list.flatMap((r) => bedsOf(r, tenants).filter((b) => !b.tenant || b.tenant.id === tenantId).map((b) => ({ r, bed: b.bed })))
  return (
    <Field label="Bed" hint={free.length ? undefined : 'Every bed in this house is taken.'}>
      <select value={roomId ? `${roomId}:${bed}` : ''} onChange={(e) => { const [r, b] = e.target.value.split(':'); onPick(r || null, b ? Number(b) : null) }}>
        <option value="">Choose later</option>
        {free.map(({ r, bed: b }) => <option key={r.id + b} value={`${r.id}:${b}`}>{bedLabel(r, b)}</option>)}
      </select>
    </Field>
  )
}
