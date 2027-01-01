import { dispatchT3Order } from '../agent/t3-delivery.mjs'

const blocked = reason => ({ state: 'blocked', reason })

function assignment(pin) {
  return [
    'Groundworks Nudge ' + pin.id,
    '',
    ...(pin.intent && pin.units?.length ? [pin.intent.label + ' · ' + pin.units.map(u => u.id).join(', ')] : []),
    pin.text,
    '',
    'Read the full mark with groundworks-nudge show ' + pin.id + '.',
    'Check for withdrawal and amendments, verify the result, then resolve the Nudge.',
  ].join('\n')
}

// Run in the store's writer process. A sending entry survives a crash and may
// replay only against the grant that originally issued its T3 request ID.
export function createT3Outbox({ client, grantId, store, grantActive = () => true }) {
  const inFlight = new Map()
  async function deliver(id) {
    const pin = store.getPin(id)
    let previous = pin?.t3Order
    if (!previous) return blocked('cancelled')
    if (previous.state === 'accepted') return previous
    if (pin.status !== 'open') return blocked('cancelled')
    if (previous.grantId !== grantId) return blocked('grant_changed')
    const uncertain = ['sending', 'unknown'].includes(previous.state)
    const result = await dispatchT3Order(client, {
      threadId: previous.threadId,
      requestId: 'groundworks-nudge-' + pin.submissionId,
      message: assignment(pin),
    }, {
      sendAllowed() {
        if (!grantActive()) return false
        const updated = store.updateT3Order(id, previous, 'sending')
        if (!updated) return false
        previous = updated
        return true
      },
    })
    if (result.reason === 'cancelled') return result
    const state = uncertain && result.state === 'blocked' ? 'unknown' : result.state
    if (previous.state !== state || previous.reason !== result.reason) store.updateT3Order(id, previous, state, result)
    return { ...result, state }
  }

  return {
    deliver(id) {
      if (!inFlight.has(id)) inFlight.set(id, deliver(id).finally(() => inFlight.delete(id)))
      return inFlight.get(id)
    },
  }
}
