import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { APP_VERSION } from '../constants/app'
import { criteriaForAction, repetitionKindFromId } from '../constants/tgmdEvaluation'
import { db } from '../firebase'
import type {
  AnnotationSession,
  ClinicalAttemptEvaluation,
  ClinicalCriterionRating,
  ClinicalEvaluation,
  ClinicalFinalStatus,
  ClinicalReviewStatus,
  Segment,
  UserProfile,
} from '../types'

const CLINICAL_EVALUATIONS = 'clinical_evaluations'

function evaluationRef(sessionId: string) {
  return doc(db, CLINICAL_EVALUATIONS, sessionId)
}

function defaultRatings(action: ClinicalAttemptEvaluation['action']): ClinicalCriterionRating[] {
  return criteriaForAction(action).map((criterion) => ({
    criterion_id: criterion.id,
    score: 'not_evaluable',
    evidence_time_sec: null,
    evidence_frame: null,
  }))
}

function scoreAttempt(ratings: ClinicalCriterionRating[]) {
  const score = ratings.filter((rating) => rating.score === 'meets').length
  const evaluable = ratings.some((rating) => rating.score !== 'not_evaluable')
  return {
    score,
    maxScore: ratings.length,
    result: !evaluable ? 'not_evaluable' : score > 0 ? 'meets' : 'does_not_meet',
  } as const
}

export function buildAttemptFromSegment(segment: Segment): ClinicalAttemptEvaluation {
  const ratings = defaultRatings(segment.action)
  const scored = scoreAttempt(ratings)
  return {
    attempt_id: segment.id,
    segment_id: segment.id,
    action: segment.action,
    repetition_id: segment.repetitionId ?? '',
    repetition_kind: repetitionKindFromId(segment.repetitionId),
    score: scored.score,
    max_score: scored.maxScore,
    result: scored.result,
    ratings,
  }
}

export function normalizeAttempt(attempt: ClinicalAttemptEvaluation): ClinicalAttemptEvaluation {
  const knownCriteria = criteriaForAction(attempt.action)
  const ratingById = new Map(attempt.ratings.map((rating) => [rating.criterion_id, rating]))
  const ratings = knownCriteria.map((criterion) => {
    const current = ratingById.get(criterion.id)
    return {
      criterion_id: criterion.id,
      score: current?.score ?? 'not_evaluable',
      evidence_time_sec: current?.evidence_time_sec ?? null,
      evidence_frame: current?.evidence_frame ?? null,
    }
  })
  const scored = scoreAttempt(ratings)
  return {
    ...attempt,
    repetition_kind: repetitionKindFromId(attempt.repetition_id),
    score: scored.score,
    max_score: scored.maxScore,
    result: scored.result,
    ratings,
  }
}

function mapEvaluationSnap(snap: QueryDocumentSnapshot<DocumentData> | { id: string; data: () => DocumentData }) {
  const data = snap.data()
  return {
    evaluation_id: data.evaluation_id ?? snap.id,
    session_id: data.session_id ?? snap.id,
    video_code: data.video_code,
    video_filename: data.video_filename,
    annotator_uid: data.annotator_uid,
    annotator_code: data.annotator_code,
    evaluator_uid: data.evaluator_uid ?? '',
    evaluator_code: data.evaluator_code ?? '',
    clinical_status: data.clinical_status ?? 'pending',
    review_status: data.review_status ?? 'not_required',
    confidence_level: data.confidence_level ?? 'single_evaluator',
    final_status: data.final_status ?? 'pending',
    attempts: Array.isArray(data.attempts)
      ? data.attempts.map((attempt: ClinicalAttemptEvaluation) => normalizeAttempt(attempt))
      : [],
    created_at: data.created_at,
    updated_at: data.updated_at,
    completed_at: data.completed_at ?? null,
    review_requested_at: data.review_requested_at ?? null,
    app_version: data.app_version ?? APP_VERSION,
  } as ClinicalEvaluation
}

export function createDraftEvaluation(session: AnnotationSession, segments: Segment[], evaluator: UserProfile) {
  return {
    evaluation_id: session.session_id,
    session_id: session.session_id,
    video_code: session.video_code,
    video_filename: session.video_filename,
    annotator_uid: session.annotator_uid,
    annotator_code: session.annotator_code,
    evaluator_uid: evaluator.uid,
    evaluator_code: evaluator.annotator_code || evaluator.full_name || evaluator.uid,
    clinical_status: 'pending',
    review_status: 'not_required',
    confidence_level: 'single_evaluator',
    final_status: 'pending',
    attempts: segments.map((segment) => buildAttemptFromSegment(segment)),
    created_at: new Date(),
    updated_at: new Date(),
    completed_at: null,
    review_requested_at: null,
    app_version: APP_VERSION,
  } satisfies ClinicalEvaluation
}

export async function getClinicalEvaluation(sessionId: string) {
  const snap = await getDoc(evaluationRef(sessionId))
  return snap.exists() ? mapEvaluationSnap(snap) : null
}

export async function listClinicalEvaluations() {
  const snaps = await getDocs(query(collection(db, CLINICAL_EVALUATIONS), orderBy('updated_at', 'desc')))
  return snaps.docs.map((snap) => mapEvaluationSnap(snap))
}

export async function getOrCreateClinicalEvaluation(
  session: AnnotationSession,
  segments: Segment[],
  evaluator: UserProfile,
) {
  const current = await getClinicalEvaluation(session.session_id)
  if (current) {
    const currentAttemptIds = new Set(current.attempts.map((attempt) => attempt.segment_id))
    const missingAttempts = segments
      .filter((segment) => !currentAttemptIds.has(segment.id))
      .map((segment) => buildAttemptFromSegment(segment))
    if (missingAttempts.length === 0) return current
    const merged = {
      ...current,
      attempts: [...current.attempts, ...missingAttempts],
      updated_at: new Date(),
    }
    await saveClinicalEvaluation(merged)
    return merged
  }

  const draft = createDraftEvaluation(session, segments, evaluator)
  await saveClinicalEvaluation(draft)
  return draft
}

export async function saveClinicalEvaluation(evaluation: ClinicalEvaluation) {
  const payload = {
    ...evaluation,
    attempts: evaluation.attempts.map((attempt) => normalizeAttempt(attempt)),
    updated_at: serverTimestamp(),
    created_at: evaluation.created_at ?? serverTimestamp(),
  }
  await setDoc(evaluationRef(evaluation.session_id), payload, { merge: true })
}

export async function finalizeClinicalEvaluation(evaluation: ClinicalEvaluation) {
  const attempts = evaluation.attempts.map((attempt) => normalizeAttempt(attempt))
  await setDoc(
    evaluationRef(evaluation.session_id),
    {
      ...evaluation,
      attempts,
      clinical_status: 'completed',
      final_status: 'usable' satisfies ClinicalFinalStatus,
      review_status: evaluation.review_status || ('not_required' satisfies ClinicalReviewStatus),
      confidence_level: 'single_evaluator',
      completed_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    },
    { merge: true },
  )
}

export async function requestClinicalReview(evaluation: ClinicalEvaluation) {
  await setDoc(
    evaluationRef(evaluation.session_id),
    {
      ...evaluation,
      review_status: 'requested' satisfies ClinicalReviewStatus,
      review_requested_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    },
    { merge: true },
  )
}

export function recalculateEvaluation(evaluation: ClinicalEvaluation) {
  return {
    ...evaluation,
    clinical_status: evaluation.clinical_status === 'completed' ? 'completed' : 'in_progress',
    attempts: evaluation.attempts.map((attempt) => normalizeAttempt(attempt)),
  } satisfies ClinicalEvaluation
}
