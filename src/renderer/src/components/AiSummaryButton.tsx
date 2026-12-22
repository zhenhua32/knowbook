import { useEffect, useState } from 'react'
import type { ActiveAiSummary } from '@shared/contracts'
import type { UiText } from '../i18n'

type Props = {
  ui: UiText
  documentId: string | null
  disabled: boolean
  running: boolean
  onRun: () => void
}

/** A save and a manual click may share one summary request in Main. */
export function AiSummaryButton({ ui, documentId, disabled, running, onRun }: Props) {
  const [requests, setRequests] = useState<ActiveAiSummary[]>([])
  useEffect(() => window.knowbook?.onActiveAiSummaries?.(setRequests), [])
  const current = requests.find(request => request.documentId === documentId)
  return (
    <button type="button" className="secondary-button ai-summary-action"
      disabled={!current && (disabled || running)}
      onClick={current
        ? () => { void window.knowbook.cancelAiRequest(current.requestId).catch(error => console.warn('Summary cancellation failed', error)) }
        : onRun}>
      {current ? ui.cancelAiSummary : running ? ui.generatingSummary : ui.runEnabledAutomations}
    </button>
  )
}
