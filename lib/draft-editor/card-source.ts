import { App } from '@modelcontextprotocol/ext-apps'
import { Editor } from '@tiptap/core'
import { StarterKit } from '@tiptap/starter-kit'
import bold from 'lucide-static/icons/bold.svg'
import italic from 'lucide-static/icons/italic.svg'
import strike from 'lucide-static/icons/strikethrough.svg'
import paragraph from 'lucide-static/icons/pilcrow.svg'
import h1 from 'lucide-static/icons/heading-1.svg'
import h2 from 'lucide-static/icons/heading-2.svg'
import list from 'lucide-static/icons/list.svg'
import ordered from 'lucide-static/icons/list-ordered.svg'
import link from 'lucide-static/icons/link.svg'

type Draft = { id: string; title: string; html: string; revision: number }
type Reply = { status: 'saved' | 'conflict'; draft: Draft }
const app = new App({ name: 'Groundworks TipTap', version: '1.0.0' })
const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const title = get<HTMLInputElement>('title')
const save = get<HTMLButtonElement>('save')
const status = get('status')
const panel = get('remote-draft')
const review = get<HTMLButtonElement>('review')
const useRemote = get<HTMLButtonElement>('use-remote')
const replace = get<HTMLButtonElement>('replace')
const root = get('editor')
const linkPanel = get('link-panel')
const linkInput = get<HTMLInputElement>('link-url')
const exportButton = get<HTMLButtonElement>('export')
const exportPanel = get('export-panel')
const markdownOutput = get<HTMLTextAreaElement>('markdown')

let current: Draft | null = null
let remote: Draft | null = null
let baseline = ''
let saving = false
let checking = false
let transportError = ''
const editor = new Editor({
  element: get('body'),
  editable: false,
  extensions: [StarterKit.configure({ heading: { levels: [1, 2] }, link: { openOnClick: false } })],
  editorProps: { attributes: { 'aria-label': 'Nachrichtentext' } },
  onUpdate: () => { transportError = ''; paint() },
})
type Action = { label: string; icon: string; active: () => boolean; run: () => void }
const mark = (name: string) => () => editor.isActive(name)
const chain = () => editor.chain().focus()
const groups: Action[][] = [
  [
    { label: 'Fett', icon: bold, active: mark('bold'), run: () => chain().toggleBold().run() },
    { label: 'Kursiv', icon: italic, active: mark('italic'), run: () => chain().toggleItalic().run() },
    { label: 'Durchgestrichen', icon: strike, active: mark('strike'), run: () => chain().toggleStrike().run() },
  ], [
    { label: 'Absatz', icon: paragraph, active: mark('paragraph'), run: () => chain().setParagraph().run() },
    { label: 'Überschrift 1', icon: h1, active: () => editor.isActive('heading', { level: 1 }), run: () => chain().toggleHeading({ level: 1 }).run() },
    { label: 'Überschrift 2', icon: h2, active: () => editor.isActive('heading', { level: 2 }), run: () => chain().toggleHeading({ level: 2 }).run() },
  ], [
    { label: 'Aufzählung', icon: list, active: mark('bulletList'), run: () => chain().toggleBulletList().run() },
    { label: 'Nummerierte Liste', icon: ordered, active: mark('orderedList'), run: () => chain().toggleOrderedList().run() },
  ], [
    { label: 'Link', icon: link, active: mark('link'), run: () => {
      linkPanel.hidden = false
      linkInput.value = editor.getAttributes('link').href || ''
      linkInput.focus()
    } },
  ],
]
const controls: {button: HTMLButtonElement; active: () => boolean}[] = []
for (const [index, actions] of groups.entries()) {
  if (index) {
    const separator = document.createElement('span')
    separator.className = 'adv-sep'
    root.append(separator)
  }
  const group = document.createElement('div')
  group.className = 'adv-btnset'
  for (const action of actions) {
    const button = document.createElement('button')
    button.className = 'adv-btn'
    button.type = 'button'
    button.title = action.label
    button.setAttribute('aria-label', action.label)
    button.innerHTML = action.icon
    button.querySelector('svg')?.setAttribute('aria-hidden', 'true')
    button.addEventListener('pointerdown', (event) => event.preventDefault())
    button.addEventListener('click', action.run)
    controls.push({ button, active: action.active })
    group.append(button)
  }
  root.append(group)
}
function updateToolbar() {
  for (const {button, active} of controls) {
    button.disabled = !current
    const pressed = !!current && active()
    button.classList.toggle('is-on', pressed)
    button.setAttribute('aria-pressed', String(pressed))
  }
}
editor.on('transaction', updateToolbar)
get('link-add').addEventListener('click', () => {
  const value = linkInput.value.trim()
  if (!value) {
    chain().extendMarkRange('link').unsetLink().run()
  } else {
    let url: URL
    try {
      url = new URL(value)
      if (!['https:', 'http:', 'mailto:'].includes(url.protocol)) throw new Error('Unsupported address')
    } catch {
      linkInput.setCustomValidity('Verwende eine vollständige Web- oder Mailadresse.')
      linkInput.reportValidity()
      return
    }
    if (editor.state.selection.empty && !editor.isActive('link')) {
      chain().insertContent({ type: 'text', text: value, marks: [{ type: 'link', attrs: { href: url.href } }] }).run()
    } else {
      chain().extendMarkRange('link').setLink({ href: url.href }).run()
    }
  }
  linkPanel.hidden = true
})
linkInput.addEventListener('input', () => linkInput.setCustomValidity(''))
get('link-cancel').addEventListener('click', () => { linkPanel.hidden = true; editor.commands.focus() })

const dirty = () => current !== null && (editor.getHTML() !== baseline || title.value !== current.title)
const editing = () => document.activeElement === title || editor.isFocused
const validTitle = () => title.value.trim().length > 0

function paint() {
  title.disabled = !current
  save.disabled = !dirty() || !!remote || saving || !validTitle()
  review.hidden = !remote
  exportButton.disabled = !current || dirty() || saving
  if (dirty()) exportPanel.hidden = true
  replace.hidden = !dirty()
  replace.disabled = saving || !validTitle()
  useRemote.disabled = saving
  status.textContent = transportError || (saving ? 'Speichert …' : remote
    ? dirty() ? 'Zwei Fassungen' : 'Neuere Fassung verfügbar'
    : dirty() ? 'Ungespeichert' : current ? 'Gespeichert' : 'Entwurf wird geöffnet …')
}

function loadDraft(draft: Draft) {
  current = draft
  transportError = ''
  remote = null
  panel.hidden = true
  title.value = draft.title
  editor.commands.setContent(draft.html, { emitUpdate: false })
  editor.setEditable(true, false)
  baseline = editor.getHTML()
  updateToolbar()
  paint()
}

function setRemote(draft: Draft) {
  remote = draft
  get('remote-title').textContent = draft.title
  // The local MCP server sanitizes its entire persisted HTML on every write.
  get('remote-body').innerHTML = draft.html
  paint()
}

function asReply(result: { isError?: boolean; structuredContent?: unknown }) {
  if (result.isError) throw new Error('Das Werkzeug meldet einen Fehler.')
  const reply = result.structuredContent as Reply | undefined
  if (!reply?.draft || !['saved', 'conflict'].includes(reply.status)) throw new Error('Der Entwurf ist gerade nicht verfügbar.')
  return reply
}

async function refresh() {
  if (!current || saving || checking || document.hidden) return
  const opened = current
  checking = true
  try {
    const result = await app.readServerResource({ uri: 'ui://groundworks/draft/' + opened.id }, { timeout: 5000 })
    const row = result.contents[0]
    if (!row || !('text' in row)) return
    const { draft } = JSON.parse(row.text) as Reply
    if (current !== opened || saving || draft.revision <= opened.revision) return
    if (dirty() || editing() || remote) setRemote(draft)
    else loadDraft(draft)
  } catch {
    // When the host stops the session, keep the draft as-is. Report an
    // actionable error only if the person later asks to save.
  } finally { checking = false }
}

async function commit(overwrite = false) {
  if (!current || !dirty() || !validTitle() || saving || (remote && !overwrite)) return
  const submitted = { id: current.id, revision: overwrite && remote ? remote.revision : current.revision,
    title: title.value.trim(), html: editor.getHTML() }
  saving = true
  transportError = ''
  paint()
  try {
    const result = await app.callServerTool({ name: 'save_draft', arguments: submitted }, { timeout: 120000 })
    const reply = asReply(result)
    if (reply.status === 'conflict') {
      setRemote(reply.draft)
      panel.hidden = false
    } else {
      const typedWhileSaving = editor.getHTML() !== submitted.html || title.value.trim() !== submitted.title
      if (typedWhileSaving) {
        current = reply.draft
        baseline = submitted.html
        remote = null
        panel.hidden = true
      } else {
        loadDraft(reply.draft)
      }
    }
  } catch {
    transportError = 'Speichern nicht bestätigt. Dein Text ist noch hier.'
  } finally { saving = false; paint() }
}

const stop = window.setInterval(() => { void refresh() }, 3500)
app.onteardown = async () => { clearInterval(stop); return {} }
app.ontoolresult = (result) => {
  try {
    const {draft} = asReply(result)
    if (!current) loadDraft(draft)
  } catch {
    transportError = 'Der Entwurf konnte nicht geöffnet werden.'
    paint()
  }
}
function useTheme(context: {theme?: 'light' | 'dark'}) {
  if (context.theme) document.documentElement.style.colorScheme = context.theme
}
app.onhostcontextchanged = useTheme
title.addEventListener('input', () => { transportError = ''; paint() })
save.addEventListener('click', () => { void commit() })
get('draft').addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    void commit()
  }
})
review.addEventListener('click', () => { panel.hidden = !panel.hidden })
useRemote.addEventListener('click', () => { if (remote) loadDraft(remote) })
replace.addEventListener('click', () => { void commit(true) })
exportButton.addEventListener('click', async () => {
  if (!current || dirty()) return
  const opened = current
  try {
    const result = await app.callServerTool({ name: 'export_draft', arguments: { id: opened.id } }, { timeout: 8000 })
    const { draft } = asReply(result) as Reply & { draft: Draft & { markdown: string } }
    if (current !== opened || dirty()) return
    if (draft.revision !== opened.revision) { setRemote(draft); return }
    markdownOutput.value = draft.markdown
    exportPanel.hidden = false
    markdownOutput.select()
  } catch {
    transportError = 'Markdown konnte gerade nicht geladen werden.'
    paint()
  }
})
get('close-export').addEventListener('click', () => { exportPanel.hidden = true; exportButton.focus() })
updateToolbar()
paint()
void app.connect().then(() => useTheme(app.getHostContext() ?? {})).catch(() => {
  transportError = 'T3 konnte den Entwurf nicht öffnen.'
  paint()
})
