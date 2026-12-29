// The trainer dashboard (docs/TRAINERS.md): the people who connected to me, what each of them
// shares, who needs a nudge, and one gym's whole picture for its gym lead. Only for sessions that
// train someone or lead a gym (config.trainers.roles); every number on it is a projection the
// server built from what each member chose to share, and it lives in this screen's memory only.
//
//   /trainer            the unified list (and on a wide screen, the detail beside it)
//   /trainer/m/:id      one member
import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { fmtDaysAgo, todayISO } from '../lib/format.ts'
import { categoryLabel } from '../lib/sharing-api.js'
import {
  getOverview, getMembers, getMember, getGym, sendOps, answerRequest, dropMember, setGymTrainer,
  sortMembers, trainerError, trainerRoles, showsDashboard,
} from '../lib/trainer-api.js'
import { confirmSheet } from '../sheets.jsx'
import { Section, Row, Button, SearchField, Segmented, Check, TextField, openSelectSheet } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'
import TrainerMember, { Avatar, FlagPill } from '../components/TrainerMember.jsx'
import { InviteSheet, GymCodeSheet, AssignSheet, CommentSheet, WeighSheet, WorkoutEditSheet, WorkoutAddSheet, MeasureSheet, DayWorkoutSheet } from '../components/TrainerSheets.jsx'

// Held for this visit of the dashboard only (never stored): going from the list to a member and
// back does not fetch the list again for a few seconds.
let listCache = null
const SORTS = () => [{ value: 'attention', label: t('Needs you first') }, { value: 'last', label: t('Last workout') }, { value: 'streak', label: t('Streak') }, { value: 'name', label: t('Name') }]
const CACHE_MS = 15000

function useWide() {
  const q = '(min-width: 1000px)'
  const get = () => { try { return !!window.matchMedia?.(q).matches } catch { return false } }
  const [wide, setWide] = useState(get)
  useEffect(() => {
    let m; try { m = window.matchMedia?.(q) } catch { m = null }
    if (!m?.addEventListener) return
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

// This week as dots: filled for a session done, a ring for a planned day still to come.
function WeekDots({ week }) {
  if (!week) return null
  const total = Math.max(week.planned || 0, week.done || 0)
  if (!total) return null
  return <span className="tr-dots" aria-label={t('{0} of {1} this week', week.done, week.planned || week.done)}>
    {Array.from({ length: Math.min(total, 7) }, (_, i) => <i key={i} className={i < week.done ? 'on' : ''} />)}
  </span>
}

function metaLine(s, today) {
  if (!s || !('lastWorkout' in s)) return s?.shares?.length ? t('Shares: {0}', s.shares.map(categoryLabel).join(', ')) : t('Shares nothing right now')
  const parts = [s.lastWorkout ? t('Trained {0}', fmtDaysAgo(s.lastWorkout, today)) : t('No workout yet')]
  if (s.streak) parts.push(t('{0} wk streak', s.streak))
  return parts.join(' · ')
}

function MemberRow({ m, today, selecting, picked, onPick, onOpen, current, showGym }) {
  const hold = useRef(null)
  const start = () => { clearTimeout(hold.current); hold.current = setTimeout(() => { hold.current = 'fired'; onPick(m, true) }, 450) }
  const end = () => { if (hold.current !== 'fired') clearTimeout(hold.current) }
  const click = () => {
    if (hold.current === 'fired') { hold.current = null; return }
    if (selecting) onPick(m); else onOpen(m)
  }
  const flags = m.summary?.flags || []
  return <div className={'tr-row' + (current ? ' cur' : '') + (m.paused ? ' paused' : '')}>
    {selecting && <Check checked={picked} onChange={() => onPick(m)} label={t('Select {0}', m.member.name)} />}
    <button className="tr-row-b" onClick={click} onPointerDown={start} onPointerUp={end} onPointerLeave={end} onContextMenu={e => { e.preventDefault(); onPick(m, true) }}
      aria-current={current ? 'true' : undefined}>
      <Avatar id={m.member.id} name={m.member.name} />
      <span className="tr-row-m">
        <span className="tr-row-t">{m.member.name}</span>
        <span className="tr-row-s">{m.paused ? t('Paused for now. Nothing is shared while it is.') : metaLine(m.summary, today)}{showGym ? ' · ' + (m.gym ? m.gym.name : t('Private client')) : ''}</span>
        {!m.paused && flags.length > 0 && <span className="tr-flags">{flags.slice(0, 2).map(f => <FlagPill key={f.kind} f={f} exNames={m.exNames} />)}{flags.length > 2 && <span className="tr-pill more">+{flags.length - 2}</span>}</span>}
      </span>
      {!m.paused && <WeekDots week={m.summary?.week} />}
      {!selecting && <Icon name="chevronRight" className="tr-row-c" />}
    </button>
  </div>
}

function Requests({ overview, reload }) {
  const toast = useUI(s => s.toast)
  const reqs = overview?.requests || []
  if (!reqs.length) return null
  const answer = (r, yes) => answerRequest(r.id, yes).then(() => { toast(yes ? t('{0} is connected', r.member.name) : t('Turned down. They will not be told why.')); reload() }).catch(e => toast(trainerError(e)))
  return <Section title={t('Want to connect')} footer={t('Confirming lets you see what they ticked. Nothing else.')}>
    {reqs.map(r => <div key={r.id} className="lrow tr-req">
      <Avatar id={r.member.id} name={r.member.name} size={34} />
      <span className="lrow-m"><span className="lrow-t">{r.member.name}</span>
        <span className="lrow-s">{Object.entries(r.scopes || {}).filter(([, v]) => v !== 'off').map(([k]) => categoryLabel(k)).join(', ')}</span></span>
      <Button size="xs" variant="tinted" onClick={() => answer(r, true)}>{t('Confirm')}</Button>
      <Button size="xs" variant="plain" className="dim" onClick={() => answer(r, false)}>{t('Not now')}</Button>
    </div>)}
  </Section>
}

// Unified athlete list: combines direct trainer members and gym members in one place.
function MemberList({ list, overview, gym, reload, reloadGym, selected, setSelected, openMember, currentId, loading }) {
  const toast = useUI(s => s.toast)
  const openSheet = useUI(s => s.openSheet)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('attention')
  const [filter, setFilter] = useState('all')
  const [selecting, setSelecting] = useState(false)
  const [add, setAdd] = useState('')
  const today = list?.today || gym?.today || todayISO()
  const direct = list?.members || []
  const connectedIds = useMemo(() => new Set(direct.map(m => m.member.id)), [direct])
  const gymExtra = useMemo(() => {
    const gm = gym?.members || []
    const q = query.trim().toLowerCase()
    return gm.filter(m => !connectedIds.has(m.member.id) && (!q || m.member.name.toLowerCase().includes(q)))
  }, [gym, connectedIds, query])
  const shown = useMemo(() => sortMembers(direct, sort, query, filter), [direct, sort, query, filter])
  const pick = (m, enter) => {
    if (enter && !selecting) setSelecting(true)
    setSelected(s => (s.includes(m.member.id) ? s.filter(x => x !== m.member.id) : [...s, m.member.id]))
  }
  const stop = () => { setSelecting(false); setSelected([]) }
  const allSelectable = [...direct, ...gymExtra.filter(m => m.sharesWithLead).map(m => ({ ...m, levels: m.levels || { plans: 'apply' } }))]
  const chosen = allSelectable.filter(m => selected.includes(m.member.id))
  const assign = () => openSheet(close => <AssignSheet members={chosen} close={close} done={() => { stop(); reload() }} />)
  const invite = () => openSheet(close => <InviteSheet overview={overview} close={close} />)
  const addTrainer = () => setGymTrainer(gym.gym.id, add.trim(), true).then(r => { toast(t('{0} trains here now', r.trainer.name)); setAdd(''); reloadGym() }).catch(e => toast(trainerError(e)))
  const remove = tr => confirmSheet({
    title: t('Take {0} off {1}?', tr.name, gym.gym.name),
    message: t('Their members here pause at once and get 30 days to keep training with them privately.'),
    confirmText: t('Remove'), danger: true,
    onConfirm: () => setGymTrainer(gym.gym.id, tr.id, false).then(() => { toast(t('Done')); reloadGym() }).catch(e => toast(trainerError(e))),
  })
  const totalCount = direct.length + gymExtra.length
  const mixed = new Set(direct.map(m => m.gym?.id || '')).size > 1
  const title = gym?.gym?.name || t('Trainer')
  const sub = totalCount
    ? (gym ? t('{0} athletes · {1} connected', totalCount, direct.length) : t('{0} people trust you with their training', totalCount))
    : t('Nobody connected yet')
  return <div className="tr-list">
    <div className="hdr">
      <div><h1>{title}</h1><div className="sub">{sub}</div></div>
      <div className="hdr-actions">
        {totalCount > 0 && <Button size="sm" variant="plain" onClick={selecting ? stop : () => setSelecting(true)}>{selecting ? t('Done') : t('Select')}</Button>}
        <button className="iconbtn" onClick={gym ? () => openSheet(close => <GymCodeSheet gym={gym.gym} close={close} />) : invite} aria-label={gym ? t('Gym join code') : t('Connect a member')}><Icon name="qr" /></button>
      </div>
    </div>
    <Requests overview={overview} reload={reload} />
    {totalCount > 0 && <>
      <SearchField value={query} onChange={e => setQuery(e.target.value)} onClear={() => setQuery('')} placeholder={t('Search members')} aria-label={t('Search members')} />
      {direct.length > 0 && <div className="tr-controls">
        <div className="tr-chips" role="group" aria-label={t('Filter')}>
          {[{ value: 'all', label: t('All') }, { value: 'attention', label: t('Needs you') }, { value: 'pr', label: t('PRs') }, { value: 'inactive', label: t('Quiet') }].map(o =>
            <button key={o.value} className={'chip nocap' + (filter === o.value ? ' on' : '')} aria-pressed={filter === o.value} onClick={() => setFilter(o.value)}>{o.label}</button>)}
        </div>
        <button className="iconbtn tr-sort" aria-label={t('Sort: {0}', SORTS().find(o => o.value === sort)?.label)} aria-haspopup="dialog"
          onClick={() => openSelectSheet({ title: t('Sort'), value: sort, options: SORTS(), onChange: setSort })}><Icon name="chevronsUpDown" /></button>
      </div>}
    </>}
    {loading && !list && <p className="muted small tr-pad">{t('Loading…')}</p>}
    {list && !totalCount && <div className="tr-hello">
      <Icon name="qr" />
      <p>{t('Make a code, they scan it, they choose what you see. That is the whole handshake.')}</p>
      <Button variant="primary" onClick={invite}>{t('Connect a member')}</Button>
    </div>}
    {totalCount > 0 && !shown.length && !gymExtra.length && <p className="tr-empty">{t('Nobody here with that. Try another filter.')}</p>}
    <div className="tr-rows">
      {shown.map(m => <MemberRow key={m.grantId} m={m} today={today} selecting={selecting} picked={selected.includes(m.member.id)} showGym={mixed}
        onPick={pick} onOpen={openMember} current={currentId === m.member.id} />)}
      {filter === 'all' && gymExtra.map(m => <div key={m.member.id} className={'tr-row' + (currentId === m.member.id ? ' cur' : '')}>
        {selecting && m.sharesWithLead && <Check checked={selected.includes(m.member.id)} onChange={() => pick(m)} label={t('Select {0}', m.member.name)} />}
        <button className="tr-row-b" disabled={!m.sharesWithLead} onClick={() => (selecting ? pick(m) : openMember({ member: m.member }))}
          aria-current={currentId === m.member.id ? 'true' : undefined}>
          <Avatar id={m.member.id} name={m.member.name} />
          <span className="tr-row-m">
            <span className="tr-row-t">{m.member.name}</span>
            <span className="tr-row-s">{[m.trainers.map(x => x.name).join(', ') || t('No trainer'), m.sharesWithLead ? metaLine(m.summary, today) : t('Shares nothing with you')].join(' · ')}</span>
            {(m.summary?.flags || []).length > 0 && <span className="tr-flags">{m.summary.flags.map(f => <FlagPill key={f.kind} f={f} />)}</span>}
          </span>
          {m.sharesWithLead && !selecting && <Icon name="chevronRight" className="tr-row-c" />}
        </button>
      </div>)}
    </div>
    {gym && <Section title={t('Trainers')} footer={t('Add a trainer by the account id from their Settings. Members still decide what each trainer sees.')}>
      {gym.trainers.map(tr => <Row key={tr.id} icon="personCircle" iconTint="var(--acc)" title={tr.name} subtitle={t('Members: {0}', tr.members)}>
        <Button size="xs" variant="plain" className="tr-danger" onClick={() => remove(tr)}>{t('Remove')}</Button>
      </Row>)}
      <div className="tr-add">
        <TextField value={add} onChange={e => setAdd(e.target.value)} placeholder={t('Account id')} aria-label={t('Account id')} autoCapitalize="off" spellCheck={false} />
        <Button size="sm" variant="tinted" disabled={!add.trim()} onClick={addTrainer}>{t('Add')}</Button>
      </div>
    </Section>}
    {selecting && <div className="tr-bulk" role="toolbar" aria-label={t('Selected members')}>
      <span>{t('{0} selected', chosen.length)}</span>
      <Button variant="primary" size="sm" icon="dumbbell" disabled={!chosen.length} onClick={assign}>{t('Assign a routine')}</Button>
    </div>}
  </div>
}

// The exercises a member did lately, newest first: the quick picks when logging a workout for them.
const recentIds = d => [...new Set((d.workouts?.list || []).flatMap(w => w.entries.map(e => String(e.id))))]

function Detail({ id, entry, onBack, reloadList }) {
  const toast = useUI(s => s.toast)
  const openSheet = useUI(s => s.openSheet)
  const nav = useNavigate()
  const [d, setD] = useState(null)
  const [err, setErr] = useState(null)
  const [more, setMore] = useState(false)
  const load = () => getMember(id).then(r => { setD(r); setErr(null) }).catch(e => setErr(trainerError(e)))
  useEffect(() => { setD(null); setErr(null); load() }, [id])
  if (err) return <div className="tr-detail"><p className="tr-empty" role="alert">{err}</p>{onBack && <Button onClick={onBack}>{t('Back')}</Button>}</div>
  if (!d) return <div className="tr-detail"><p className="muted small tr-pad">{t('Loading…')}</p></div>
  const member = d.member
  const mine = (d.grants || []).find(g => g.kind === 'trainer' || g.kind === 'lead')
  const levels = d.levels || {}
  const asMember = { member, levels }
  const writable = c => levels[c] === 'suggest' || levels[c] === 'apply'
  const older = () => { setMore(true); getMember(id, d.workouts.next).then(r => setD(x => ({ ...x, workouts: { list: [...x.workouts.list, ...r.workouts.list], next: r.workouts.next } }))).catch(e => toast(trainerError(e))).finally(() => setMore(false)) }
  const removeRoutine = r => confirmSheet({
    title: t('Remove {0}?', r.name), message: levels.plans === 'apply' ? t('{0} can undo it from their side.', member.name) : t('{0} gets it as a suggestion.', member.name),
    confirmText: t('Remove'), danger: true,
    onConfirm: () => sendOps(member.id, [{ op: 'routine.remove', id: r.id }]).then(x => { toast(x.applied ? t('Removed') : t('Sent. {0} decides.', member.name)); load() }).catch(e => toast(trainerError(e))),
  })
  const disconnect = () => confirmSheet({
    title: t('Disconnect {0}?', member.name), message: t('You stop seeing anything at once. What you assigned stays theirs.'),
    confirmText: t('Disconnect'), danger: true,
    onConfirm: () => dropMember(mine.id).then(() => { toast(t('Disconnected')); reloadList(); nav('/trainer', { replace: true }) }).catch(e => toast(trainerError(e))),
  })
  const moveWorkoutDay = (r, fromIso, toIso) => {
    if (!r || !fromIso || !toIso || fromIso === toIso) return
    const fromWd = new Date(fromIso + 'T12:00:00').getDay()
    const week = d.plans?.week || {}
    const ops = []
    const stripMeta = obj => {
      const out = { ...obj }
      delete out.id; delete out._by; delete out.origin; delete out._ts; delete out._f; delete out._u
      return out
    }
    if (r.schedule?.repeat === false) {
      // Distinct single-day workout: move it directly to the target date and clean up any legacy weekday pointer.
      const payload = stripMeta(r)
      payload.schedule = {
        ...(r.schedule || {}),
        date: toIso,
        repeat: false,
        until: toIso,
        forRoutineId: null,
      }
      ops.push({ op: 'routine.put', id: r.id, routine: payload })
      const fromIds = [].concat(week[fromWd] || [])
      if (fromIds.includes(r.id)) {
        ops.push({ op: 'week.set', day: fromWd, ids: fromIds.filter(x => x !== r.id) })
      }
    } else {
      // Repeating weekly workout: keep every other week intact by skipping `fromIso` on the template
      // and automatically saving a brand-new distinct single-day workout entity onto `toIso`.
      const updatedTemplate = stripMeta(r)
      const prevSkips = Array.isArray(r.schedule?.skipDates) ? r.schedule.skipDates : []
      updatedTemplate.schedule = {
        ...(r.schedule || { repeat: true }),
        repeat: true,
        skipDates: prevSkips.includes(fromIso) ? prevSkips : [...prevSkips, fromIso],
      }
      ops.push({ op: 'routine.put', id: r.id, routine: updatedTemplate })

      const movedCopy = stripMeta(r)
      movedCopy.schedule = {
        date: toIso,
        repeat: false,
        until: toIso,
        forRoutineId: null,
      }
      ops.push({ op: 'routine.put', routine: movedCopy, origin: { kind: 'trainer', id: 'self' } })
    }
    sendOps(member.id, ops)
      .then(x => {
        toast(x.applied ? t('Moved “{0}” to {1}', r.name, toIso) : t('Sent. {0} decides.', member.name))
        load()
      })
      .catch(e => { toast(trainerError(e)); load() })
  }
  const safeD = d.plans || levels.plans === 'off' ? d : { ...d, plans: { routines: [], week: {} } }
  return <TrainerMember d={safeD} onBack={onBack} more={more}
    onMore={older}
    onComment={levels.workouts !== 'off' && mine ? w => openSheet(close => <CommentSheet member={member} workout={w} close={close} done={load} />) : null}
    onAssign={writable('plans') && mine ? () => openSheet(close => <AssignSheet members={[asMember]} close={close} done={load} />) : null}
    onWeigh={writable('bodyweight') && mine ? () => openSheet(close => <WeighSheet member={member} unit={d.unit} level={levels.bodyweight} close={close} done={load} />) : null}
    onEdit={writable('workouts') && mine ? w => openSheet(close => <WorkoutEditSheet member={member} workout={w} customEx={d.customEx} unit={d.unit} level={levels.workouts} close={close} done={load} />) : null}
    onLog={writable('workouts') && mine ? () => openSheet(close => <WorkoutAddSheet member={member} recent={recentIds(d)} customEx={d.customEx} unit={d.unit} level={levels.workouts} close={close} done={load} />) : null}
    onMeasure={writable('measurements') && mine ? () => openSheet(close => <MeasureSheet member={member} level={levels.measurements} close={close} done={load} />) : null}
    onLogVitals={writable('metrics') && mine ? payload => fetch('/api/trainer/vitals', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberId: member.id, ...payload }),
    }).then(r => r.json()).then(res => { if (!res.ok) throw new Error(res.error || 'Failed'); toast(t('Vitals saved')); load() }).catch(e => toast(e.message || trainerError(e))) : null}
    onRemoveRoutine={writable('plans') && mine ? removeRoutine : null}
    onEditDay={writable('plans') && mine ? (r, date, allRoutines) => openSheet(close => <DayWorkoutSheet member={member} routine={r} date={date} customEx={d.customEx} allRoutines={allRoutines || d.plans?.routines || []} close={close} done={load} />) : null}
    onAssignDate={writable('plans') && mine ? date => openSheet(close => <AssignSheet members={[asMember]} initialDate={date} close={close} done={load}
      onNewForDate={picked => openSheet(close2 => <DayWorkoutSheet member={member} routine={null} date={picked || date} customEx={d.customEx} allRoutines={d.plans?.routines || []} close={close2} done={load} />)} />) : null}
    onMoveDay={writable('plans') && mine ? moveWorkoutDay : null}
    onDisconnect={mine?.kind === 'trainer' ? disconnect : null} />
}

export default function TrainerPage() {
  const config = useStore(s => s.config)
  if (!config) return <p className="muted small tr-pad">{t('Loading…')}</p>
  if (!showsDashboard(config)) return <Navigate to="/home" replace />
  return <Dashboard config={config} />
}

function Dashboard({ config }) {
  const roles = trainerRoles(config)
  const toast = useUI(s => s.toast)
  const nav = useNavigate()
  const loc = useLocation()
  const { id } = useParams()
  const wide = useWide()
  const gymParam = new URLSearchParams(loc.search).get('gym')
  const [list, setList] = useState(() => (listCache && Date.now() - listCache.at < CACHE_MS ? listCache.list : null))
  const [overview, setOverview] = useState(() => listCache?.overview || null)
  const [gym, setGym] = useState(() => listCache?.gym || null)
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState([])
  const load = () => {
    setLoading(true)
    Promise.all([roles.trainer ? getMembers() : Promise.resolve({ members: [], leads: [] }), roles.trainer ? getOverview().catch(() => null) : Promise.resolve(null)])
      .then(([l, o]) => { setList(l); setOverview(o); listCache = { ...(listCache || {}), at: Date.now(), list: l, overview: o } })
      .catch(e => toast(trainerError(e)))
      .finally(() => setLoading(false))
  }
  useEffect(() => { if (!list) load() }, [])
  // The gyms this person leads come with the list; a lead without trainer role gets them from config.
  const leads = list?.leads || []
  const [leadGyms, setLeadGyms] = useState([])
  useEffect(() => {
    if (roles.trainer || !roles.lead) return
    getMembers().then(l => setLeadGyms(l.leads || [])).catch(() => {})
  }, [roles.trainer, roles.lead])
  const gyms = leads.length ? leads : leadGyms
  const activeGymId = gymParam || gyms[0]?.id || null
  const loadGym = () => {
    if (!activeGymId) return
    getGym(activeGymId).then(g => { setGym(g); listCache = { ...(listCache || {}), at: Date.now(), gym: g } }).catch(e => toast(trainerError(e)))
  }
  useEffect(() => { loadGym() }, [activeGymId])
  const back = () => nav(gymParam ? `/trainer?gym=${gymParam}` : '/trainer')
  const open = m => nav(`/trainer/m/${encodeURIComponent(m.member.id)}${gymParam ? `?gym=${gymParam}` : ''}`)
  const switcher = gyms.length > 1 && <Segmented className="tr-switch" value={activeGymId || ''} onChange={v => nav(`/trainer?gym=${v}`, { replace: true })}
    options={gyms.map(g => ({ value: g.id, label: g.name }))} />
  const left = <MemberList list={list} overview={overview} gym={gym} reload={load} reloadGym={loadGym} selected={selected} setSelected={setSelected} openMember={open} currentId={id} loading={loading} />
  if (id && !wide) return <div className="tr-dash"><Detail id={id} onBack={back} reloadList={load} /></div>
  return <div className={'tr-dash' + (wide ? ' wide' : '')}>
    <div className="tr-col-l">{switcher}{left}</div>
    {wide && <div className="tr-col-r">
      {id ? <Detail id={id} reloadList={load} /> : <div className="tr-placeholder"><Icon name="personCircle" /><p>{t('Pick someone on the left. You see what they chose to share, and nothing else.')}</p></div>}
    </div>}
  </div>
}
