/** A live request or upgraded connection protects all children of the task. */
export function previewIdle({ idleMs, now, acquire, maySleep, sleep, onError = () => {} }) {
  if (!Number.isSafeInteger(idleMs) || idleMs < 1) throw Error('Invalid preview idle interval')
  let users = 0, lastUse = now(), active = null, closed = false
  let status = 'observing'

  const quiet = () => !closed && !users && now() - lastUse >= idleMs
  const due = () => quiet() && maySleep() === true
  async function check() {
    if (!due()) return
    const release = await acquire()
    if (!release) return
    try {
      if (!due()) return
      status = 'checking'
      const slept = await sleep(due)
      status = slept && quiet() ? 'sleeping' : 'observing'
    } finally { release() }
  }
  return {
    use(stream) {
      users++
      lastUse = now()
      status = 'observing'
      const release = () => { users--; lastUse = now() }
      if (stream.closed || stream.destroyed) release()
      else stream.once('close', release)
    },
    check() {
      if (!active) active = check().catch(error => {
        status = 'unconfirmed'
        onError(error)
      }).finally(() => { active = null })
      return active
    },
    status: () => ({ status, active: users, idleForMs: Math.max(0, now() - lastUse) }),
    close: async () => { closed = true; await active },
  }
}
