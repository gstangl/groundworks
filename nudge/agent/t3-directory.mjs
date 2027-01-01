const PAGE_LIMIT = 50
const MAX_PAGES = 1000
const text = value => typeof value === 'string' && value.trim() ? value : null

async function pages(client, name, args, key) {
  let cursor
  const seen = new Set()
  const rows = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const reply = await client.call(name, { ...args, limit: PAGE_LIMIT, ...(cursor === undefined ? {} : { cursor }) })
    if (!Array.isArray(reply[key])) throw new Error('Invalid T3 directory response')
    rows.push(...reply[key])
    cursor = reply.nextCursor
    if (cursor === undefined || cursor === null) return rows
    if (!Number.isSafeInteger(cursor) || cursor < 0 || seen.has(cursor)) throw new Error('Invalid T3 directory cursor')
    seen.add(cursor)
  }
  throw new Error('T3 directory response exceeded its page limit')
}

export function t3RecipientHold(thread) {
  if (thread.archived) return 'archived'
  if (thread.readOnly || thread.relationshipToParent === 'subagent') return 'read_only'
  if (thread.waitingForInput || thread.status === 'waiting' || thread.pendingRequestCount > 0) return 'waiting_for_input'
  return null
}

function directoryRows(projectRows, threadRows, observedAt) {
  const projects = new Map(projectRows.filter(p => text(p?.id) && !p.archivedAt && !p.deletedAt).map(p => [p.id, p]))
  const recipients = new Map()
  for (const thread of threadRows) {
    if (!text(thread?.threadId) || !text(thread.title) || thread.archived) continue
    const project = projects.get(thread.projectId)
    if (!project) continue
    const reason = t3RecipientHold(thread)
    recipients.set(thread.threadId, {
      threadId: thread.threadId, title: thread.title, projectId: project.id, projectName: text(project.title),
      provider: text(thread.providerInstanceId), status: text(thread.status), parentThreadId: text(thread.parentThreadId),
      updatedAt: text(thread.updatedAt), settled: thread.settled === true, snoozed: Date.parse(thread.snoozedUntil) > observedAt,
      canReceive: reason === null, reason,
    })
  }
  return [...recipients.values()]
}

// An instance represents one authorized MCP connection to one T3 environment.
// Metadata is kept in its owner process. Clients must authorize each lookup.
export function createT3Directory(client, { now = Date.now } = {}) {
  let snapshot = { state: 'unavailable', observedAt: null, reason: null, recipients: [] }
  let refreshInFlight = null
  return {
    snapshot: () => snapshot,
    refresh() {
      return refreshInFlight ??= (async () => {
        try {
          const [projectRows, threadRows] = await Promise.all([
            pages(client, 't3_project_list', {}, 'projects'),
            pages(client, 't3_thread_list', { allProjects: true, includeSubagents: true }, 'threads'),
          ])
          const observedAt = now()
          snapshot = { state: 'ready', observedAt, reason: null, recipients: directoryRows(projectRows, threadRows, observedAt) }
        } catch (error) {
          const reason = error.code === 'authorization' ? 'authorization' : 'unavailable'
          snapshot = { state: snapshot.observedAt === null ? 'unavailable' : 'stale',
            observedAt: snapshot.observedAt, reason,
            recipients: snapshot.recipients.map(row => ({ ...row, canReceive: false, reason })) }
        }
        return snapshot
      })().finally(() => { refreshInFlight = null })
    },
  }
}
