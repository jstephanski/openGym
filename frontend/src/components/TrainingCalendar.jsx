// Shared training calendar rendered identically on both Home and Plan so every user sees one
// unified training plan with Week/Month toggle, drag-and-drop rescheduling, and click-to-edit days.
import { useEffect, useState } from 'react'
import { useUI } from '../store/useUI.js'
import { DAYS, weekOrder, weekStartOf, exCount, todayISO, isoOf, fmtDate, exerciseNameText } from '../lib/format.ts'
import { t } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.ts'
import { effectiveRoutines } from '../lib/history.ts'
import { setDayPick } from '../lib/day-pick.ts'
import { glyphOf } from '../lib/glyphs.js'
import Icon from './Icon.jsx'
import MiniBodyMap from './MiniBodyMap.jsx'
import { Button, Segmented } from './ui.jsx'

export const PLAN_CAL_VIEW_KEY = 'gym_plan_cal_view'
const CAL_VIEW_EVENT = 'opengym:cal-view'

const readCalView = () => {
  try { return localStorage.getItem(PLAN_CAL_VIEW_KEY) === 'week' ? 'week' : 'month' } catch { return 'month' }
}

export default function TrainingCalendar({ S, update, nav, embedded = false }) {
  const [calView, setCalViewState] = useState(readCalView)
  const [focusDate, setFocusDate] = useState(() => todayISO())
  const [dragInfo, setDragInfo] = useState(null)
  const [dragOverIso, setDragOverIso] = useState(null)

  const setCalView = v => {
    setCalViewState(v)
    try { localStorage.setItem(PLAN_CAL_VIEW_KEY, v) } catch {}
    try { window.dispatchEvent(new CustomEvent(CAL_VIEW_EVENT, { detail: v })) } catch {}
  }

  useEffect(() => {
    const onSync = ev => { if (ev.detail === 'week' || ev.detail === 'month') setCalViewState(ev.detail) }
    window.addEventListener(CAL_VIEW_EVENT, onSync)
    return () => window.removeEventListener(CAL_VIEW_EVENT, onSync)
  }, [])

  const ws = weekStartOf(S)
  const today = todayISO()
  const doneDays = new Set((S.workouts || []).map(w => w.d))
  const routineOf = id => (S.routines || []).find(x => x.id === id)

  const openDay = iso => {
    import('./PlanDaySheet.jsx').then(m => m.openPlanDaySheet(iso, nav))
  }

  const moveWorkoutDate = (routineId, fromIso, toIso) => {
    if (!routineId || !fromIso || !toIso || fromIso === toIso) return
    update(s => {
      const r = (s.routines || []).find(x => x && x.id === routineId)
      if (r && r.schedule?.repeat === false && r.schedule?.date === fromIso) {
        r.schedule = { ...r.schedule, date: toIso, until: toIso, forRoutineId: null }
        if (s.dayPlan?.[fromIso] !== undefined) {
          const left = effectiveRoutines(s, fromIso).map(x => x.id).filter(id => id !== routineId)
          setDayPick(s, fromIso, left.length ? left : null)
        }
        if (s.dayPlan?.[toIso] === 'rest') setDayPick(s, toIso, null)
        else if (s.dayPlan?.[toIso] !== undefined) {
          const toIds = effectiveRoutines(s, toIso).map(x => x.id)
          setDayPick(s, toIso, toIds.includes(routineId) ? toIds : [...toIds, routineId])
        }
        return
      }
      const fromIds = effectiveRoutines(s, fromIso).map(x => x.id).filter(id => id !== routineId)
      setDayPick(s, fromIso, fromIds.length ? fromIds : 'rest')
      const toIds = effectiveRoutines(s, toIso).map(x => x.id)
      setDayPick(s, toIso, toIds.includes(routineId) ? toIds : [...toIds, routineId])
    })
    useUI.getState().toast(t('Moved “{0}” to {1}', routineOf(routineId)?.name || t('Workout'), fmtDate(toIso, true)))
  }

  const shiftMonth = delta => {
    const [y, m] = focusDate.slice(0, 7).split('-').map(Number)
    const d = new Date(y, m - 1 + delta, 1, 12)
    setFocusDate(isoOf(d))
  }
  const shiftWeek = delta => {
    const d = new Date(focusDate + 'T12:00:00')
    d.setDate(d.getDate() + delta * 7)
    setFocusDate(isoOf(d))
  }

  const month = focusDate.slice(0, 7)
  const [mYear, mNum] = month.split('-').map(Number)
  const firstOfMonth = new Date(mYear, mNum - 1, 1)
  const monthLabel = firstOfMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  const daysInMonth = new Date(mYear, mNum, 0).getDate()
  const calOrder = weekOrder(ws)
  const startOffset = calOrder.indexOf(firstOfMonth.getDay())
  const calCells = []
  for (let i = 0; i < startOffset; i++) calCells.push(null)
  for (let day = 1; day <= daysInMonth; day++) {
    calCells.push({ day, iso: `${month}-${String(day).padStart(2, '0')}` })
  }
  while (calCells.length % 7 !== 0) calCells.push(null)

  const focusD = new Date(focusDate + 'T12:00:00')
  const focusOffset = calOrder.indexOf(focusD.getDay())
  const weekStartDate = new Date(focusD)
  weekStartDate.setDate(focusD.getDate() - (focusOffset < 0 ? 0 : focusOffset))
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStartDate)
    d.setDate(weekStartDate.getDate() + i)
    return { d, day: d.getDate(), dow: d.getDay(), iso: isoOf(d) }
  })
  const weekEndDate = weekDays[6].d
  const weekLabel = weekStartDate.getFullYear() !== weekEndDate.getFullYear()
    ? `${weekStartDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} – ${weekEndDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
    : weekStartDate.getMonth() !== weekEndDate.getMonth()
      ? `${weekStartDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${weekEndDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
      : `${weekStartDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${weekEndDate.getDate()}, ${weekEndDate.getFullYear()}`

  const body = <>
    <div className="row between" style={{ alignItems: 'center', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
      <h4 className="sec" style={{ margin: 0 }}>{calView === 'week' ? weekLabel : monthLabel}</h4>
      <Segmented className="seg-inline" value={calView} onChange={setCalView}
        options={[{ value: 'week', label: t('Week') }, { value: 'month', label: t('Month') }]} />
    </div>
    <div className="row between" style={{ alignItems: 'center', marginBottom: 10, gap: 8 }}>
      <span className="small dim">{t('Drag workouts between days, or tap any day to view or edit')}</span>
      <div className="row" style={{ gap: 4, alignItems: 'center' }}>
        <Button size="sm" variant="tinted" aria-label={calView === 'week' ? t('Previous week') : t('Previous month')} onClick={() => (calView === 'week' ? shiftWeek(-1) : shiftMonth(-1))}>&lt;</Button>
        <Button size="sm" variant="plain" onClick={() => setFocusDate(today)}>{t('Today')}</Button>
        <Button size="sm" variant="tinted" aria-label={calView === 'week' ? t('Next week') : t('Next month')} onClick={() => (calView === 'week' ? shiftWeek(1) : shiftMonth(1))}>&gt;</Button>
      </div>
    </div>
    {calView === 'week' ? <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {weekDays.map(({ iso }) => {
        const isToday = iso === today
        const isOver = dragOverIso === iso
        const isRest = S.dayPlan?.[iso] === 'rest'
        const isDone = doneDays.has(iso)
        const dayList = effectiveRoutines(S, iso)
        return (
          <div
            key={iso}
            data-iso={iso}
            onClick={() => openDay(iso)}
            onDragOver={ev => { ev.preventDefault(); try { ev.dataTransfer.dropEffect = 'move' } catch {} if (dragOverIso !== iso) setDragOverIso(iso) }}
            onDragLeave={ev => { if (!ev.currentTarget.contains(ev.relatedTarget) && dragOverIso === iso) setDragOverIso(null) }}
            onDrop={ev => {
              ev.preventDefault()
              setDragOverIso(null)
              let info = dragInfo
              if (!info) {
                try { info = JSON.parse(ev.dataTransfer.getData('text/plain')) } catch {}
              }
              if (info) moveWorkoutDate(info.routineId, info.fromIso, iso)
              setDragInfo(null)
            }}
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              cursor: 'pointer',
              border: isOver
                ? '1.5px solid var(--acc, #2563eb)'
                : isToday
                  ? '1.5px solid var(--acc, #2563eb)'
                  : '1px solid var(--sep, rgba(128,128,128,0.22))',
              background: isOver
                ? 'color-mix(in srgb, var(--acc, #2563eb) 14%, transparent)'
                : isToday
                  ? 'color-mix(in srgb, var(--acc, #2563eb) 6%, transparent)'
                  : 'var(--bg2, transparent)',
            }}
          >
            <div className="row between" style={{ alignItems: 'center', gap: 8, marginBottom: dayList.length ? 6 : 0 }}>
              <div className="row" style={{ alignItems: 'center', gap: 6 }}>
                <span style={{ fontWeight: 700, fontSize: 13, color: isToday ? 'var(--acc, #2563eb)' : undefined }}>
                  {fmtDate(iso, true)}
                </span>
                {isToday && <span className="tag acc" style={{ fontSize: 10 }}>{t('Today')}</span>}
                {isDone && <span className="tag today-done-tag" style={{ fontSize: 10 }}>{t('Done')}</span>}
              </div>
              <div className="row" style={{ alignItems: 'center', gap: 6 }}>
                {dayList.length > 0 && <MiniBodyMap routines={dayList} body={S.body} />}
                <Icon name="chevronRight" className="chev" />
              </div>
            </div>
            {dayList.length ? <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {dayList.map((r, rIdx) => {
                const names = (r.ex || []).slice(0, 3).map(e => exerciseNameText(exOr(e.id))).filter(Boolean)
                const extra = (r.ex || []).length - names.length
                return (
                  <button
                    key={r.id + '-' + rIdx}
                    type="button"
                    draggable
                    onDragStart={ev => {
                      const payload = { routineId: r.id, fromIso: iso }
                      setDragInfo(payload)
                      try {
                        ev.dataTransfer.effectAllowed = 'move'
                        ev.dataTransfer.setData('text/plain', JSON.stringify(payload))
                      } catch {}
                    }}
                    onDragEnd={() => { setDragInfo(null); setDragOverIso(null) }}
                    onClick={ev => { ev.stopPropagation(); openDay(iso) }}
                    style={{
                      width: '100%',
                      border: 'none',
                      borderRadius: 8,
                      padding: '6px 8px',
                      textAlign: 'left',
                      cursor: 'pointer',
                      background: 'color-mix(in srgb, var(--acc, #2563eb) 12%, transparent)',
                      color: 'inherit',
                    }}
                  >
                    <div className="row between" style={{ alignItems: 'center', gap: 6 }}>
                      <div className="row" style={{ alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <Icon name={glyphOf(r.emoji)} />
                        <span style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                      </div>
                      <span className="small dim" style={{ flexShrink: 0 }}>{exCount((r.ex || []).length)}</span>
                    </div>
                    {names.length > 0 && (
                      <div className="small dim" style={{ marginTop: 3, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {names.join(' · ')}{extra > 0 ? ` +${extra}` : ''}
                      </div>
                    )}
                  </button>
                )
              })}
            </div> : (
              <div className="small dim" style={{ marginTop: 2 }}>
                {isRest ? t('Rest day') : t('Rest day · Tap to add a workout')}
              </div>
            )}
          </div>
        )
      })}
    </div> : <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4, marginBottom: 4 }}>
        {calOrder.map(d => (
          <div key={d} className="small dim" style={{ textAlign: 'center', fontWeight: 600, fontSize: 11, padding: '2px 0' }}>
            {t(DAYS[d])}
          </div>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4 }}>
        {calCells.map((cell, idx) => {
          if (!cell) return <div key={'empty-' + idx} style={{ minHeight: 68 }} />
          const { day, iso } = cell
          const isToday = iso === today
          const isOver = dragOverIso === iso
          const isRest = S.dayPlan?.[iso] === 'rest'
          const isDone = doneDays.has(iso)
          const dayList = effectiveRoutines(S, iso)
          return (
            <div
              key={iso}
              data-iso={iso}
              onClick={() => openDay(iso)}
              onDragOver={ev => { ev.preventDefault(); try { ev.dataTransfer.dropEffect = 'move' } catch {} if (dragOverIso !== iso) setDragOverIso(iso) }}
              onDragLeave={ev => { if (!ev.currentTarget.contains(ev.relatedTarget) && dragOverIso === iso) setDragOverIso(null) }}
              onDrop={ev => {
                ev.preventDefault()
                setDragOverIso(null)
                let info = dragInfo
                if (!info) {
                  try { info = JSON.parse(ev.dataTransfer.getData('text/plain')) } catch {}
                }
                if (info) moveWorkoutDate(info.routineId, info.fromIso, iso)
                setDragInfo(null)
              }}
              style={{
                minHeight: 72,
                minWidth: 0,
                padding: 4,
                borderRadius: 8,
                cursor: 'pointer',
                border: isOver
                  ? '1.5px solid var(--acc, #2563eb)'
                  : isToday
                    ? '1.5px solid var(--acc, #2563eb)'
                    : '1px solid var(--sep, rgba(128,128,128,0.22))',
                background: isOver
                  ? 'color-mix(in srgb, var(--acc, #2563eb) 14%, transparent)'
                  : isToday
                    ? 'color-mix(in srgb, var(--acc, #2563eb) 6%, transparent)'
                    : 'var(--bg2, transparent)',
                display: 'flex',
                flexDirection: 'column',
                gap: 3,
              }}
            >
              <div className="row between" style={{ alignItems: 'center', gap: 2 }}>
                <span style={{ fontSize: 12, fontWeight: isToday ? 700 : 600, color: isToday ? 'var(--acc, #2563eb)' : undefined, display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                  {day}
                  {isDone && <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--green, #22c55e)', display: 'inline-block' }} aria-label={t('Done')} />}
                </span>
                <button
                  type="button"
                  aria-label={t('Edit {0}', fmtDate(iso, true))}
                  title={t('Edit day')}
                  onClick={ev => { ev.stopPropagation(); openDay(iso) }}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--dim, inherit)',
                    cursor: 'pointer',
                    padding: '0 3px',
                    fontSize: 13,
                    lineHeight: 1,
                    borderRadius: 4,
                  }}
                >+</button>
              </div>
              {isRest && !dayList.length && (
                <div className="small dim" style={{ fontSize: 10, opacity: 0.7 }}>{t('Rest')}</div>
              )}
              {dayList.map((r, rIdx) => (
                <button
                  key={r.id + '-' + rIdx}
                  type="button"
                  draggable
                  title={r.name}
                  onDragStart={ev => {
                    const payload = { routineId: r.id, fromIso: iso }
                    setDragInfo(payload)
                    try {
                      ev.dataTransfer.effectAllowed = 'move'
                      ev.dataTransfer.setData('text/plain', JSON.stringify(payload))
                    } catch {}
                  }}
                  onDragEnd={() => { setDragInfo(null); setDragOverIso(null) }}
                  onClick={ev => { ev.stopPropagation(); openDay(iso) }}
                  style={{
                    width: '100%',
                    border: 'none',
                    borderRadius: 5,
                    padding: '2px 4px',
                    fontSize: 11,
                    lineHeight: 1.25,
                    textAlign: 'left',
                    cursor: 'grab',
                    background: 'color-mix(in srgb, var(--acc, #2563eb) 14%, transparent)',
                    color: 'inherit',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 3,
                    overflow: 'hidden',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <Icon name={glyphOf(r.emoji)} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.name}</span>
                </button>
              ))}
            </div>
          )
        })}
      </div>
    </>}
  </>

  if (embedded) return <div className="plan-calendar" style={{ marginBottom: 10 }}>{body}</div>
  return <div className="card plan-calendar" style={{ padding: 12, marginTop: 12 }}>{body}</div>
}
