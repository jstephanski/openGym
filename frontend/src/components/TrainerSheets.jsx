// The trainer dashboard's sheets: inviting a member (code + QR), assigning a routine to one or many,
// a comment on a workout, a weigh-in, a check-in, a workout logged or corrected. Each one says
// before sending what will happen per member.
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, exerciseNameFor, exerciseNameClass } from '../lib/i18n.js'
import { fmtDate, todayISO, weekOrder, weekStartOf, uid, exerciseNameText } from '../lib/format.ts'
import { renderQrToCanvas } from '../lib/qr.js'
import { MOBILE } from '../lib/mobile.js'
import { copyText as writeClipboard } from '../lib/clipboard.js'
import { assignRoutine, assignOutcome, assignResult, commentOn, makeCode, makeGymCode, sendOps, trainerError, weekdayName, exName } from '../lib/trainer-api.js'
import { MEASUREMENT_FIELDS } from '../lib/measurements.js'
import { CATALOGUE, searchExercises, exOr } from '../lib/exercises.ts'
import { supersetUnits, moveRoutineEntry, cleanupSg, pickedExerciseConfig } from '../lib/history.ts'
import { circuitOf, setCircuit, roundsPerStation, defaultCircuit, rememberRegular, restoreRegular } from '../lib/circuit.js'
import { supersetMeta, setSupersetMeta } from '../lib/superset-meta.js'
import { circuitLine, modeName, MODE_HINT } from '../lib/circuit-copy.js'
import { ROUTINE_POLICIES, POLICY_NAME, POLICY_DESC, profileRule } from '../lib/progression.ts'
import { ROUTINE_NOTE_MAX, routineNoteOf, setRoutineNote } from '../lib/routine-note.ts'
import { cleanFolder, foldersOf, FOLDER_MAX } from '../lib/routine-folders.js'
import { useListReorder, moved } from '../lib/use-list-reorder.js'
import { Section, Row, SelectRow, Switch, Button, TextArea, TextField, NumberField, SearchField, Check } from './ui.jsx'
import DateField from './DateField.jsx'
import Icon from './Icon.jsx'
import { Thumb } from './Media.jsx'
import { ExercisePicker, supersetSheet } from '../sheets.jsx'

const isShareDismissed = e => e?.name === 'AbortError' || /cancel/i.test(String(e?.message || e?.errorMessage || ''))

async function copyWithToast(s, toast, label = t('Copied')) {
  toast(await writeClipboard(s) ? label : s)
}

function ShareLinkSheet({ title, text, link, close }) {
  const toast = useUI(s => s.toast)
  const body = `${text} ${link}`.trim()
  const openUri = uri => {
    const a = document.createElement('a')
    a.href = uri
    a.click()
    close()
  }
  const openExternal = url => {
    window.open(url, '_blank', 'noopener,noreferrer')
    close()
  }
  const copy = async () => {
    await copyWithToast(link, toast, t('Link copied to clipboard'))
    close()
  }
  return <>
    <h3>{t('Share link')}</h3>
    <p className="intg-lead" style={{ wordBreak: 'break-all' }}>{link}</p>
    <Section>
      <Row icon="chat" iconTint="var(--green)" title={t('Messages')} subtitle={t('Send via SMS or iMessage')} accessory="chevron"
        onClick={() => openUri(`sms:?&body=${encodeURIComponent(body)}`)} />
      <Row icon="chat" iconTint="#25D366" title={t('WhatsApp')} subtitle={t('Send via WhatsApp')} accessory="chevron"
        onClick={() => openExternal(`https://wa.me/?text=${encodeURIComponent(body)}`)} />
      <Row icon="globe" iconTint="var(--red)" title={t('Gmail')} subtitle={t('Compose in Gmail')} accessory="chevron"
        onClick={() => openExternal(`https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`)} />
      <Row icon="share" iconTint="var(--blue)" title={t('Mail')} subtitle={t('Open default mail app')} accessory="chevron"
        onClick={() => openUri(`mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`)} />
      <Row icon="copy" iconTint="var(--indigo)" title={t('Copy link')} subtitle={t('Copy invite link to clipboard')} accessory="chevron"
        onClick={copy} />
    </Section>
    <Button onClick={close}>{t('Cancel')}</Button>
  </>
}

/** A code, shown once, big and as a QR, with copy and share. */
export function CodeCard({ code, link, expires, uses, shareTitle, shareText }) {
  const toast = useUI(s => s.toast)
  const openSheet = useUI(s => s.openSheet)
  const ref = useRef(null)
  useEffect(() => { renderQrToCanvas(ref.current, link).catch(() => {}) }, [link])
  const share = async () => {
    const title = shareTitle || t('Join openGym')
    const text = shareText || t('Use this link to join me on openGym:')
    if (MOBILE) {
      try {
        const { Share } = await import('@capacitor/share')
        await Share.share({ title, text, url: link, dialogTitle: title })
        return
      } catch (e) { if (isShareDismissed(e)) return }
    } else if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text, url: link })
        return
      } catch (e) { if (isShareDismissed(e)) return }
    }
    openSheet(close => <ShareLinkSheet title={title} text={text} link={link} close={close} />)
  }
  return <div className="tr-code">
    <canvas ref={ref} className="qr-canvas tr-qr" aria-label={t('QR code for {0}', code)} role="img" />
    <div className="tr-code-v" aria-live="polite">{code}</div>
    <div className="tr-tile-s">{t('Valid until {0}', fmtDate(new Date(expires).toISOString().slice(0, 10)))}{uses ? ' · ' + t('{0} uses', uses) : ''}</div>
    <div className="tr-code-a">
      <Button size="sm" variant="tinted" icon="copy" onClick={() => copyWithToast(code, toast, t('Code copied'))}>{t('Copy code')}</Button>
      <Button size="sm" variant="tinted" icon="share" onClick={share}>{t('Share link')}</Button>
    </div>
  </div>
}

/** "Connect a member": private or for one of the trainer's gyms, one person or a whole class. */
export function InviteSheet({ overview, close }) {
  const toast = useUI(s => s.toast)
  const gyms = overview?.gyms || []
  const where = [...gyms.filter(g => !g.disabled).map(g => ({ value: g.id, label: g.name })), ...(overview?.canInviteFree ? [{ value: '', label: t('Private client') }] : [])]
  const [gym, setGym] = useState(where[0]?.value ?? '')
  const [uses, setUses] = useState(1)
  const [made, setMade] = useState(null)
  const [busy, setBusy] = useState(false)
  const go = () => {
    setBusy(true)
    makeCode({ gymId: gym || null, maxUses: uses, days: 7 }).then(setMade).catch(e => toast(trainerError(e))).finally(() => setBusy(false))
  }
  if (!where.length) return <><h3>{t('Connect a member')}</h3><p className="intg-lead">{t('You are not a trainer anywhere yet. An admin or gym lead can change that.')}</p><Button onClick={close}>{t('Close')}</Button></>
  return <>
    <h3>{t('Connect a member')}</h3>
    {!made ? <>
      <p className="intg-lead">{t('They scan it or type it in Trainer & gym, pick what to share, and you confirm. Nothing moves before that.')}</p>
      <Section>
        {where.length > 1 && <SelectRow icon="mapPin" iconTint="var(--green)" title={t('For')} value={gym} options={where} onChange={setGym} />}
        <Row icon="person" iconTint="var(--blue)" title={t('How many people')}>
          <NumberField className="tr-num" value={uses} decimal={false} onChange={v => setUses(Math.max(1, Math.min(200, Math.round(+v || 1))))} aria-label={t('How many people')} />
        </Row>
      </Section>
      <p className="sect-f" style={{ marginTop: -6 }}>{t('One code for a whole class works too. It runs out after 7 days.')}</p>
      <Button variant="primary" icon="qr" disabled={busy} onClick={go}>{t('Make a code')}</Button>
    </> : <>
      <CodeCard code={made.code} link={made.link} expires={made.expires} uses={made.maxUses > 1 ? made.maxUses : 0} />
      <p className="intg-lead">{t('This is the only time the code is shown. Make a new one any time.')}</p>
      <Button onClick={close}>{t('Done')}</Button>
    </>}
  </>
}

/** The gym's join code (gym leads): members join the gym and connect directly with this trainer. */
export function GymCodeSheet({ gym, close }) {
  const toast = useUI(s => s.toast)
  const [made, setMade] = useState(null)
  useEffect(() => { makeGymCode(gym.id).then(setMade).catch(e => { toast(trainerError(e)); close() }) }, [])
  return <>
    <h3>{t('Join {0}', gym.name)}</h3>
    <p className="intg-lead">{t('Share this QR code or link with your athletes. Whoever scans it joins {0} and connects with you as their trainer.', gym.name)}</p>
    {made ? <CodeCard code={made.code} link={made.link} expires={made.expires} uses={made.maxUses}
      shareTitle={t('Join {0}', gym.name)}
      shareText={t('Join {0} on openGym and connect with your trainer:', gym.name)} /> : <p className="muted small">{t('Loading…')}</p>}
    <Button onClick={close}>{t('Done')}</Button>
  </>
}

/** Assign one of my routines to `members` ({ member, levels }[]), optionally onto a weekday. */
export function AssignSheet({ members, close, done, initialDate, onNewForDate }) {
  const toast = useUI(s => s.toast)
  const S = useStore(s => s.S)
  const routines = (S.routines || []).filter(r => r && r.ex?.length)
  const [rid, setRid] = useState(routines[0]?.id ?? null)
  const [date, setDate] = useState(() => initialDate || todayISO())
  const [repeat, setRepeat] = useState(false)
  const [until, setUntil] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const pickedDay = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(date + 'T12:00:00').getDay() : null
  const plan = members.map(m => ({ ...m, outcome: assignOutcome(m.levels) }))
  const n = plan.filter(p => p.outcome !== 'skipped').length
  const go = () => {
    setBusy(true)
    assignRoutine({
      memberIds: members.map(m => m.member.id),
      routineId: rid,
      day: pickedDay,
      date: date || undefined,
      repeat,
      until: repeat && until ? until : undefined,
      message: msg.trim() || undefined,
    })
      .then(r => { toast(assignResult(r)); close(); done?.(r) })
      .catch(e => { setBusy(false); toast(trainerError(e)) })
  }
  if (!routines.length) return <><h3>{t('Assign a routine')}</h3>
    <p className="intg-lead">{t('Build the routine in your own Plan tab first. It goes out as a copy, yours stays yours.')}</p>
    {onNewForDate && <><Button variant="primary" icon="plus" onClick={() => { close(); onNewForDate(date) }}>{t('Create new workout for {0}', date || todayISO())}</Button><div style={{ height: 8 }} /></>}
    <Button onClick={close}>{t('Close')}</Button></>
  return <>
    <h3>{t('Assign a routine')}</h3>
    {onNewForDate && <div style={{ marginBottom: 12 }}>
      <Button variant="tinted" icon="plus" onClick={() => { close(); onNewForDate(date) }}>{t('Create new blank workout for {0}', date || todayISO())}</Button>
    </div>}
    <Section>
      <SelectRow icon="dumbbell" iconTint="var(--acc)" title={t('Routine')} value={rid} options={routines.map(r => ({ value: r.id, label: r.name }))} onChange={setRid} />
      <Row icon="calendar" iconTint="var(--orange)" title={<label htmlFor="tr-date">{t('Date')}</label>} subtitle={pickedDay != null ? weekdayName(pickedDay) : t('Not on a day')}>
        <input id="tr-date" type="date" className="tr-date-in" value={date} onChange={e => setDate(e.target.value)} />
        {date && <Button size="xs" variant="plain" onClick={() => setDate('')}>{t('Clear')}</Button>}
      </Row>
    </Section>
    <div className="intg-field" style={{ margin: '0 0 14px' }}>
      <label className="intg-label" htmlFor="tr-msg">{t('A word with it (optional)')}</label>
      <TextArea id="tr-msg" rows={2} maxLength={300} value={msg} onChange={e => setMsg(e.target.value)} placeholder={t('Focus on form, the weight can wait.')} />
    </div>
    <Section title={t('Who gets it')} footer={t('They decide how far you may go. Suggestions wait for their yes.')}>
      {plan.map(p => <Row key={p.member.id} title={p.member.name}
        value={{ applied: t('Added directly'), suggested: t('As a suggestion'), skipped: t('Skipped, plans not shared') }[p.outcome]}
        icon={p.outcome === 'applied' ? 'checkCircle' : p.outcome === 'suggested' ? 'lightbulb' : 'xmark'}
        iconTint={p.outcome === 'applied' ? 'var(--green)' : p.outcome === 'suggested' ? 'var(--orange)' : 'var(--grey)'} />)}
    </Section>
    <Section title={t('Repeat')} footer={!date ? t('Not scheduled on a specific day') : repeat ? (until ? t('Repeats every {0} until {1}', weekdayName(pickedDay), until) : t('Repeats every {0}', weekdayName(pickedDay))) : t('One-time workout on {0}', date)}>
      <Row title={t('Repeat weekly')}>
        <Check checked={repeat} onChange={v => setRepeat(typeof v === 'boolean' ? v : !repeat)} label={t('Repeat weekly')} />
      </Row>
      {repeat && <Row title={<label htmlFor="tr-until">{t('Stop repeating after (optional)')}</label>}>
        <input id="tr-until" type="date" className="tr-date-in" value={until} min={date || undefined} onChange={e => setUntil(e.target.value)} />
        {until && <Button size="xs" variant="plain" onClick={() => setUntil('')}>{t('Clear')}</Button>}
      </Row>}
    </Section>
    <Button variant="primary" disabled={busy || !n || rid == null} onClick={go}>{n ? t('Send to {0}', n) : t('Nobody can take it')}</Button>
    <div style={{ height: 8 }} />
    <Button onClick={close}>{t('Cancel')}</Button>
  </>
}

/** A comment on one workout. It goes to their inbox, never into their data. */
export function CommentSheet({ member, workout, close, done }) {
  const toast = useUI(s => s.toast)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const go = () => {
    setBusy(true)
    commentOn(member.id, workout.id, text.trim()).then(() => { toast(t('Sent to {0}', member.name)); close(); done?.() })
      .catch(e => { setBusy(false); toast(trainerError(e)) })
  }
  return <>
    <h3>{t('Comment on {0}', workout.name || t('Workout'))}</h3>
    <p className="intg-lead">{fmtDate(workout.d)}. {t('{0} reads it in their inbox.', member.name)}</p>
    <TextArea rows={4} maxLength={1000} value={text} onChange={e => setText(e.target.value)} placeholder={t('Clean reps! Add 2.5 next time.')} aria-label={t('Comment')} autoFocus />
    <div style={{ height: 12 }} />
    <Button variant="primary" disabled={busy || !text.trim()} onClick={go}>{t('Send')}</Button>
  </>
}

/** A weigh-in on the studio scale: written directly, or sent as a suggestion. */
export function WeighSheet({ member, unit, level, close, done }) {
  const toast = useUI(s => s.toast)
  const [w, setW] = useState('')
  const [busy, setBusy] = useState(false)
  const go = () => {
    setBusy(true)
    sendOps(member.id, [{ op: 'bodyweight.put', d: todayISO(), w: +w }])
      .then(r => { toast(r.applied ? t('Saved to {0}’s log', member.name) : t('Sent. {0} decides.', member.name)); close(); done?.() })
      .catch(e => { setBusy(false); toast(trainerError(e)) })
  }
  return <>
    <h3>{level === 'apply' ? t('Log a weigh-in') : t('Suggest a weigh-in')}</h3>
    <p className="intg-lead">{t('Today, in {0}.', unit)} {level === 'apply' ? t('It lands in their log with your name on it, and they can undo it.') : t('It waits for their yes.')}</p>
    <div className="tr-weigh"><NumberField value={w} onChange={setW} nullable aria-label={t('Weight')} autoFocus /><span>{unit}</span></div>
    <Button variant="primary" icon="scale" disabled={busy || !(+w > 0)} onClick={go}>{t('Save')}</Button>
  </>
}

// What a change does once sent, the same words on every sheet below.
const sentToast = (r, member) => (r.applied ? t('Saved to {0}’s log', member.name) : t('Sent. {0} decides.', member.name))
const landsLine = level => (level === 'apply' ? t('It lands in their log with your name on it, and they can undo it.') : t('It waits for their yes.'))
const isWarm = s => s?.phase === 'warmup' || (s?.phase == null && s?.warmup === true)

/** A typo fixed in a logged workout: the name, and the weight or reps of the sets it has. */
export function WorkoutEditSheet({ member, workout, customEx, unit, level, close, done }) {
  const toast = useUI(s => s.toast)
  const [name, setName] = useState(workout.name || '')
  const [vals, setVals] = useState({})
  const [busy, setBusy] = useState(false)
  const key = (e, s, side) => `${e}.${s}.${side || ''}`
  const val = (k, f, was) => (vals[k]?.[f] !== undefined ? vals[k][f] : was)
  const put = (k, f, v) => setVals(x => ({ ...x, [k]: { ...x[k], [f]: v } }))
  const changes = []
  workout.entries.forEach((e, ei) => e.sets.forEach((st, si) => {
    for (const side of st.sides ? ['L', 'R'] : [null]) {
      const was = side ? st.sides[side] || {} : st, k = key(ei, si, side), c = {}
      for (const f of ['w', 'r']) { const v = vals[k]?.[f]; if (v !== undefined && v !== null && v !== '' && +v !== +(was[f] ?? 0)) c[f] = +v }
      if (Object.keys(c).length) changes.push({ e: ei, s: si, ex: e.id, ...(side ? { side } : {}), ...c })
    }
  }))
  const renamed = name.trim() && name.trim() !== (workout.name || '') ? name.trim() : null
  const go = () => {
    setBusy(true)
    sendOps(member.id, [{ op: 'workout.edit', id: workout.id, ...(renamed ? { name: renamed } : {}), sets: changes }])
      .then(r => { toast(sentToast(r, member)); close(); done?.() })
      .catch(e => { setBusy(false); toast(trainerError(e)) })
  }
  const row = (k, was, label) => <div key={k} className="tr-set">
    <span className="tr-set-l">{label}</span>
    <NumberField value={val(k, 'w', was.w ?? 0)} onChange={v => put(k, 'w', v)} nullable className="tr-num" aria-label={t('{0}: weight', label)} />
    <span className="muted">{unit} ×</span>
    <NumberField value={val(k, 'r', was.r ?? 0)} onChange={v => put(k, 'r', v)} decimal={false} nullable className="tr-num" aria-label={t('{0}: reps', label)} />
  </div>
  return <>
    <h3>{level === 'apply' ? t('Correct this workout') : t('Suggest a correction')}</h3>
    <p className="intg-lead">{fmtDate(workout.d)}. {t('Fix a typo in what they logged. Nothing gets added or removed.')} {landsLine(level)}</p>
    <TextField value={name} onChange={e => setName(e.target.value)} maxLength={80} aria-label={t('Name')} />
    {workout.entries.map((e, ei) => <div key={ei} className="tr-card tr-edit-ex">
      <div className="tr-card-t">{exName(e.id, customEx)}</div>
      {e.sets.map((st, si) => {
        const n = isWarm(st) ? t('Warm-up') : t('Set {0}', si + 1)
        return st.sides ? ['L', 'R'].map(side => row(key(ei, si, side), st.sides[side] || {}, `${n} ${side === 'L' ? t('Left') : t('Right')}`)) : row(key(ei, si), st, n)
      })}
    </div>)}
    <div style={{ height: 12 }} />
    <Button variant="primary" icon="pencil" disabled={busy || (!changes.length && !renamed)} onClick={go}>{level === 'apply' ? t('Save') : t('Send')}</Button>
  </>
}

/** A workout the member did with the trainer, logged for them: a date, a name, exercises and sets. */
export function WorkoutAddSheet({ member, recent = [], customEx, unit, level, close, done }) {
  const toast = useUI(s => s.toast)
  const [d, setD] = useState(todayISO())
  const [name, setName] = useState('')
  const [q, setQ] = useState('')
  const [list, setList] = useState([])
  const [busy, setBusy] = useState(false)
  const hits = q.trim() ? searchExercises(CATALOGUE, q).slice(0, 6) : []
  const add = id => { setList(l => [...l, { id, sets: [{ w: '', r: '' }, { w: '', r: '' }, { w: '', r: '' }] }]); setQ('') }
  const setOf = (i, j, f, v) => setList(l => l.map((x, k) => (k !== i ? x : { ...x, sets: x.sets.map((s, m) => (m === j ? { ...s, [f]: v } : s)) })))
  const entries = list.map(x => ({ id: x.id, sets: x.sets.filter(s => +s.r > 0).map(s => ({ w: +s.w || 0, r: +s.r })) })).filter(x => x.sets.length)
  const go = () => {
    setBusy(true)
    sendOps(member.id, [{ op: 'workout.add', workout: { d, name: name.trim() || t('Workout'), entries } }])
      .then(r => { toast(sentToast(r, member)); close(); done?.() })
      .catch(e => { setBusy(false); toast(trainerError(e)) })
  }
  const quick = recent.filter(id => !list.some(x => x.id === id)).slice(0, 8)
  return <>
    <h3>{level === 'apply' ? t('Log a workout') : t('Suggest a workout')}</h3>
    <p className="intg-lead">{t('For a session you ran together.')} {landsLine(level)}</p>
    <DateField value={d} max={todayISO()} onChange={setD} label={t('Date')} />
    <div style={{ height: 8 }} />
    <TextField value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder={t('Workout')} aria-label={t('Name')} />
    {list.map((x, i) => <div key={i} className="tr-card tr-edit-ex">
      <div className="tr-card-t tr-edit-h"><span>{exName(x.id, customEx)}</span>
        <button className="tr-x" onClick={() => setList(l => l.filter((_, k) => k !== i))} aria-label={t('Remove {0}', exName(x.id, customEx))}><Icon name="xmark" /></button></div>
      {x.sets.map((s, j) => <div key={j} className="tr-set">
        <span className="tr-set-l">{t('Set {0}', j + 1)}</span>
        <NumberField value={s.w} onChange={v => setOf(i, j, 'w', v)} nullable className="tr-num" aria-label={t('{0}: weight', t('Set {0}', j + 1))} />
        <span className="muted">{unit} ×</span>
        <NumberField value={s.r} onChange={v => setOf(i, j, 'r', v)} decimal={false} nullable className="tr-num" aria-label={t('{0}: reps', t('Set {0}', j + 1))} />
      </div>)}
      {x.sets.length < 30 && <Button size="xs" variant="plain" icon="plus" onClick={() => setList(l => l.map((y, k) => (k === i ? { ...y, sets: [...y.sets, { ...y.sets[y.sets.length - 1] }] } : y)))}>{t('Add set')}</Button>}
    </div>)}
    {list.length < 40 && <>
      <div style={{ height: 10 }} />
      <SearchField value={q} onChange={e => setQ(e.target.value)} onClear={() => setQ('')} placeholder={t('Add an exercise')} aria-label={t('Add an exercise')} />
      {(hits.length ? hits.map(e => e.id) : quick).length > 0 && <div className="tr-pick">
        {(hits.length ? hits.map(e => e.id) : quick).map(id => <button key={id} className="tr-pick-i" onClick={() => add(id)}><Icon name="plus" />{exName(id, customEx)}</button>)}
      </div>}
    </>}
    <div style={{ height: 12 }} />
    <Button variant="primary" icon="check" disabled={busy || !entries.length} onClick={go}>{level === 'apply' ? t('Save') : t('Send')}</Button>
  </>
}

/** A body check-in with the tape measure, in cm (body fat in %). */
export function MeasureSheet({ member, level, close, done }) {
  const toast = useUI(s => s.toast)
  const [d, setD] = useState(todayISO())
  const [vals, setVals] = useState({})
  const [busy, setBusy] = useState(false)
  const [all, setAll] = useState(false)
  const values = Object.fromEntries(Object.entries(vals).filter(([, v]) => v !== '' && v != null && +v > 0).map(([k, v]) => [k, +v]))
  const go = () => {
    setBusy(true)
    sendOps(member.id, [{ op: 'measurement.put', d, values }])
      .then(r => { toast(sentToast(r, member)); close(); done?.() })
      .catch(e => { setBusy(false); toast(trainerError(e)) })
  }
  // Blood pressure stays the member's own: a trainer check-in is the tape and the body fat (api/trainers/ops.js).
  const fields = MEASUREMENT_FIELDS.filter(f => !f.pair && (all || !f.optional))
  return <>
    <h3>{level === 'apply' ? t('Log a check-in') : t('Suggest a check-in')}</h3>
    <p className="intg-lead">{t('Fill in what you measured, leave the rest.')} {landsLine(level)}</p>
    <DateField value={d} max={todayISO()} onChange={setD} label={t('Date')} />
    <div className="tr-card tr-edit-ex">
      {fields.map(f => <div key={f.key} className="tr-set">
        <span className="tr-set-l">{t(f.label)}</span>
        <NumberField value={vals[f.key] ?? ''} onChange={v => setVals(x => ({ ...x, [f.key]: v }))} nullable className="tr-num" aria-label={t(f.label)} />
        <span className="muted">{f.kind === 'percent' ? '%' : 'cm'}</span>
      </div>)}
      {!all && <Button size="xs" variant="plain" onClick={() => setAll(true)}>{t('More measurements')}</Button>}
    </div>
    <div style={{ height: 12 }} />
    <Button variant="primary" icon="check" disabled={busy || !Object.keys(values).length} onClick={go}>{level === 'apply' ? t('Save') : t('Send')}</Button>
  </>
}

export function DayWorkoutSheet({ member, routine, date, customEx = [], allRoutines = [], close, done }) {
  const toast = useUI(s => s.toast)
  const S = useStore(s => s.S)
  const ownCustomEx = useStore(s => s.S?.customEx) || []
  const [targetDate, setTargetDate] = useState(() => date || todayISO())
  const [name, setName] = useState(() => routine?.name || t('New Workout'))
  const [note, setNote] = useState(() => (routine ? routineNoteOf(routine) : ''))
  const [prog, setProg] = useState(() => routine?.prog || profileRule(S))
  const [folder, setFolder] = useState(() => routine?.folder || '')
  const [deload, setDeload] = useState(() => routine?.excludeFromProgression === true)
  const keySeq = useRef(0)
  const stampKey = item => ({ ...item, _k: item._k || 'k' + (++keySeq.current) })
  const [ex, setEx] = useState(() => (routine?.ex || []).map(stampKey))
  const [picking, setPicking] = useState(false)
  const [folderOpen, setFolderOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const reorder = useListReorder(ex.length, (from, to) => {
    setEx(prev => {
      const next = moved(prev.map(x => ({ ...x })), from, to)
      cleanupSg(next)
      return next
    })
  })

  const resolveEx = e => {
    const own = ownCustomEx.find(c => String(c.id) === String(e.id))
    if (own) return { ...own, custom: true }
    const fromMember = customEx.find(c => String(c.id) === String(e.id))
    if (fromMember) {
      const wantName = String(fromMember.name || fromMember.n || '').trim().toLowerCase()
      const byName = wantName && ownCustomEx.find(c => String(c.name || c.n || '').trim().toLowerCase() === wantName)
      if (byName) return { ...byName, id: fromMember.id, custom: true }
      return fromMember
    }
    return exOr(e.id)
  }
  const exLabel = e => {
    const resolved = resolveEx(e)
    return (!resolved?.missing && (resolved.name || resolved.n)) || e.name || exName(e.id, customEx) || exName(e.id, ownCustomEx) || String(e.id)
  }
  const updateEx = (i, patch) => setEx(xs => xs.map((x, idx) => (idx === i ? { ...x, ...patch } : x)))
  const removeEx = i => setEx(xs => {
    const next = xs.filter((_, idx) => idx !== i).map(x => ({ ...x }))
    cleanupSg(next)
    return next
  })

  const units = supersetUnits(ex)
  const grouped = u => u.length > 1 || !!circuitOf(ex, u)
  const unitFirst = new Set(units.filter(grouped).map(u => u[0]))
  const ssPos = new Map()
  units.filter(grouped).forEach((u, k) => u.forEach((idx, n) => ssPos.set(idx, String.fromCharCode(65 + (k % 26)) + (n + 1))))
  const unitOf = new Map(units.flatMap(u => u.map(idx => [idx, u])))
  const inSS = new Set(units.filter(grouped).flat())

  const toggleLink = i => setEx(prev => {
    if (i < 1) return prev
    const next = prev.map(x => ({ ...x }))
    const cur = next[i], above = next[i - 1]
    if (cur.sg && above.sg && cur.sg === above.sg) delete cur.sg
    else { const gid = above.sg || ('sg' + uid()); above.sg = gid; cur.sg = gid }
    cleanupSg(next)
    return next
  })

  const move = (i, dir) => setEx(prev => {
    const reordered = moveRoutineEntry(prev.map(x => ({ ...x })), i, dir)
    if (!reordered) return prev
    cleanupSg(reordered)
    return reordered
  })

  const saveGroup = (sg, meta) => setEx(prev => {
    const next = prev.map(x => ({ ...x }))
    setSupersetMeta(next, sg, meta.circuit ? { ...meta, gap: 0 } : meta)
    setCircuit(next, sg, meta.circuit)
    if (meta.circuit) {
      const members = next.filter(e => e.sg === sg)
      const n = roundsPerStation(meta.circuit, members.length)
      for (const e of members) e.sets = n
    }
    cleanupSg(next)
    return next
  })

  const editSuperset = i => {
    const sg = ex[i]?.sg
    if (!sg) return
    const u = unitOf.get(i)
    supersetSheet({ ...supersetMeta(ex, u), circuit: circuitOf(ex, u) }, meta => saveGroup(sg, meta), { single: u.length < 2 })
  }

  const allCircuit = ex.length > 0 && units.length === 1 ? circuitOf(ex, units[0]) : null
  const routineType = allCircuit ? (allCircuit.program === 'runwalk' ? 'runwalk' : allCircuit.mode) : 'regular'
  const pickRoutineType = v => {
    if (v === routineType) return
    if (v === 'regular') {
      setEx(prev => {
        const next = prev.map(x => ({ ...x }))
        restoreRegular(next)
        cleanupSg(next)
        return next
      })
      return
    }
    const base = ex.map(x => ({ ...x }))
    if (!base.length && v === 'runwalk') base.push({ id: '0685', ...pickedExerciseConfig('0685', undefined, S) })
    else if (!base.length) { toast(t('Add an exercise first, then pick how it runs.')); return }
    const sg = base.find(e => e.sg)?.sg || ('sg' + uid())
    const cfg = defaultCircuit(v)
    if (routineType === 'regular') rememberRegular(base)
    for (const e of base) e.sg = sg
    setSupersetMeta(base, sg, { ...supersetMeta(base, units[0] || [0]), circuit: cfg, gap: 0 })
    setCircuit(base, sg, cfg)
    const members = base.filter(e => e.sg === sg)
    const n = roundsPerStation(cfg, members.length)
    for (const e of members) e.sets = n
    cleanupSg(base)
    setEx(base)
    supersetSheet({ ...supersetMeta(base, base.map((_, k) => k)), circuit: circuitOf(base, base.map((_, k) => k)) }, meta => saveGroup(sg, meta), { single: base.length < 2 })
  }
  const typeName = v => (v === 'regular' ? t('Regular') : modeName(v === 'runwalk' ? { program: 'runwalk' } : { mode: v }))

  const buildPayload = (overrideName) => {
    const cleanEx = ex.map(e => {
      const copy = { ...e }
      delete copy._isNewCustom
      delete copy._k
      return copy
    })
    const isSameDayEntity = routine && routine.schedule?.date === targetDate && routine.schedule?.repeat === false
    const payload = {
      ...(routine || {}),
      name: (overrideName ?? name).trim() || routine?.name || t('New Workout'),
      ex: cleanEx,
      prog,
      schedule: {
        date: targetDate,
        repeat: false,
        until: targetDate,
        forRoutineId: isSameDayEntity ? (routine.schedule?.forRoutineId || null) : (routine && targetDate === date ? (routine.id || null) : null),
      },
    }
    setRoutineNote(payload, note)
    const cleanF = cleanFolder(folder)
    if (cleanF) payload.folder = cleanF; else delete payload.folder
    if (deload) payload.excludeFromProgression = true; else delete payload.excludeFromProgression
    delete payload.id
    delete payload._by
    delete payload.origin
    delete payload._ts
    delete payload._f
    delete payload._u
    return payload
  }

  const save = () => {
    if (!ex.length) return
    setBusy(true)
    const payload = buildPayload()
    const isSameDayEntity = routine && routine.schedule?.date === targetDate && routine.schedule?.repeat === false
    const putOp = isSameDayEntity
      ? { op: 'routine.put', id: routine.id, routine: payload }
      : { op: 'routine.put', routine: payload, origin: { kind: 'trainer', id: 'self' } }
    sendOps(member.id, [putOp])
      .then(() => { toast(t('Saved for {0}', targetDate)); close(); done?.() })
      .catch(e => { setBusy(false); toast(trainerError(e)) })
  }

  const copyWorkout = () => {
    if (!ex.length) return
    setBusy(true)
    const copyName = (name.trim() || routine?.name || t('New Workout')) + ' (' + t('Copy') + ')'
    const copyPayload = buildPayload(copyName)
    copyPayload.schedule = { date: targetDate, repeat: false, until: targetDate, forRoutineId: null }
    sendOps(member.id, [{ op: 'routine.put', routine: copyPayload, origin: { kind: 'trainer', id: 'self' } }])
      .then(() => { toast(t('Workout copied')); setBusy(false); done?.() })
      .catch(e => { setBusy(false); toast(trainerError(e)) })
  }

  if (picking) {
    return <ExercisePicker
      title={t('Add exercise')}
      onPick={picked => {
        setEx(list => [...list, stampKey({ id: picked.id, name: picked.name || picked.n || String(picked.id), ...pickedExerciseConfig(picked.id, undefined, S) })])
        setPicking(false)
      }}
      close={() => setPicking(false)}
    />
  }

  const usedFolders = foldersOf(allRoutines)

  return <>
    <h3>{routine ? t('Edit workout · {0}', targetDate) : t('New Workout · {0}', targetDate)}</h3>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
      <label htmlFor="dw-date" className="muted small">{t('Date')}</label>
      <input id="dw-date" type="date" className="tr-date-in" value={targetDate} onChange={ev => { if (ev.target.value) setTargetDate(ev.target.value) }} />
    </div>
    <label style={{ display: 'block', marginBottom: 4 }} className="muted small">{t('Workout name')}</label>
    <input className="input" aria-label={t('Workout name')} value={name} onChange={e => setName(e.target.value)}
      style={{ fontWeight: 600, fontSize: 'var(--fs-title3)', letterSpacing: '-.021em', marginBottom: 10 }} />

    <textarea className="input routine-note" rows={2} maxLength={ROUTINE_NOTE_MAX} aria-label={t('Workout note')}
      placeholder={t('How to run this workout. Shown at the top of the workout.')} value={note}
      onChange={e => setNote(e.target.value)} style={{ marginBottom: 12 }} />

    <div className="sect-b" style={{ marginBottom: 12 }}>
      <SelectRow icon="chartLine" title={t('Progression')} sheetTitle={t('Progression')}
        value={prog} onChange={setProg}
        options={ROUTINE_POLICIES.map(p => ({ value: p, label: t(POLICY_NAME[p]), subtitle: t(POLICY_DESC[p]) }))} />
      <Row icon="folder" iconTint="var(--blue)" title={t('Folder')} accessory="chevron" value={cleanFolder(folder) || t('None')}
        onClick={() => setFolderOpen(v => !v)} />
      {folderOpen && <div style={{ padding: '10px 12px', borderTop: '1px solid var(--sep)' }}>
        <input className="input" type="text" maxLength={FOLDER_MAX} value={folder} placeholder={t('Folder name')}
          aria-label={t('Folder name')} onChange={e => setFolder(e.target.value)} style={{ marginBottom: 8 }} />
        <div className="folder-chips" style={{ marginBottom: 8 }}>
          {[...new Set([...usedFolders, t('Archive')])].map(f => (
            <button key={f} type="button" className={'chip' + (cleanFolder(folder).toLowerCase() === f.toLowerCase() ? ' on' : '')}
              onClick={() => { setFolder(f); setFolderOpen(false) }}>{f}</button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button size="xs" variant="tinted" onClick={() => setFolderOpen(false)}>{t('Done')}</Button>
          {cleanFolder(folder) && <Button size="xs" variant="plain" onClick={() => { setFolder(''); setFolderOpen(false) }}>{t('No folder')}</Button>}
        </div>
      </div>}
      <SelectRow icon="stopwatch" title={t('Workout type')} sheetTitle={t('Workout type')} value={routineType} onChange={pickRoutineType}
        options={['regular', 'circuit', 'amrap', 'emom', 'intervals', 'runwalk'].map(v => ({ value: v, label: typeName(v), subtitle: t(v === 'regular' ? 'Set by set, at your own pace. Supersets welcome.' : MODE_HINT[v]) }))} />
      <Row icon="chartLineSlash" iconTint="var(--orange)" title={t('Deload workout')}
        subtitle={t('Its workouts do not count toward progression. They still show in history and statistics.')}>
        <Switch checked={deload} onChange={v => setDeload(typeof v === 'boolean' ? v : !deload)} />
      </Row>
    </div>

    <div className="row between plan-sec-h routine-ex-h">
      <h4 className="sec">{t('Exercises')}</h4>
      <Button size="sm" variant="tinted" icon="plus" onClick={() => setPicking(true)}>{t('Add exercise')}</Button>
    </div>
    {ex.length > 1 && <div className="small dim" style={{ margin: '-4px 2px 8px' }}>{t('Drag the handle to reorder exercises.')}</div>}

    {ex.length ? <div className="list routine-list" ref={reorder.listRef}>
      {ex.map((e, i) => {
        const resolved = resolveEx(e)
        const linkedPrev = i > 0 && e.sg && ex[i - 1].sg === e.sg
        const rowKey = e._k || (e.id + '_' + i)
        return <div key={rowKey} className="routine-drag-row" data-reorder-row data-reorder-key={rowKey} style={reorder.rowStyle(i)} {...reorder.press(i)}>
          {unitFirst.has(i) && (() => {
            const meta = supersetMeta(ex, unitOf.get(i))
            return <button type="button" className="ss-label ss-label-btn" onClick={() => editSuperset(i)} title={t('Name and rest of this superset')}>
              {(() => {
                const circ = circuitOf(ex, unitOf.get(i))
                return circ ? <><Icon name="stopwatch" /><span className="ss-label-name">{meta.name ? `${meta.name} · ${circuitLine(circ)}` : circuitLine(circ)}</span></>
                  : <><Icon name="link" /><span className="ss-label-name">{meta.name || t('Superset')}</span></>
              })()}
              <Icon name="pencil" />
            </button>
          })()}
          <div className={'tr-card tr-edit-ex' + (inSS.has(i) ? ' in-ss' : '')} style={{ padding: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
              {ex.length > 1 && <button type="button" className="reorder-grip" style={{ display: 'grid', marginInlineStart: -4 }}
                aria-label={t('Move {0}', exLabel(e))} title={t('Drag to reorder')} {...reorder.handle(i)}><Icon name="grip" /></button>}
              {ssPos.has(i) && <span className="ss-pos" aria-label={t('Superset position {0}', ssPos.get(i))}>{ssPos.get(i)}</span>}
              <Thumb ex={resolved} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong className={exerciseNameClass(resolved)}>{exLabel(e)}</strong>
              </div>
              <div className="re-rail">
                {i > 0 ? <button type="button" className={'iconbtn re-link' + (linkedPrev ? ' on-ss' : '')} title={t('Superset with exercise above')}
                  aria-label={t('Superset with exercise above')} aria-pressed={!!linkedPrev} onClick={() => toggleLink(i)}><Icon name="link" /></button>
                  : <span className="re-link" aria-hidden="true" />}
                <button type="button" className="vh re-up" aria-label={t('Move up')} disabled={!moveRoutineEntry(ex, i, -1)} onClick={() => move(i, -1)}><Icon name="chevronUp" /></button>
                <button type="button" className="vh re-down" aria-label={t('Move down')} disabled={!moveRoutineEntry(ex, i, 1)} onClick={() => move(i, 1)}><Icon name="chevronDown" /></button>
                <Button size="xs" variant="plain" className="tr-danger" onClick={() => removeEx(i)} aria-label={t('Remove')}>×</Button>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, marginBottom: 6 }}>
              <div>
                <div className="muted small" style={{ marginBottom: 2 }}>{t('Sets')}</div>
                <TextField aria-label={t('Sets')} value={String(e.sets ?? '')} onChange={ev => updateEx(i, { sets: ev.target.value === '' ? '' : (isNaN(+ev.target.value) ? ev.target.value : +ev.target.value) })} />
              </div>
              <div>
                <div className="muted small" style={{ marginBottom: 2 }}>{t('Reps')}</div>
                <TextField aria-label={t('Reps')} value={String(e.reps ?? '')} onChange={ev => updateEx(i, { reps: ev.target.value === '' ? '' : (isNaN(+ev.target.value) ? ev.target.value : +ev.target.value) })} />
              </div>
              <div>
                <div className="muted small" style={{ marginBottom: 2 }}>{t('Load')}</div>
                <TextField aria-label={t('Load')} value={String(e.load ?? e.kg ?? '')} onChange={ev => updateEx(i, { load: ev.target.value })} />
              </div>
            </div>
            <div className="muted small" style={{ marginBottom: 2 }}>{t('Note')}</div>
            <TextField aria-label={t('Note')} value={e.note ?? ''} onChange={ev => updateEx(i, { note: ev.target.value })} />
          </div>
        </div>
      })}
    </div> : <div className="empty"><div className="ico"><Icon name="dumbbell" /></div>{t('No exercises yet. Add your first one!')}</div>}

    <div className="sect-b re-acts" style={{ marginTop: 14 }}>
      <button type="button" className="lrow tap" disabled={busy || !ex.length} onClick={copyWorkout}>
        <Icon name="copy" className="re-act-i" />
        <span className="lrow-m"><span className="lrow-t">{t('Copy workout')}</span></span>
      </button>
    </div>

    <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
      <Button variant="primary" disabled={busy || !ex.length} onClick={save}>{routine && routine.schedule?.date === targetDate && routine.schedule?.repeat === false ? t('Save for {0} only', targetDate) : t('Save as new workout for {0}', targetDate)}</Button>
      <Button variant="plain" onClick={close}>{t('Cancel')}</Button>
    </div>
  </>
}
