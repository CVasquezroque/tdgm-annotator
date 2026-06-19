import type { ActionId, RepetitionKind } from '../types'

export interface TgmdCriterion {
  id: string
  label: string
}

export interface TgmdSkillGroup {
  id: 'locomotor' | 'ball_skills'
  label: string
  actions: ActionId[]
}

export const TGMD_SKILL_GROUPS: TgmdSkillGroup[] = [
  {
    id: 'locomotor',
    label: 'Locomotor',
    actions: ['run', 'gallop', 'hop', 'skip', 'horizontal_jump', 'slide'],
  },
  {
    id: 'ball_skills',
    label: 'Ball Skills',
    actions: [
      'strike_two_hands',
      'strike_one_hand',
      'dribble_one_hand',
      'catch_two_hands',
      'kick',
      'overhand_throw',
      'underhand_throw',
    ],
  },
]

const DEFAULT_CRITERIA: TgmdCriterion[] = [
  { id: 'prep', label: 'Preparación corporal observable para la habilidad.' },
  { id: 'pattern', label: 'Patrón principal de movimiento ejecutado.' },
  { id: 'control', label: 'Control postural durante la ejecución.' },
  { id: 'finish', label: 'Finalización estable del movimiento.' },
]

export const TGMD_CRITERIA_BY_ACTION: Record<ActionId, TgmdCriterion[]> = {
  run: [
    { id: 'run_arm_leg', label: 'Coordina brazos y piernas durante la carrera.' },
    { id: 'run_flight', label: 'Presenta fase breve sin apoyo visible.' },
    { id: 'run_direction', label: 'Mantiene dirección y continuidad del desplazamiento.' },
    { id: 'run_finish', label: 'Finaliza el intento con control corporal.' },
  ],
  gallop: [
    { id: 'gallop_lead', label: 'Mantiene un pie guía durante el desplazamiento.' },
    { id: 'gallop_trail', label: 'El pie posterior acompaña sin cruzar por delante.' },
    { id: 'gallop_rhythm', label: 'Conserva ritmo continuo del patrón.' },
    { id: 'gallop_control', label: 'Mantiene orientación y equilibrio.' },
  ],
  hop: [
    { id: 'hop_takeoff', label: 'Se impulsa con el pie de despegue.' },
    { id: 'hop_air', label: 'Mantiene el pie que salta en el aire.' },
    { id: 'hop_land', label: 'Aterriza en el mismo pie.' },
    { id: 'hop_balance', label: 'Mantiene equilibrio al aterrizar.' },
    { id: 'hop_repetition', label: 'Realiza saltos consecutivos cuando corresponde.' },
  ],
  skip: [
    { id: 'skip_step_hop', label: 'Alterna paso y salto de forma reconocible.' },
    { id: 'skip_rhythm', label: 'Conserva un ritmo continuo.' },
    { id: 'skip_arms', label: 'Usa brazos para acompañar el movimiento.' },
    { id: 'skip_control', label: 'Mantiene control postural y dirección.' },
  ],
  horizontal_jump: [
    { id: 'jump_prep', label: 'Flexiona rodillas y prepara el impulso.' },
    { id: 'jump_arms', label: 'Usa brazos durante el despegue.' },
    { id: 'jump_takeoff', label: 'Despega con ambos pies.' },
    { id: 'jump_land', label: 'Aterriza con ambos pies y control.' },
  ],
  slide: [
    { id: 'slide_side', label: 'Se desplaza lateralmente sin girar el tronco en exceso.' },
    { id: 'slide_step', label: 'Realiza paso lateral amplio.' },
    { id: 'slide_close', label: 'El segundo pie se aproxima sin cruzar.' },
    { id: 'slide_rhythm', label: 'Mantiene ritmo y dirección.' },
  ],
  strike_two_hands: [
    { id: 'strike2_stance', label: 'Adopta postura preparatoria adecuada.' },
    { id: 'strike2_swing', label: 'Realiza balanceo coordinado del implemento o brazos.' },
    { id: 'strike2_contact', label: 'Contacta el objeto en la zona esperada.' },
    { id: 'strike2_follow', label: 'Completa el seguimiento del golpe.' },
  ],
  strike_one_hand: [
    { id: 'strike1_prep', label: 'Prepara brazo y tronco antes del golpe.' },
    { id: 'strike1_step', label: 'Acompaña el golpe con transferencia de peso.' },
    { id: 'strike1_contact', label: 'Contacta el objeto con control.' },
    { id: 'strike1_follow', label: 'Finaliza con seguimiento visible.' },
  ],
  dribble_one_hand: [
    { id: 'dribble_control', label: 'Controla el bote con una mano.' },
    { id: 'dribble_height', label: 'Mantiene altura de bote consistente.' },
    { id: 'dribble_contact', label: 'Contacta el balón con la mano sobre o al lado del cuerpo.' },
    { id: 'dribble_continue', label: 'Sostiene la acción durante el intento.' },
  ],
  catch_two_hands: [
    { id: 'catch_ready', label: 'Prepara manos y cuerpo hacia el objeto.' },
    { id: 'catch_track', label: 'Sigue visualmente el objeto.' },
    { id: 'catch_hands', label: 'Recibe con ambas manos.' },
    { id: 'catch_control', label: 'Controla el objeto sin pérdida inmediata.' },
  ],
  kick: [
    { id: 'kick_approach', label: 'Se aproxima al balón con control.' },
    { id: 'kick_step', label: 'Coloca el pie de apoyo cerca del balón.' },
    { id: 'kick_contact', label: 'Contacta con el pie de golpeo.' },
    { id: 'kick_follow', label: 'Continúa el movimiento después del contacto.' },
  ],
  overhand_throw: [
    { id: 'throw_over_prep', label: 'Prepara brazo por encima del hombro.' },
    { id: 'throw_over_step', label: 'Transfiere peso durante el lanzamiento.' },
    { id: 'throw_over_rotation', label: 'Rota tronco y hombro hacia el objetivo.' },
    { id: 'throw_over_follow', label: 'Completa seguimiento del brazo.' },
  ],
  underhand_throw: [
    { id: 'throw_under_prep', label: 'Prepara el brazo por debajo del hombro.' },
    { id: 'throw_under_step', label: 'Acompaña el lanzamiento con paso o transferencia.' },
    { id: 'throw_under_release', label: 'Libera el objeto en trayectoria controlada.' },
    { id: 'throw_under_follow', label: 'Finaliza el movimiento con seguimiento.' },
  ],
}

export function criteriaForAction(action: ActionId) {
  return TGMD_CRITERIA_BY_ACTION[action] ?? DEFAULT_CRITERIA
}

export function repetitionKindFromId(value?: string): RepetitionKind {
  const normalized = (value ?? '').trim().toLowerCase()
  if (['p', 'practice', 'practica', 'práctica', '0'].includes(normalized)) return 'practice'
  if (['1', 't1', 'trial 1', 'trial1'].includes(normalized)) return 'trial1'
  if (['2', 't2', 'trial 2', 'trial2'].includes(normalized)) return 'trial2'
  return 'extra'
}

export function repetitionKindLabel(kind: RepetitionKind) {
  if (kind === 'practice') return 'Práctica'
  if (kind === 'trial1') return 'Trial 1'
  if (kind === 'trial2') return 'Trial 2'
  return 'Extra'
}

export function groupForAction(action: ActionId) {
  return TGMD_SKILL_GROUPS.find((group) => group.actions.includes(action)) ?? TGMD_SKILL_GROUPS[0]
}
