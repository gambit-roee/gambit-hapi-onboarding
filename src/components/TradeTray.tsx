import { useAppState } from '../state/appReducer'

// Slim status chip floated over the real site. The draft's assets are now visible in the
// site's own trade builder (siteDriver projection), so this only shows what the site can't:
// the chat-side validation verdict and whether the projection is in sync.
export function TradeTray() {
  const state = useAppState()
  const draft = state.tradeDraft
  if (!draft) return null

  const validation = draft.lastValidation
  return (
    <div className="trade-tray">
      <div className="tray-header">
        <strong>Trade in progress</strong>
        {validation ? (
          <span className={`tray-badge ${validation.isValid ? 'ok' : 'bad'}`}>
            {validation.isValid ? 'legal — say "commit the trade"' : 'not legal'}
          </span>
        ) : (
          <span className="tray-badge">not validated — say "validate the trade"</span>
        )}
        {state.siteSync === 'syncing' && <span className="tray-badge">updating the site…</span>}
        {state.siteSync === 'failed' && (
          <span className="tray-badge bad">site view out of sync</span>
        )}
      </div>
    </div>
  )
}
