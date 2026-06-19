import type { ActionId, Segment } from '../types'
import { TGMD_ACTIONS } from '../constants/actions'
import { groupForAction, repetitionKindFromId, repetitionKindLabel } from '../constants/tgmdEvaluation'

interface Props {
  segments: Segment[]
  onSelect?: (segment: Segment) => void
}

const COLUMNS = ['practice', 'trial1', 'trial2', 'extra'] as const

export function SegmentCoverageMatrix({ segments, onSelect }: Props) {
  const byAction = new Map<ActionId, Segment[]>()
  for (const segment of segments) {
    byAction.set(segment.action, [...(byAction.get(segment.action) ?? []), segment])
  }

  return (
    <div className="coverage-matrix">
      <div className="panel-header compact-header">
        <h3>Matriz de habilidades / repeticiones</h3>
      </div>
      <div className="coverage-grid" role="table" aria-label="Matriz de habilidades y repeticiones">
        <div className="coverage-row coverage-head" role="row">
          <span role="columnheader">Habilidad</span>
          {COLUMNS.map((column) => (
            <span key={column} role="columnheader">
              {repetitionKindLabel(column)}
            </span>
          ))}
        </div>
        {TGMD_ACTIONS.map((action) => {
          const actionSegments = byAction.get(action.id) ?? []
          const group = groupForAction(action.id)
          return (
            <div className="coverage-row" role="row" key={action.id}>
              <span role="cell">
                <small>{group.label}</small>
                {action.label.replace(/\s*\(.+\)$/, '')}
              </span>
              {COLUMNS.map((column) => {
                const matches = actionSegments.filter((segment) => repetitionKindFromId(segment.repetitionId) === column)
                const first = matches[0]
                return (
                  <button
                    key={column}
                    className={`coverage-cell ${matches.length ? 'complete' : ''}`}
                    role="cell"
                    type="button"
                    disabled={!first}
                    onClick={() => first && onSelect?.(first)}
                    title={matches.length ? `${matches.length} clip(s)` : 'Sin clip'}
                  >
                    {matches.length ? '✓' : '-'}
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
