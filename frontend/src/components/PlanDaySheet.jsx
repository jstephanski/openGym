// Athlete's Plan calendar day editor: tap any date on the monthly calendar to view, modify,
// add exercises from the full video library, edit reps/sets/weights/rest, or create/add workouts
// for that specific day without unexpectedly mutating repeating weekly templates.
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { uid, exCount, routineCount, fmtDate, exerciseNameText } from '../lib/format.ts'
import { t, exerciseNameFor, exerciseNameClass } from '../lib/i18n.js'
import { exOr } from '../lib/exercises.ts'
import { exLine, cleanupSg, pickedExerciseConfig, effectiveRoutines } from '../lib/history.ts'
import { dayPick, setDayPick } from '../lib/day-pick.ts'
import { glyphOf, DEFAULT_GLYPH } from '../lib/glyphs.js'
import { mergeSlotEdit } from '../lib/slot-edit.ts'
import { replaceSlotExercise } from '../lib/routines.ts'
import { speedUnitOf } from '../lib/speed.js'
import { tmAtFor } from '../lib/progression.ts'
import { viewTarget, exUnitOf } from '../lib/ex-unit.js'
import { useListReorder, moved } from '../lib/use-list-reorder.js'
import { exercisePicker, exConfigSheet, menuSheet } from '../sheets.jsx'
import { Thumb } from './Media.jsx'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'

/** All routines scheduled on a given ISO date — delegates to effectiveRoutines so Home and Plan always match. */
export function routinesForDate(state, iso) {
  return effectiveRoutines(state, iso)
}

/** True when editing `routineId` directly would affect other dates/weeks besides `iso`. */
export function isSharedAcrossDays(state, routineId, iso) {
  const r = (state.routines || []).find(x => x.id === routineId)
  if (!r) return false
  if (r.schedule?.repeat === false && r.schedule?.date === iso) return false
  for (const list of Object.values(state.week || {})) {
    if ([].concat(list || []).includes(routineId)) return true
  }
  for (const [d, v] of Object.entries(state.dayPlan || {})) {
    if (d !== iso && v === routineId) return true
  }
  for (const [d, list] of Object.entries(state.dayPlanIds || {})) {
    if (d !== iso && Array.isArray(list) && list.includes(routineId)) return true
  }
  return false
}

/** Ensures a routine is safe to modify for `iso` only (cloning a single-day copy if shared). */
function ensureDayRoutine(s, routineId, iso) {
  const orig = s.routines.find(x => x.id === routineId)
  if (!orig) return null
  if (!isSharedAcrossDays(s, routineId, iso)) return orig
  const copy = {
    ...structuredClone(orig),
    id: uid(),
    schedule: { date: iso, repeat: false, until: iso, forRoutineId: orig.id },
  }
  delete copy._by
  delete copy.origin
  s.routines.push(copy)
  const curIds = routinesForDate(s, iso).map(x => (x.id === orig.id ? copy.id : x.id))
  setDayPick(s, iso, curIds.includes(copy.id) ? curIds : [...curIds, copy.id])
  return copy
}

function DayRoutineExerciseList({ S, r, shared, onOpen, onReorder }) {
  const reorder = useListReorder(r.ex.length, (from, to) => onReorder(from, to))
  return <div className="list" style={{ marginBottom: shared ? 8 : 0 }} ref={reorder.listRef}>
    {r.ex.map((e, i, all) => {
      const ex = exOr(e.id)
      const rowKey = e.id + '#' + all.slice(0, i).filter(x => x.id === e.id).length
      return <div key={rowKey} className="item tap" data-reorder-row data-reorder-key={rowKey}
        style={{ width: '100%', ...reorder.rowStyle(i) }} {...reorder.press(i)}>
        {r.ex.length > 1 && <button type="button" className="reorder-grip" style={{ display: 'grid', marginInlineStart: -4 }}
          aria-label={t('Move {0}', exerciseNameText(ex))} title={t('Drag to reorder')} {...reorder.handle(i)}><Icon name="grip" /></button>}
        <button type="button" data-row-open className="row grow" style={{ border: 'none', background: 'transparent', padding: 0, textAlign: 'left', gap: 10, alignItems: 'center', minWidth: 0, cursor: 'pointer', color: 'inherit' }}
          onClick={() => onOpen(e, i)}>
          <Thumb ex={ex} />
          <div className="grow" style={{ minWidth: 0 }}>
            <div className={`tt ${exerciseNameClass(ex)}`}>{exerciseNameFor(ex)}</div>
            <div className="ss">{exLine(viewTarget(S, e.id, e), exUnitOf(S, e.id), speedUnitOf(S), tmAtFor(S, e, r))}</div>
            {e.note && <div className="small dim" style={{ marginTop: 2 }}>{e.note}</div>}
          </div>
          <Icon name="chevronRight" className="chev" />
        </button>
      </div>
    })}
  </div>
}

export function PlanDaySheet({ iso, nav, close }) {
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const toast = useUI(s => s.toast)

  const dayList = routinesForDate(S, iso)
  const isRest = S.dayPlan?.[iso] === 'rest'
  const isOverridden = S.dayPlan?.[iso] != null
  const dateLabel = fmtDate(iso, true)

  const editRoutine = (routineId, fn) => {
    update(s => {
      const target = ensureDayRoutine(s, routineId, iso)
      if (target) fn(target, s)
    })
  }

  const addExerciseToRoutine = r => {
    let activeId = r.id
    const pushEx = entry => {
      update(s => {
        const target = ensureDayRoutine(s, activeId, iso)
        if (!target) return
        activeId = target.id
        target.ex.push(entry)
      })
    }
    exercisePicker((ex, quick) => {
      if (quick) {
        pushEx({ id: ex.id, ...pickedExerciseConfig(ex.id, undefined, useStore.getState().S) })
        toast(t('“{0}” added to {1}', exerciseNameText(ex), r.name))
      } else {
        exConfigSheet(
          ex,
          null,
          cfg => {
            pushEx({ id: ex.id, ...cfg })
            toast(t('“{0}” added to {1}', exerciseNameText(ex), r.name))
          },
          null,
          useStore.getState().S.routines.find(x => x.id === activeId) || r,
          null,
          null,
          undefined,
          { backups: true }
        )
      }
    })
  }

  const openExerciseConfig = (r, e, i) => {
    const ex = exOr(e.id)
    const onSave = cfg => {
      editRoutine(r.id, target => {
        if (!target.ex[i]) return
        target.ex[i] = { ...mergeSlotEdit(target.ex[i], cfg), id: target.ex[i].id }
        cleanupSg(target.ex)
      })
    }
    const onRemove = () => {
      editRoutine(r.id, target => {
        target.ex.splice(i, 1)
        cleanupSg(target.ex)
      })
      toast(t('Removed “{0}”', exerciseNameText(ex)))
    }
    const onReplace = () => {
      exercisePicker(picked => {
        editRoutine(r.id, target => {
          if (!target.ex[i]) return
          replaceSlotExercise(target.ex, i, picked.id, pickedExerciseConfig(picked.id, undefined, useStore.getState().S))
          cleanupSg(target.ex)
        })
        toast(t('Replaced with “{0}”', exerciseNameText(picked)))
      }, { title: t('Replace {0}', exerciseNameText(ex)), like: ex })
    }
    exConfigSheet(ex, e, onSave, onRemove, r, null, onReplace, undefined, { backups: true })
  }

  const openFullEditor = (r, allWeeks = false) => {
    let targetId = r.id
    if (!allWeeks && isSharedAcrossDays(S, r.id, iso)) {
      update(s => {
        const copy = ensureDayRoutine(s, r.id, iso)
        if (copy) targetId = copy.id
      })
    }
    close()
    nav('/plan/r/' + targetId)
  }

  const removeRoutineFromDay = r => {
    update(s => {
      const rest = routinesForDate(s, iso).map(x => x.id).filter(id => id !== r.id)
      setDayPick(s, iso, rest.length ? rest : 'rest')
    })
    toast(t('Removed “{0}” from {1}', r.name, dateLabel))
  }

  const createWorkoutForDay = (openPicker = false) => {
    const newId = uid()
    const baseName = t('Workout · {0}', dateLabel)
    const ensureNew = (s, entry) => {
      let existing = s.routines.find(x => x.id === newId)
      if (!existing) {
        existing = {
          id: newId,
          name: baseName,
          emoji: DEFAULT_GLYPH,
          ex: [],
          schedule: { date: iso, repeat: false, until: iso },
        }
        s.routines.push(existing)
        const cur = routinesForDate(s, iso).map(x => x.id)
        setDayPick(s, iso, [...cur, newId])
      }
      if (entry) existing.ex.push(entry)
    }
    if (openPicker) {
      exercisePicker((ex, quick) => {
        if (quick) {
          update(s => ensureNew(s, { id: ex.id, ...pickedExerciseConfig(ex.id, undefined, useStore.getState().S) }))
          toast(t('“{0}” added to {1}', exerciseNameText(ex), dateLabel))
        } else {
          exConfigSheet(
            ex,
            null,
            cfg => {
              update(s => ensureNew(s, { id: ex.id, ...cfg }))
              toast(t('“{0}” added to {1}', exerciseNameText(ex), dateLabel))
            },
            null,
            useStore.getState().S.routines.find(x => x.id === newId) || { id: newId, name: baseName, emoji: DEFAULT_GLYPH, ex: [] },
            null,
            null,
            undefined,
            { backups: true }
          )
        }
      })
      return
    }
    update(s => ensureNew(s, null))
    close()
    nav('/plan/r/' + newId)
  }

  const addExistingRoutine = () => {
    const existingIds = new Set(dayList.map(r => r.id))
    const choices = (S.routines || []).filter(r => !existingIds.has(r.id))
    menuSheet({
      title: t('Add routine to {0}', dateLabel),
      items: choices.map(r => ({
        icon: glyphOf(r.emoji),
        label: r.name,
        sub: exCount(r.ex.length),
        onClick: () => {
          update(s => {
            const cur = routinesForDate(s, iso).map(x => x.id)
            setDayPick(s, iso, [...cur, r.id])
          })
          toast(t('Added “{0}” to {1}', r.name, dateLabel))
        },
      })),
    })
  }

  const startWorkout = r => {
    close()
    import('./StartSheets.jsx').then(m => m.startOrPreview([r.id]))
  }

  return <>
    <h3>{dateLabel}</h3>
    <p className="intg-lead" style={{ marginBottom: 12 }}>
      {dayList.length ? routineCount(dayList.length) : isRest ? t('Rest day') : t('No workouts planned')}
    </p>

    {dayList.map(r => {
      const shared = isSharedAcrossDays(S, r.id, iso)
      return <div key={r.id} className="card" style={{ padding: 12, marginBottom: 12 }}>
        <div className="row between" style={{ alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <div className="row" style={{ alignItems: 'center', gap: 8, minWidth: 0 }}>
            <Icon name={glyphOf(r.emoji)} />
            <div style={{ minWidth: 0 }}>
              <div className="tt" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</div>
              <div className="ss">{exCount(r.ex.length)}</div>
            </div>
          </div>
          <div className="row" style={{ gap: 4, alignItems: 'center', flexShrink: 0 }}>
            {r.ex.length > 0 && <Button size="sm" variant="primary" icon="play" onClick={() => startWorkout(r)}>{t('Start')}</Button>}
            <Button size="sm" variant="tinted" icon="plus" onClick={() => addExerciseToRoutine(r)}>{t('Add exercise')}</Button>
            <button type="button" className="iconbtn" aria-label={t('Full workout editor')} title={t('Full workout editor')} onClick={() => openFullEditor(r, false)}>
              <Icon name="pencil" />
            </button>
            <button type="button" className="iconbtn" aria-label={t('Remove {0}', r.name)} title={t('Remove from day')} onClick={() => removeRoutineFromDay(r)}>
              <Icon name="xmark" />
            </button>
          </div>
        </div>

        {r.ex.length > 0 ? <DayRoutineExerciseList S={S} r={r} shared={shared}
          onOpen={(e, i) => openExerciseConfig(r, e, i)}
          onReorder={(from, to) => editRoutine(r.id, target => {
            const next = moved(target.ex, from, to)
            target.ex.splice(0, target.ex.length, ...next)
            cleanupSg(target.ex)
          })} /> : <p className="muted small" style={{ margin: '4px 0 8px' }}>{t('No exercises yet. Tap Add exercise to pick from the video library.')}</p>}

        {shared && <div className="row between" style={{ alignItems: 'center', marginTop: 4, gap: 8 }}>
          <span className="small dim">{t('Edits here apply to {0} only.', dateLabel)}</span>
          <Button size="sm" variant="plain" onClick={() => openFullEditor(r, true)}>{t('Edit all weeks')}</Button>
        </div>}
      </div>
    })}

    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
      {!dayList.length && (
        <Button variant="primary" icon="plus" onClick={() => createWorkoutForDay(true)}>{t('Add exercise from library')}</Button>
      )}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <Button size="sm" variant="tinted" icon="plus" onClick={() => createWorkoutForDay(false)}>{t('New workout')}</Button>
        {(S.routines || []).some(r => !dayList.some(d => d.id === r.id)) && (
          <Button size="sm" variant="tinted" icon="clipboard" onClick={addExistingRoutine}>{t('Add existing routine')}</Button>
        )}
        {!isRest && (
          <Button size="sm" variant="plain" icon="moon" onClick={() => { update(s => { setDayPick(s, iso, 'rest') }); toast(t('Marked {0} as rest day', dateLabel)) }}>{t('Rest day')}</Button>
        )}
        {isOverridden && (
          <Button size="sm" variant="plain" icon="reset" onClick={() => { update(s => { setDayPick(s, iso, null) }); toast(t('Reset {0} to weekly default', dateLabel)) }}>{t('Reset day')}</Button>
        )}
      </div>
    </div>

    <Button onClick={close}>{t('Done')}</Button>
  </>
}

export function openPlanDaySheet(iso, nav) {
  useUI.getState().openSheet(close => <PlanDaySheet iso={iso} nav={nav} close={close} />, { wide: true })
}
