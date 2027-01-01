const ref = new URLSearchParams(location.search).get('draft')
const byId = id => document.getElementById(id)
const status = byId('status')
const rows = byId('rows')
const send = byId('send')
let directory = []
let selected = null
let bindingId = null
let choiceKey = null
let bindingSeen = false
let automatic = null
let order = null
let sending = false
let fetching = false
let ready = false
let hasPrompt = false
let previousView = null
let pendingThread = null
let visibleRecipients = new Set()

const request = globalThis.__nudgeT3Transport ?? ((action, fields) => chrome.runtime.sendMessage({ type: 'nudge-t3-picker', action, ref, ...fields }))
const sendLabel = {
  waiting_for_input: 'Waiting for an answer in T3',
  read_only: 'Read only',
  authorization: 'Authorization expired',
  unavailable: 'Unavailable',
}
function updateSend() {
  byId('withdraw').hidden = !order
  byId('withdraw').disabled = sending
  send.disabled = !hasPrompt || !ready || sending || !!order || !visibleRecipients.has(selected) || !directory.some(row => row.threadId === selected && row.canReceive)
}
function render() {
  const filter = byId('search').value.trim().toLocaleLowerCase()
  const snoozed = byId('snoozed').checked
  const settled = byId('settled').checked
  const visible = directory.filter(row => (settled || !row.settled) && (snoozed || !row.snoozed) &&
    [row.title, row.projectName, row.threadId].some(value => value?.toLocaleLowerCase().includes(filter)))
  visibleRecipients = new Set(visible.map(row => row.threadId))
  const view = JSON.stringify([visible.map(({updatedAt,...row})=>row), selected, ready, order, pendingThread])
  if (previousView === view) { updateSend(); return }
  previousView = view
  const counts = new Map()
  for (const row of directory) counts.set(row.title, (counts.get(row.title) ?? 0) + 1)
  const fragment = document.createDocumentFragment()
  for (const row of visible) {
    const label = document.createElement('label')
    label.className = 'choice'
    const radio = document.createElement('input')
    radio.type = 'radio'
    radio.name = 'recipient'
    radio.value = row.threadId
    radio.checked = row.threadId === selected
    radio.disabled = !ready || !row.canReceive || !!order || !!pendingThread
    radio.addEventListener('change', () => {
      selected = row.threadId
      previousView = null
      if (choiceKey) localStorage.setItem('nudge-preview-' + choiceKey, selected)
      updateSend()
    })
    const text = document.createElement('span')
    text.textContent = row.title
    const details = document.createElement('small')
    details.textContent = [row.projectName, sendLabel[row.reason] ?? row.status,
      counts.get(row.title) > 1 ? row.threadId.slice(-8) : null].filter(Boolean).join(' · ')
    text.append(details)
    label.append(radio, text)
    fragment.append(label)
    const parent = row.parentThreadId && !row.canReceive && directory.find(r=>r.threadId === row.parentThreadId && r.canReceive)
    if (parent) {
      const chooseParent = document.createElement('button')
      chooseParent.type = 'button'
      chooseParent.disabled = !ready || !!order || !!pendingThread
      chooseParent.textContent = 'Select parent · ' + parent.title
      chooseParent.onclick = () => {
        byId('search').value = parent.threadId
        if (parent.snoozed) byId('snoozed').checked = true
        if (parent.settled) byId('settled').checked = true
        selected = parent.threadId
        if (choiceKey) localStorage.setItem('nudge-preview-' + choiceKey,selected)
        render()
      }
      fragment.append(chooseParent)
    }
  }
  if (!visible.length && ready) fragment.append('No matching conversations.')
  rows.replaceChildren(fragment)
  updateSend()
}
async function refresh() {
  if (fetching || sending || order) return
  fetching = true
  try {
    const result = await request('list')
    if (result.url) byId('preview').textContent = result.url
    hasPrompt = typeof result.prompt === 'string' && !!result.prompt.trim()
    if (hasPrompt) {
      byId('prompt').textContent = result.prompt
      byId('prompt').hidden = false
    }
    if (result.orderId) order = result.orderId
    directory = result.recipients ?? []
    ready = result.state === 'ready'
    if (ready && (!bindingSeen || bindingId !== result.bindingId)) {
      bindingSeen = true
      bindingId = result.bindingId ?? null
      automatic = result.defaultThreadId ?? null
      choiceKey = result.choiceKey || bindingId
      const previous = choiceKey ? localStorage.getItem('nudge-preview-' + choiceKey) : null
      selected = directory.some(row => row.threadId === previous && row.canReceive) ? previous : automatic
    }
    pendingThread = result.pendingThreadId ?? null
    if (pendingThread) selected = pendingThread
    if (result.orderThreadId) selected = result.orderThreadId
    byId('automatic').hidden = !automatic || !!order || !!pendingThread
    status.textContent = ready ? (hasPrompt ? '' : 'Mark an element or region in the preview to send feedback.') : result.error ?? sendLabel[result.reason] ?? 'T3 Code is unavailable.'
    if (pendingThread) status.textContent = 'Delivery is unconfirmed. Retry with the original recipient.'
    if (order) await orderStatus()
  } catch {
    ready = false
    status.textContent = 'The bridge did not respond. Your draft is still available.'
  } finally { fetching = false; render() }
}
async function orderStatus() {
  if (!order || document.hidden || sending) return
  try {
    const state = await request('status', { id: order })
    status.textContent = state.delivery === 'blocked' ? 'Held by T3. Check access or withdraw before changing the recipient.'
      : state.status === 'resolved' ? 'Resolved in T3.'
      : state.pickedUpAt ? 'The T3 conversation picked up this Nudge.'
      : state.delivery === 'accepted' ? 'T3 accepted this Nudge.'
      : state.error ?? 'Saved. T3 acceptance is pending.'
  } catch { status.textContent = 'Bridge connection interrupted. Checking again automatically.' }
}
document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault()
  if (!event.isTrusted || sending || send.disabled || !selected) return
  sending = true
  updateSend()
  status.textContent = 'Sending…'
  try {
    const result = await request('send', { threadId: selected, bindingId })
    if (!result.id) { status.textContent = result.error ?? 'Send could not be confirmed.'; return }
    order = result.id
    status.textContent = result.state === 'accepted' ? 'T3 accepted this Nudge.' : 'Saved. T3 acceptance is pending.'
  } catch { status.textContent = 'Send could not be confirmed. Retry with the same conversation.' }
  finally { sending = false; render() }
})
byId('search').addEventListener('input', render)
byId('snoozed').addEventListener('change', render)
byId('settled').addEventListener('change', render)
byId('withdraw').addEventListener('click', async event => {
  if (!event.isTrusted || sending || !order) return
  sending = true
  updateSend()
  try {
    const result = await request('withdraw', { id: order })
    if (!result.withdrawn) {
      status.textContent = result.error === 'delivery_may_have_started'
        ? 'T3 may have started work. Confirm the original agent has stopped before issuing another order.'
        : result.error ?? 'Withdrawal is unconfirmed.'
      return
    }
    order = null
    pendingThread = null
    selected = null
    status.textContent = 'Withdrawn. Choose the new recipient and send again.'
  } catch { status.textContent = 'Withdrawal is unconfirmed. Verify the order before sending again.' }
  finally { sending = false; render() }
})
byId('automatic').addEventListener('click', () => {
  if (choiceKey) localStorage.removeItem('nudge-preview-' + choiceKey)
  selected = automatic
  render()
})
byId('refresh').addEventListener('click', () => { if (order) void orderStatus(); else void refresh() })
setInterval(() => { if (!document.hidden) void (order ? orderStatus() : refresh()) }, 5000)
void refresh()
