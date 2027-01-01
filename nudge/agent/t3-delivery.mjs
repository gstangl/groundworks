import { t3RecipientHold } from './t3-directory.mjs'

const blocked = reason => ({ state: 'blocked', reason })

// The caller owns durable state, retry and reconciliation. The MCP queue
// operation cannot act as the CLI's separate pending-question response.
export async function dispatchT3Order(client, { threadId, requestId, message }, { sendAllowed = () => true } = {}) {
  if (![threadId, requestId, message].every(value => typeof value === 'string' && value.trim())) return blocked('invalid_order')
  let current
  try {
    current = await client.call('t3_thread_read', { threadId, limit: 1, runLimit: 1 })
  } catch (error) {
    return blocked(error.code === 'authorization' ? 'authorization' : 'thread_unavailable')
  }
  if (current.thread?.threadId !== threadId) return blocked('target_changed')
  const hold = t3RecipientHold(current.thread)
  if (hold) return blocked(hold)
  if (!sendAllowed()) return blocked('cancelled')
  try {
    const reply = await client.call('t3_thread_send', { threadId, message, mode: 'queue', clientRequestId: requestId })
    if (!['started', 'queued'].includes(reply.delivery) || typeof reply.messageId !== 'string' || !reply.messageId ||
      typeof reply.runId !== 'string' || !reply.runId) return { state: 'unknown', reason: 'invalid_receipt' }
    return { state: 'accepted', delivery: reply.delivery, messageId: reply.messageId, runId: reply.runId }
  } catch (error) {
    if (error.code === 'authorization') return blocked('authorization')
    return { state: 'unknown', reason: 'delivery_unconfirmed' }
  }
}
