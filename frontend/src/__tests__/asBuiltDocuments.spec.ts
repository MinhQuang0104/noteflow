import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { BACKUP_IMPORT_MAX_BYTES } from '../api/backup'
import AppShell from '../components/AppShell.vue'
import { useAuthStore } from '../stores/auth'
import { useSyncStore } from '../stores/sync'

// Story 7.18, AC-4: the two documents are compared with the application, not with fixed text.

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function read(path: string): string {
  return readFileSync(resolve(repository, path), 'utf8').replace(/\r\n/g, '\n')
}

function filesIn(path: string, extension: RegExp): string[] {
  return readdirSync(resolve(repository, path), { recursive: true, encoding: 'utf8' })
    .map((file) => `${path}/${file.replace(/\\/g, '/')}`)
    .filter((file) => extension.test(file) && !file.includes('__tests__'))
    .sort()
}

function directoriesIn(path: string): string[] {
  return readdirSync(resolve(repository, path), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

/** The text under a heading, up to the next heading of the same or a higher level. */
function section(document: string, heading: string): string {
  const lines = document.split('\n')
  const start = lines.findIndex((line) => /^#+ /.test(line) && line.replace(/^#+ /, '').startsWith(heading))
  if (start === -1) throw new Error(`No heading "${heading}"`)
  const level = lines[start]!.indexOf(' ')
  const length = lines.slice(start + 1).findIndex((line) => /^#+ /.test(line) && line.indexOf(' ') <= level)
  return lines.slice(start + 1, length === -1 ? undefined : start + 1 + length).join('\n')
}

/** The first group of the pattern; a sentence that is gone fails here by name. */
function capture(text: string, pattern: RegExp): string {
  const match = pattern.exec(text)
  if (!match) throw new Error(`No text matches ${pattern}`)
  return match[1]!
}

const names = (list: string) => list.split(/,| and /).map((name) => name.replace(/`/g, '').trim()).filter(Boolean).sort()

const frontendSources = filesIn('frontend/src', /\.(ts|vue)$/)

describe('UX specification against the application', () => {
  const ux = read('docs/ux/ux-spec.md')
  const shortcutSection = section(ux, '13.1.')
  const shortcuts = shortcutSection
    .split('\n')
    .filter((line) => line.startsWith('| ') && !line.startsWith('| Tổ hợp'))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
    .map(([combination, , , inApplication]) => ({ combination: combination!, inApplication: inApplication! }))

  let wrapper: ReturnType<typeof mount> | null = null

  beforeEach(() => {
    vi.restoreAllMocks()
    setActivePinia(createPinia())
    const auth = useAuthStore()
    auth.owner = { id: 1, name: 'Owner', email: 'owner@example.test' }
    auth.status = 'authenticated'
    vi.spyOn(useSyncStore(), 'start').mockResolvedValue(true)
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  /** Every key event a documented combination stands for: both modifiers, both arrows, each digit. */
  function eventsOf(combination: string): KeyboardEventInit[] {
    const parts = combination.split(' + ')
    const keys = parts.pop()!
    const values =
      { '↑ / ↓': ['ArrowUp', 'ArrowDown'], '1…4': ['1', '2', '3', '4'], Esc: ['Escape'] }[keys] ?? [keys.toLowerCase()]
    const base = { altKey: parts.includes('Alt'), shiftKey: parts.includes('Shift') }
    const modifiers: KeyboardEventInit[] = parts.includes('Ctrl/Cmd') ? [{ ctrlKey: true }, { metaKey: true }] : [{}]
    return modifiers.flatMap((modifier) => values.map((key) => ({ ...base, ...modifier, key })))
  }

  /** Whether the application shell reacts to the key from a page with nothing open. */
  async function isHandled(init: KeyboardEventInit): Promise<boolean> {
    const page = { template: '<div />' }
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:section(.*)*', component: page }],
    })
    await router.push('/settings')
    wrapper = mount(AppShell, { attachTo: document.body, global: { plugins: [router] } })
    await flushPromises()

    const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true })
    document.body.dispatchEvent(event)
    await flushPromises()

    const handled =
      event.defaultPrevented ||
      wrapper.find('[data-testid="note-search-overlay"]').exists() ||
      router.currentRoute.value.path !== '/settings'
    wrapper.unmount()
    wrapper = null
    return handled
  }

  it('lists the six approved combinations', () => {
    expect(shortcuts.map(({ combination }) => combination)).toEqual([
      'Ctrl/Cmd + N',
      'Ctrl/Cmd + K',
      'Ctrl/Cmd + Shift + N',
      'Alt + ↑ / ↓',
      'Ctrl/Cmd + 1…4',
      'Esc',
    ])
  })

  it.each(shortcuts)('marks $combination as the application behaves', async ({ combination, inApplication }) => {
    expect(inApplication).toMatch(/^\*\*Có\*\*|^Chưa xây dựng|không phải shortcut toàn cục/)
    const documented = inApplication.startsWith('**Có**')
    const events = eventsOf(combination)

    const behaviour: { init: KeyboardEventInit; handled: boolean }[] = []
    for (const init of events) behaviour.push({ init, handled: await isHandled(init) })

    expect(behaviour).toEqual(events.map((init) => ({ init, handled: documented })))
  })

  it('names the only documented global shortcut, and only the shell listens globally', () => {
    const existing = shortcuts.filter(({ inApplication }) => inApplication.startsWith('**Có**'))

    expect(existing.map(({ combination }) => combination)).toEqual(['Ctrl/Cmd + K'])
    expect(capture(shortcutSection, /\*\*Trạng thái:\*\* (.+?) là shortcut toàn cục duy nhất đang có/)).toBe('Ctrl/Cmd + K')
    expect(
      frontendSources.filter((file) => /(window|document)\.addEventListener\(\s*['"]key/.test(read(file))),
    ).toEqual(['frontend/src/components/AppShell.vue'])
  })

  it('says the last open area and the collapsed sidebar are not built, and nothing is stored on the device', () => {
    const decisions = section(ux, '2.')

    expect(decisions).toMatch(/\*\*UX-01, khôi phục khu vực và note gần nhất:\*\* chưa xây dựng/)
    expect(decisions).toMatch(/\*\*UX-07, thu gọn thanh bên:\*\* chưa xây dựng/)
    expect(frontendSources.filter((file) => /\b(localStorage|sessionStorage|indexedDB)\b/.test(read(file)))).toEqual([])
  })
})

describe('architecture document against the application', () => {
  const architecture = read('docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md')
  const modules = directoriesIn('backend/app/Modules')
  const backendSources = filesIn('backend/app', /\.php$/)

  it('names the backend modules that exist', () => {
    const asBuilt = capture(section(architecture, 'AD-4 '), /The backend modules are (.+?) in `backend\/app\/Modules`/)
    const tree = capture(architecture, /app\/Modules\/ +# (.+)/)

    expect(names(asBuilt)).toEqual(modules)
    expect(names(tree)).toEqual(modules)
  })

  it('describes use cases that call the database directly, with only the listed ports', () => {
    expect(architecture).toContain("Application use cases and queries call the database directly through Laravel's `DB` facade")
    const useCases = backendSources.filter((file) => /\/Application\/.*UseCase\.php$/.test(file))
    expect(useCases.length).toBeGreaterThan(0)
    // A use case without its own database call hands the whole command to one that has it.
    const callsDatabase = (file: string) => read(file).includes('use Illuminate\\Support\\Facades\\DB;')
    const target = (file: string) =>
      `${dirname(file)}/${capture(read(file), /__construct\(private (\w+UseCase) \$\w+\)/)}.php`
    const delegates = useCases.filter((file) => !callsDatabase(file))
    expect(delegates.filter((file) => !callsDatabase(target(file)))).toEqual([])

    const ports = capture(architecture, /The only ports are (.+?), bound in/)
    expect(names(ports).map((port) => `backend/app/Modules/${port.replace(/\\/g, '/')}.php`)).toEqual(
      backendSources.filter((file) => file.includes('/Contracts/')),
    )

    expect(architecture).toContain('the `User` model is the only Eloquent model')
    expect(directoriesIn('backend/app')).toContain('Models')
    expect(filesIn('backend/app/Models', /\.php$/)).toEqual(['backend/app/Models/User.php'])
  })

  it('describes the one domain exception that renders its own response', () => {
    const described = /`([\w\\]+)` renders its own HTTP response, a (\d+) `([^`]+)` with `(\w+)`, `(\w+)` and `(\w+)`/.exec(architecture)
    expect(described).not.toBeNull()
    const [, name, status, contentType, ...fields] = described!
    const rendering = backendSources.filter((file) => file.includes('/Domain/') && read(file).includes('function render('))

    expect(rendering).toEqual([`backend/app/Modules/${name!.replace(/\\/g, '/')}.php`])
    const source = read(rendering[0]!)
    expect(source).toContain(`], ${status}, ['Content-Type' => '${contentType}'])`)
    expect([...source.matchAll(/'(\w+)' => \$this/g)].map((match) => match[1])).toEqual(fields)
  })

  it('states the upload limit and the routes that the application uses', () => {
    const upload = section(architecture, 'AD-12 ')
    const megabytes = Number(capture(upload, /request body of at most (\d+) MB/))
    const bytes = Number(capture(upload, /at most \d+ MB \(([\d,]+) bytes\)/).replace(/,/g, ''))
    const configured = capture(read('backend/config/backup.php'), /'import_max_bytes' => ([\d* ]+),/)
      .split('*')
      .reduce((product, factor) => product * Number(factor), 1)

    expect(bytes).toBe(configured)
    expect(megabytes * 1024 * 1024).toBe(configured)
    expect(BACKUP_IMPORT_MAX_BYTES).toBe(configured)
    expect(Number(capture(architecture, /backup file in the request body, at most (\d+) MB/))).toBe(megabytes)
    expect(capture(upload, /Nginx allows (\d+) MB/)).toBe(
      capture(read('deploy/nginx/noteflow.conf'), /client_max_body_size (\d+)m;/),
    )

    const routes = read('backend/routes/api.php')
    const documented = [...upload.matchAll(/`(GET|POST) \/api(\/v1\/backup\/[\w/]+)`/g)]
    expect(documented).toHaveLength(3)
    for (const [, method, path] of documented) {
      expect(routes).toContain(`Route::${method!.toLowerCase()}('${path}'`)
    }
  })
})
