// The trusted picker runs in the same tab, on a separate origin.
const sandboxRef = location.hash.slice(1)
const back = document.createElement('button')
back.textContent = 'Back to sandbox'
back.type = 'button'
back.onclick = () => history.back()
document.querySelector('header').prepend(back)
const note = document.createElement('p')
note.setAttribute('role','alert')
document.querySelector('header').append(note)
globalThis.__nudgeT3Transport = async (action, fields) => {
  const response = await fetch('action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error',
    signal: AbortSignal.timeout(16000), body: JSON.stringify({ action, fields, ref: sandboxRef }),
  })
  if (!response.ok && response.status >= 500) throw Error('Bridge unavailable')
  const result = await response.json()
  if (result.returnTo) back.onclick = () => location.replace(result.returnTo)
  if (action === 'list') {
    note.textContent = result.reason === 'authorization' || result.renew
      ? 'Renew T3 access on your Mac: run groundworks nudge t3-connect.' : ''
  }
  return result
}
