import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import type {
  AnnotationSession,
  ClinicalAttemptEvaluation,
  ClinicalCriterionRating,
  ClinicalEvaluation,
  ClinicalEvaluationStatus,
  ClinicalFinalStatus,
  ClinicalReviewStatus,
  UserProfile,
} from '../types'
import { ACTION_BY_ID, TGMD_ACTIONS } from '../constants/actions'
import {
  criteriaForAction,
  groupForAction,
  repetitionKindLabel,
  TGMD_SKILL_GROUPS,
} from '../constants/tgmdEvaluation'
import {
  finalizeClinicalEvaluation,
  getOrCreateClinicalEvaluation,
  listClinicalEvaluations,
  recalculateEvaluation,
  requestClinicalReview,
  saveClinicalEvaluation,
} from '../services/clinicalEvaluations'
import { listReviewableSessions, loadSessionBundle, timestampToIso, type SessionBundle } from '../services/annotationSessions'
import { codedFilenameFromFile } from '../utils/video'
import { formatTime } from '../utils/time'
import { VideoPlayer } from './VideoPlayer'
import { PlaybackControls } from './PlaybackControls'

interface Props {
  profile: UserProfile
}

type EvaluationView = 'list' | 'evaluate' | 'summary'
type StatusTone = 'success' | 'warning' | 'info' | 'neutral' | 'danger' | 'purple'

const SENT_STATUSES = new Set<AnnotationSession['status']>(['submitted', 'reviewed', 'locked'])

function formatDate(value: unknown) {
  const iso = timestampToIso(value)
  if (!iso) return '-'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '-'
  return new Intl.DateTimeFormat('es-PE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function compactActionLabel(label?: string) {
  return (label ?? '').replace(/\s*\(.+\)$/, '')
}

function clinicalStatusLabel(status?: ClinicalEvaluationStatus) {
  if (status === 'completed') return 'Completa'
  if (status === 'in_progress') return 'En progreso'
  return 'Pendiente'
}

function reviewStatusLabel(status?: ClinicalReviewStatus) {
  if (status === 'requested') return 'Solicitada'
  if (status === 'in_review') return 'En revisión'
  if (status === 'completed') return 'Completada'
  return 'No requerida'
}

function finalStatusLabel(status?: ClinicalFinalStatus) {
  if (status === 'usable') return 'Usable'
  if (status === 'not_usable') return 'No usable'
  return 'Listo para evaluar'
}

function scoreLabel(score: ClinicalCriterionRating['score']) {
  if (score === 'meets') return 'Cumple'
  if (score === 'does_not_meet') return 'No cumple'
  return 'No evaluable'
}

function statusTone(status?: ClinicalEvaluationStatus | ClinicalReviewStatus | ClinicalFinalStatus): StatusTone {
  if (status === 'completed' || status === 'usable') return 'success'
  if (status === 'not_required') return 'info'
  if (status === 'in_progress' || status === 'pending') return 'warning'
  if (status === 'requested' || status === 'in_review') return 'info'
  if (status === 'not_usable') return 'danger'
  return 'neutral'
}

function confidenceLabel(level?: ClinicalEvaluation['confidence_level']) {
  if (level === 'multi_evaluator') return 'Doble evaluación'
  return 'Evaluador único'
}

function StatusBadge({
  tone,
  children,
}: {
  tone: StatusTone
  children: string
}) {
  return <span className={`state-pill ${tone}`}>{children}</span>
}

function StatusCard({
  label,
  value,
  tone,
  helper,
}: {
  label: string
  value: string
  tone: StatusTone
  helper?: string
}) {
  return (
    <div className={`clinical-status-card ${tone}`}>
      <span className="status-card-icon" aria-hidden="true" />
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
        {helper && <small>{helper}</small>}
      </div>
    </div>
  )
}

function attemptPositive(attempt?: ClinicalAttemptEvaluation) {
  return attempt ? attempt.score > 0 : false
}

function summarizeSkills(evaluation: ClinicalEvaluation) {
  return TGMD_ACTIONS.map((action) => {
    const attempts = evaluation.attempts.filter((attempt) => attempt.action === action.id)
    const trial1 = attempts.find((attempt) => attempt.repetition_kind === 'trial1')
    const trial2 = attempts.find((attempt) => attempt.repetition_kind === 'trial2')
    const skillScore = Number(attemptPositive(trial1)) + Number(attemptPositive(trial2))
    return {
      action,
      group: groupForAction(action.id),
      trial1Score: trial1?.score ?? 0,
      trial2Score: trial2?.score ?? 0,
      skillScore,
      maxScore: 2,
    }
  })
}

function groupTotal(evaluation: ClinicalEvaluation, groupId: 'locomotor' | 'ball_skills') {
  return summarizeSkills(evaluation)
    .filter((row) => row.group.id === groupId)
    .reduce(
      (acc, row) => ({
        score: acc.score + row.skillScore,
        max: acc.max + row.maxScore,
      }),
      { score: 0, max: 0 },
    )
}

function exportPreliminaryCsv(evaluation: ClinicalEvaluation) {
  const rows = summarizeSkills(evaluation)
  const header = ['session_id', 'video_filename', 'category', 'skill', 'trial_1', 'trial_2', 'skill_score', 'max_score']
  const body = rows.map((row) => [
    evaluation.session_id,
    evaluation.video_filename,
    row.group.label,
    row.action.label,
    row.trial1Score,
    row.trial2Score,
    row.skillScore,
    row.maxScore,
  ])
  const csv = [header, ...body].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `DIANA_TGMD3_${evaluation.session_id}.csv`
  link.click()
  URL.revokeObjectURL(url)
}

export function ClinicalEvaluationPanel({ profile }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const [sessions, setSessions] = useState<AnnotationSession[]>([])
  const [evaluations, setEvaluations] = useState<ClinicalEvaluation[]>([])
  const [view, setView] = useState<EvaluationView>('list')
  const [bundle, setBundle] = useState<SessionBundle | null>(null)
  const [evaluation, setEvaluation] = useState<ClinicalEvaluation | null>(null)
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(null)
  const [videoSrc, setVideoSrc] = useState<string | null>(null)
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [isMuted, setIsMuted] = useState(true)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [evaluationLoadWarning, setEvaluationLoadWarning] = useState<string | null>(null)
  const [queryText, setQueryText] = useState('')
  const [clinicalFilter, setClinicalFilter] = useState<'all' | ClinicalEvaluationStatus>('all')
  const [reviewFilter, setReviewFilter] = useState<'all' | ClinicalReviewStatus>('all')
  const [finalFilter, setFinalFilter] = useState<'all' | ClinicalFinalStatus>('all')
  const [confidenceFilter, setConfidenceFilter] = useState<'all' | 'single_evaluator' | 'multi_evaluator'>('all')

  const evaluationBySession = useMemo(
    () => new Map(evaluations.map((item) => [item.session_id, item])),
    [evaluations],
  )

  const submittedSessions = useMemo(
    () => sessions.filter((session) => SENT_STATUSES.has(session.status) && session.segment_count > 0),
    [sessions],
  )

  const metrics = useMemo(() => {
    const completed = evaluations.filter((item) => item.clinical_status === 'completed').length
    const inProgress = evaluations.filter((item) => item.clinical_status === 'in_progress').length
    return {
      ready: submittedSessions.filter((session) => evaluationBySession.get(session.session_id)?.clinical_status !== 'completed').length,
      inProgress,
      completed,
      total: submittedSessions.length,
    }
  }, [evaluationBySession, evaluations, submittedSessions])

  const visibleSessions = useMemo(() => {
    const normalized = queryText.trim().toLowerCase()
    return submittedSessions.filter((session) => {
      const current = evaluationBySession.get(session.session_id)
      if (clinicalFilter !== 'all' && (current?.clinical_status ?? 'pending') !== clinicalFilter) return false
      if (reviewFilter !== 'all' && (current?.review_status ?? 'not_required') !== reviewFilter) return false
      if (finalFilter !== 'all' && (current?.final_status ?? 'pending') !== finalFilter) return false
      if (confidenceFilter !== 'all' && (current?.confidence_level ?? 'single_evaluator') !== confidenceFilter) return false
      if (!normalized) return true
      return [session.session_id, session.video_filename, session.video_code, session.annotator_code].some((value) =>
        String(value).toLowerCase().includes(normalized),
      )
    })
  }, [clinicalFilter, confidenceFilter, evaluationBySession, finalFilter, queryText, reviewFilter, submittedSessions])

  const selectedAttempt = useMemo(
    () => evaluation?.attempts.find((attempt) => attempt.attempt_id === selectedAttemptId) ?? evaluation?.attempts[0] ?? null,
    [evaluation, selectedAttemptId],
  )

  const selectedSegment = useMemo(
    () => bundle?.segments.find((segment) => segment.id === selectedAttempt?.segment_id) ?? null,
    [bundle?.segments, selectedAttempt],
  )

  const refresh = async () => {
    setLoading(true)
    setError(null)
    setEvaluationLoadWarning(null)
    try {
      const nextSessions = await listReviewableSessions()
      setSessions(nextSessions)
    } catch (e) {
      console.warn('No se pudieron cargar sesiones listas para evaluación.', e)
      setError('No se pudieron cargar las sesiones listas para evaluación.')
      setLoading(false)
      return
    }

    try {
      setEvaluations(await listClinicalEvaluations())
    } catch (e) {
      console.warn('No se pudieron cargar evaluaciones clínicas guardadas.', e)
      setEvaluations([])
      setEvaluationLoadWarning(
        'Las sesiones listas se muestran como pendientes porque Firestore rechazó la lectura de evaluaciones clínicas guardadas. Publica las reglas actualizadas para activar persistencia completa.',
      )
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  useEffect(
    () => () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    },
    [],
  )

  useEffect(() => {
    if (!selectedSegment || !videoRef.current) return
    if (currentTime < selectedSegment.startSec || currentTime > selectedSegment.endSec) return
    if (currentTime >= selectedSegment.endSec - 0.04) {
      videoRef.current.currentTime = selectedSegment.startSec
      setCurrentTime(selectedSegment.startSec)
    }
  }, [currentTime, selectedSegment])

  const openEvaluation = async (session: AnnotationSession, targetView: EvaluationView = 'evaluate') => {
    setLoading(true)
    setError(null)
    try {
      const nextBundle = await loadSessionBundle(session.session_id)
      if (!nextBundle) {
        setError('No se encontró la sesión seleccionada.')
        return
      }
      const nextEvaluation = await getOrCreateClinicalEvaluation(nextBundle.session, nextBundle.segments, profile)
      setBundle(nextBundle)
      setEvaluation(nextEvaluation)
      setSelectedAttemptId(nextEvaluation.attempts[0]?.attempt_id ?? null)
      setView(targetView)
      setCurrentTime(nextBundle.segments[0]?.startSec ?? 0)
    } catch (e) {
      console.warn('No se pudo abrir la evaluación.', e)
      setError('No se pudo abrir la evaluación clínica.')
    } finally {
      setLoading(false)
    }
  }

  const persist = async (next: ClinicalEvaluation) => {
    setEvaluation(next)
    setSaving(true)
    setError(null)
    try {
      await saveClinicalEvaluation(next)
    } catch (e) {
      console.warn('No se pudo guardar la evaluación.', e)
      setError('No se pudo guardar la evaluación clínica.')
    } finally {
      setSaving(false)
    }
  }

  const updateRating = (
    attemptId: string,
    criterionId: string,
    patch: Partial<Omit<ClinicalCriterionRating, 'criterion_id'>>,
  ) => {
    if (!evaluation) return
    const next = recalculateEvaluation({
      ...evaluation,
      attempts: evaluation.attempts.map((attempt) =>
        attempt.attempt_id === attemptId
          ? {
              ...attempt,
              ratings: attempt.ratings.map((rating) =>
                rating.criterion_id === criterionId ? { ...rating, ...patch } : rating,
              ),
            }
          : attempt,
      ),
    })
    void persist(next)
  }

  const captureEvidence = (attemptId: string, criterionId: string) => {
    updateRating(attemptId, criterionId, {
      evidence_time_sec: currentTime,
      evidence_frame: Math.max(0, Math.round(currentTime * 30)),
    })
  }

  const handleVideoSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !bundle) return
    const codedFilename = codedFilenameFromFile(file)
    if (codedFilename !== bundle.session.video_filename && codedFilename !== bundle.session.video_code) {
      setError(`El archivo seleccionado no coincide. Carga: ${bundle.session.video_filename}`)
      return
    }
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    const nextSrc = URL.createObjectURL(file)
    objectUrlRef.current = nextSrc
    setVideoSrc(nextSrc)
    setCurrentTime(selectedSegment?.startSec ?? 0)
    setError(null)
  }

  const seek = (time: number) => {
    if (videoRef.current) videoRef.current.currentTime = time
    setCurrentTime(time)
  }

  const togglePlay = () => {
    if (!videoRef.current) return
    if (videoRef.current.paused) void videoRef.current.play()
    else videoRef.current.pause()
  }

  const selectAttempt = (attempt: ClinicalAttemptEvaluation) => {
    setSelectedAttemptId(attempt.attempt_id)
    const segment = bundle?.segments.find((item) => item.id === attempt.segment_id)
    if (segment) seek(segment.startSec)
  }

  const finishEvaluation = async () => {
    if (!evaluation) return
    setSaving(true)
    setError(null)
    try {
      await finalizeClinicalEvaluation(recalculateEvaluation(evaluation))
      const completed = {
        ...recalculateEvaluation(evaluation),
        clinical_status: 'completed' as const,
        final_status: 'usable' as const,
        review_status: evaluation.review_status || ('not_required' as const),
        confidence_level: 'single_evaluator' as const,
        completed_at: new Date(),
        updated_at: new Date(),
      }
      setEvaluation(completed)
      setEvaluations((current) => {
        const withoutCurrent = current.filter((item) => item.session_id !== completed.session_id)
        return [completed, ...withoutCurrent]
      })
      try {
        setEvaluations(await listClinicalEvaluations())
      } catch (listError) {
        console.warn('La evaluación se finalizó, pero no se pudo refrescar el listado clínico.', listError)
      }
      setView('summary')
    } catch (e) {
      console.warn('No se pudo finalizar la evaluación.', e)
      setError('No se pudo finalizar la evaluación clínica.')
    } finally {
      setSaving(false)
    }
  }

  const markForReview = async () => {
    if (!evaluation) return
    setSaving(true)
    setError(null)
    try {
      await requestClinicalReview(evaluation)
      const next = { ...evaluation, review_status: 'requested' as const }
      setEvaluation(next)
      setEvaluations((current) => current.map((item) => (item.session_id === next.session_id ? next : item)))
    } catch (e) {
      console.warn('No se pudo solicitar revisión.', e)
      setError('No se pudo solicitar revisión QA.')
    } finally {
      setSaving(false)
    }
  }

  const renderList = () => (
    <div className="clinical-shell">
      <section className="clinical-hero">
        <div className="clinical-hero-copy">
          <span className="section-kicker">Evaluar TGMD-3</span>
          <h2>Evaluar TGMD-3</h2>
          <p>Aquí aparecen automáticamente las sesiones cuya segmentación fue finalizada. La revisión funciona como control de calidad opcional y no bloquea la evaluación clínica.</p>
        </div>
        <div className="clinical-metrics">
          <div className="metric-card info"><span className="metric-icon" aria-hidden="true" /><strong>{metrics.ready}</strong><span>Listo para evaluar</span></div>
          <div className="metric-card warning"><span className="metric-icon" aria-hidden="true" /><strong>{metrics.inProgress}</strong><span>En evaluación</span></div>
          <div className="metric-card success"><span className="metric-icon" aria-hidden="true" /><strong>{metrics.completed}</strong><span>Evaluadas</span></div>
          <div className="metric-card purple"><span className="metric-icon" aria-hidden="true" /><strong>{metrics.total}</strong><span>Total sesiones</span></div>
        </div>
      </section>

      <div className="info-strip">Las sesiones están listas para evaluación clínica. La revisión es opcional y no bloquea el inicio de la evaluación.</div>

      <section className="clinical-filters">
        <label className="filter-search">
          Buscar
          <input
            value={queryText}
            onChange={(event) => setQueryText(event.target.value)}
            placeholder="ID de sesión, participante o video"
          />
        </label>
        <label>
          Estado final
          <select value={finalFilter} onChange={(event) => setFinalFilter(event.target.value as typeof finalFilter)}>
            <option value="all">Todos</option>
            <option value="pending">Listo para evaluar</option>
            <option value="usable">Usable</option>
            <option value="not_usable">No usable</option>
          </select>
        </label>
        <label>
          Evaluación clínica
          <select value={clinicalFilter} onChange={(event) => setClinicalFilter(event.target.value as typeof clinicalFilter)}>
            <option value="all">Todos</option>
            <option value="pending">Pendiente</option>
            <option value="in_progress">En progreso</option>
            <option value="completed">Completa</option>
          </select>
        </label>
        <label>
          Revisión
          <select value={reviewFilter} onChange={(event) => setReviewFilter(event.target.value as typeof reviewFilter)}>
            <option value="all">Todos</option>
            <option value="not_required">No requerida</option>
            <option value="requested">Solicitada</option>
            <option value="in_review">En revisión</option>
            <option value="completed">Completada</option>
          </select>
        </label>
        <label>
          Nivel de confianza
          <select value={confidenceFilter} onChange={(event) => setConfidenceFilter(event.target.value as typeof confidenceFilter)}>
            <option value="all">Todos</option>
            <option value="single_evaluator">Evaluador único</option>
            <option value="multi_evaluator">Doble evaluación</option>
          </select>
        </label>
        <button className="secondary" type="button" onClick={() => void refresh()} disabled={loading}>
          {loading ? 'Actualizando...' : 'Actualizar'}
        </button>
      </section>

      <div className="clinical-table-wrap">
        <table className="clinical-table">
          <thead>
            <tr>
              <th>Video</th>
              <th>Segmentación</th>
              <th>Evaluación clínica</th>
              <th>Revisión</th>
              <th>Nivel de confianza</th>
              <th>Estado final</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody>
            {visibleSessions.map((session) => {
              const current = evaluationBySession.get(session.session_id)
              const clinicalTone = statusTone(current?.clinical_status ?? 'pending')
              const reviewTone = statusTone(current?.review_status ?? 'not_required')
              const finalTone = statusTone(current?.final_status ?? 'pending')
              return (
                <tr key={session.session_id}>
                  <td className="clinical-video-cell">
                    <div className="clinical-video-cell-inner">
                      <span className="video-thumb" aria-hidden="true">{session.video_filename.slice(0, 1).toUpperCase()}</span>
                      <span>
                        <strong>{session.video_filename}</strong>
                        <small>Participante: {session.annotator_code || session.annotator_uid.slice(0, 8)}</small>
                        <small>{formatDate(session.submitted_at ?? session.updated_at)}</small>
                      </span>
                    </div>
                  </td>
                  <td><StatusBadge tone="success">Enviada</StatusBadge></td>
                  <td><StatusBadge tone={clinicalTone}>{clinicalStatusLabel(current?.clinical_status)}</StatusBadge></td>
                  <td><StatusBadge tone={reviewTone}>{reviewStatusLabel(current?.review_status)}</StatusBadge></td>
                  <td>
                    <div className="confidence-cell">
                      <strong>{confidenceLabel(current?.confidence_level)}</strong>
                      {!current?.completed_at && <small>Aún no disponible</small>}
                    </div>
                  </td>
                  <td><StatusBadge tone={finalTone}>{finalStatusLabel(current?.final_status)}</StatusBadge></td>
                  <td>
                    <button
                      type="button"
                      className={current?.clinical_status === 'completed' ? 'secondary' : 'secondary row-action-primary'}
                      onClick={() => void openEvaluation(session, current?.clinical_status === 'completed' ? 'summary' : 'evaluate')}
                    >
                      {current?.clinical_status === 'completed' ? 'Ver resumen' : 'Iniciar evaluación'}
                    </button>
                  </td>
                </tr>
              )
            })}
            {visibleSessions.length === 0 && (
              <tr>
                <td colSpan={7} className="empty-table-cell">No hay sesiones listas con esos filtros.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )

  const renderEvaluation = () => {
    if (!evaluation || !bundle || !selectedAttempt || !selectedSegment) return null
    const criteria = criteriaForAction(selectedAttempt.action)
    return (
      <div className="clinical-workspace">
        <div className="clinical-state-row">
          <strong>Estado de la sesión</strong>
          <StatusCard label="Segmentación" value="Enviada" tone="success" />
          <StatusCard label="Evaluación clínica" value={clinicalStatusLabel(evaluation.clinical_status)} tone={statusTone(evaluation.clinical_status)} />
          <StatusCard label="Revisión" value={reviewStatusLabel(evaluation.review_status)} tone={statusTone(evaluation.review_status)} helper="Opcional" />
          <StatusCard label="Nivel de confianza" value={confidenceLabel(evaluation.confidence_level)} tone="purple" />
        </div>
        <div className="clinical-two-column">
          <section className="clinical-video-panel">
            <div className="panel-header">
              <div>
                <h3>Clip del intento segmentado</h3>
                <p>{compactActionLabel(ACTION_BY_ID[selectedAttempt.action]?.label)} · {repetitionKindLabel(selectedAttempt.repetition_kind)}</p>
              </div>
              <StatusBadge tone="info">{repetitionKindLabel(selectedAttempt.repetition_kind)}</StatusBadge>
            </div>
            <label className="file-picker review-file-picker">
              <img className="icon" src="/icon-upload.png" alt="" />
              <span>Cargar video local para evaluar</span>
              <input type="file" accept="video/*" onChange={handleVideoSelected} />
            </label>
            <VideoPlayer
              src={videoSrc}
              videoRef={videoRef}
              isPlaying={isPlaying}
              playbackRate={playbackRate}
              isMuted={isMuted}
              seekTo={selectedSegment.startSec}
              onDuration={setDuration}
              onTimeUpdate={setCurrentTime}
              onPlayStateChange={setIsPlaying}
            />
            <PlaybackControls
              isPlaying={isPlaying}
              currentTime={currentTime}
              duration={duration || selectedSegment.endSec}
              playbackRate={playbackRate}
              isMuted={isMuted}
              onTogglePlay={togglePlay}
              onToggleMute={() => setIsMuted((current) => !current)}
              onChangeSpeed={setPlaybackRate}
              onJumpBackward={() => seek(Math.max(selectedSegment.startSec, currentTime - 0.5))}
              onJumpForward={() => seek(Math.min(selectedSegment.endSec, currentTime + 0.5))}
            />
            <div className="attempt-list">
              {evaluation.attempts.map((attempt) => (
                <button
                  type="button"
                  className={attempt.attempt_id === selectedAttempt.attempt_id ? 'active' : ''}
                  key={attempt.attempt_id}
                  onClick={() => selectAttempt(attempt)}
                >
                  {compactActionLabel(ACTION_BY_ID[attempt.action]?.label)}
                  <span>{repetitionKindLabel(attempt.repetition_kind)} · {attempt.score}/{attempt.max_score}</span>
                </button>
              ))}
            </div>
            <dl className="attempt-summary">
              <div><dt>Habilidad</dt><dd>{ACTION_BY_ID[selectedAttempt.action]?.label}</dd></div>
              <div><dt>Trial</dt><dd>{repetitionKindLabel(selectedAttempt.repetition_kind)}</dd></div>
              <div><dt>Duración del clip</dt><dd>{formatTime(selectedSegment.endSec - selectedSegment.startSec)}</dd></div>
              <div><dt>Estado del clip</dt><dd>Segmentado</dd></div>
            </dl>
            <div className="info-strip compact">El clip se reproduce en bucle para facilitar la evaluación.</div>
          </section>

          <section className="clinical-form-panel">
            <div className="panel-header">
              <div>
                <h3>Evaluación clínica TGMD-3</h3>
                <p>
                  Habilidad: <strong>{ACTION_BY_ID[selectedAttempt.action]?.label}</strong> ·{' '}
                  <strong>{repetitionKindLabel(selectedAttempt.repetition_kind)}</strong>
                </p>
              </div>
              <button className="secondary" type="button">Ver guía de criterios</button>
            </div>
            <div className="info-strip compact">Observe el clip en bucle y evalúe cada criterio de desempeño. Seleccione una opción por criterio y registre evidencia.</div>
            <table className="criteria-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Criterios de desempeño</th>
                  <th>Opciones de puntuación</th>
                  <th>Evidencia</th>
                </tr>
              </thead>
              <tbody>
                {criteria.map((criterion, index) => {
                  const rating = selectedAttempt.ratings.find((item) => item.criterion_id === criterion.id)
                  return (
                    <tr key={criterion.id}>
                      <td>{index + 1}</td>
                      <td>{criterion.label}</td>
                      <td>
                        <div className="score-options">
                          {(['meets', 'does_not_meet', 'not_evaluable'] as const).map((score) => (
                            <label key={score} className={(rating?.score ?? 'not_evaluable') === score ? 'checked' : ''}>
                              <input
                                type="radio"
                                name={`${selectedAttempt.attempt_id}:${criterion.id}`}
                                checked={(rating?.score ?? 'not_evaluable') === score}
                                onChange={() => updateRating(selectedAttempt.attempt_id, criterion.id, { score })}
                              />
                              {scoreLabel(score)}
                            </label>
                          ))}
                        </div>
                      </td>
                      <td>
                        <div className="evidence-controls">
                          <span>Tiempo</span>
                          <input
                            value={formatTime(rating?.evidence_time_sec ?? 0)}
                            readOnly
                            aria-label="Tiempo de evidencia"
                          />
                          <span>Frame</span>
                          <input value={rating?.evidence_frame ?? ''} readOnly aria-label="Fotograma de evidencia" />
                          <button type="button" className="secondary" onClick={() => captureEvidence(selectedAttempt.attempt_id, criterion.id)}>
                            Capturar
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <div className="attempt-score-band">
              <div><span>Puntaje del intento</span><strong>{selectedAttempt.score} / {selectedAttempt.max_score}</strong></div>
              <div><span>Resultado del intento</span><strong>{selectedAttempt.result === 'meets' ? 'Cumple' : selectedAttempt.result === 'does_not_meet' ? 'No cumple' : 'No evaluable'}</strong></div>
              <p>Este intento será incluido en el cálculo del puntaje de la habilidad cuando corresponda.</p>
            </div>
          </section>
        </div>
        <div className="clinical-actions">
          {error && <span className="form-error">{error}</span>}
          <span>{saving ? 'Guardando evaluación...' : 'Los cambios se guardan automáticamente.'}</span>
          <button type="button" className="secondary" onClick={() => void markForReview()} disabled={saving}>
            Marcar para revisión
          </button>
          <button type="button" className="primary-strong" onClick={() => void finishEvaluation()} disabled={saving}>
            Finalizar evaluación
          </button>
        </div>
      </div>
    )
  }

  const renderSummary = () => {
    if (!evaluation) return null
    const rows = summarizeSkills(evaluation)
    const locomotor = groupTotal(evaluation, 'locomotor')
    const ball = groupTotal(evaluation, 'ball_skills')
    const totalScore = locomotor.score + ball.score
    const totalMax = locomotor.max + ball.max
    return (
      <div className="clinical-summary">
        <button type="button" className="ghost" onClick={() => setView('list')}>Volver al listado</button>
        <div className="summary-heading">
          <h2>Resumen de evaluación - Sesión completada</h2>
          <p>Evaluación clínica completada por un evaluador. Sesión: {evaluation.session_id} · Evaluador: {evaluation.evaluator_code}</p>
        </div>
        <div className="summary-status-grid">
          <StatusCard label="Evaluación clínica" value="Completa" tone="success" />
          <StatusCard label="Revisión" value={reviewStatusLabel(evaluation.review_status)} tone={statusTone(evaluation.review_status)} helper="Opcional" />
          <StatusCard label="Nivel de confianza" value={confidenceLabel(evaluation.confidence_level)} tone="purple" helper="No afecta la usabilidad" />
          <StatusCard label="Estado final" value={finalStatusLabel(evaluation.final_status)} tone={statusTone(evaluation.final_status)} helper="Resultado usable" />
        </div>
        <div className="summary-layout">
          <section className="summary-table-panel">
            <div className="panel-header">
              <h3>Puntuaciones por habilidad (TGMD-3)</h3>
              <div className="summary-totals">
                <span>Locomotor: {locomotor.score} / {locomotor.max}</span>
                <span>Ball Skills: {ball.score} / {ball.max}</span>
                <span>Total: {totalScore} / {totalMax}</span>
              </div>
            </div>
            <table className="clinical-table score-summary-table">
              <thead>
                <tr>
                  <th>Categoría</th>
                  <th>Habilidad</th>
                  <th>Trial 1</th>
                  <th>Trial 2</th>
                  <th>Skill Score</th>
                  <th>Máx.</th>
                </tr>
              </thead>
              <tbody>
                {TGMD_SKILL_GROUPS.map((group) =>
                  rows
                    .filter((row) => row.group.id === group.id)
                    .map((row, index) => (
                      <tr key={row.action.id}>
                        {index === 0 && <td rowSpan={group.actions.length}>{group.label} ({group.actions.length})</td>}
                        <td>{compactActionLabel(row.action.label)}</td>
                        <td>{row.trial1Score}</td>
                        <td>{row.trial2Score}</td>
                        <td><span className="score-chip">{row.skillScore}</span></td>
                        <td>{row.maxScore}</td>
                      </tr>
                    )),
                )}
                <tr className="score-total-row">
                  <td>Total</td>
                  <td>13 acciones TGMD-3</td>
                  <td>-</td>
                  <td>-</td>
                  <td>{totalScore}</td>
                  <td>{totalMax}</td>
                </tr>
              </tbody>
            </table>
          </section>
          <aside className="score-help-panel">
            <h3>¿Cómo se calcula el Skill Score?</h3>
            <p>El Skill Score combina los resultados de Trial 1 y Trial 2 según las reglas definidas para este flujo.</p>
            <div className="score-formula" aria-label="Fórmula de Skill Score">
              <span>Trial 1</span>
              <b>+</b>
              <span>Trial 2</span>
              <b>=</b>
              <span>Skill Score</span>
            </div>
            <ul>
              <li>Si ambos trials tienen puntaje positivo, Skill Score = 2.</li>
              <li>Si solo un trial tiene puntaje positivo, Skill Score = 1.</li>
              <li>Si ambos trials son 0, Skill Score = 0.</li>
            </ul>
            <div className="usable-note">
              <p><strong>Usable:</strong> resultado listo para uso clínico o investigación.</p>
              <p><strong>Nivel de confianza:</strong> indica cuántos evaluadores participaron; no cambia el estado final.</p>
            </div>
          </aside>
        </div>
        <div className="clinical-actions">
          <div className="info-strip compact">La revisión por un segundo evaluador es opcional. Puede solicitarse ahora o posteriormente.</div>
          <button type="button" className="secondary" onClick={() => exportPreliminaryCsv(evaluation)}>
            Exportar preliminar
          </button>
          <button type="button" className="secondary optional-review-action" onClick={() => void markForReview()} disabled={saving}>
            Solicitar revisión (opcional)
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="compact-panel clinical-panel">
      {error && view === 'list' && <div className="form-error">{error}</div>}
      {evaluationLoadWarning && view === 'list' && <div className="info-strip">{evaluationLoadWarning}</div>}
      {view === 'list' && renderList()}
      {view === 'evaluate' && renderEvaluation()}
      {view === 'summary' && renderSummary()}
    </div>
  )
}
