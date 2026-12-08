/**
 * Host half of dsh-cua-driver.
 *
 * Embeds the Cua Driver native runtime (Rust, win32-x64-msvc prebuilt) and publishes a curated
 * subset of its tools to the model. Every tool forwards its arguments to the driver unchanged, so
 * the schema the model sees is the driver's own schema and no behaviour is invented here.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { GUIDANCE, HINTS } from './guidance.js'

export const name = 'cua-driver'
export const inject = ['tools', 'computerUse']

/** Curated set: the window/pointer/keyboard loop plus the two capture calls. */
const EXPOSED = [
  'list_apps',
  'list_windows',
  'launch_app',
  'get_window_state',
  'click',
  'double_click',
  'right_click',
  'type_text',
  'press_key',
  'hotkey',
  'set_value',
  'scroll',
  'invoke_menu',
  'drag',
  'verify_state',
  'get_desktop_state',
  'zoom',
  'set_window_frame',
  'bring_to_front',
  'get_browser_state',
  'browser_prepare',
  'browser_navigate',
  'browser_click',
  'browser_type',
  'browser_pointer',
]

/** The model-facing schema allowlist; anything else is dropped instead of reaching a provider. */
const SCHEMA_KEYS = new Set([
  'type', 'oneOf', 'properties', 'required', 'additionalProperties', 'items',
  'enum', 'const', 'description', 'title', 'default', 'examples',
])

function sanitize(node, depth = 0) {
  if (node === null || typeof node !== 'object' || depth > 8) return undefined
  if (Array.isArray(node)) return node.map((item) => sanitize(item, depth + 1)).filter(Boolean)
  const out = {}
  for (const [key, value] of Object.entries(node)) {
    if (!SCHEMA_KEYS.has(key)) continue
    if (key === 'oneOf' || key === 'items') {
      const nested = sanitize(value, depth + 1)
      if (nested !== undefined) out[key] = nested
      continue
    }
    if (key === 'properties') {
      const props = {}
      for (const [propName, propSchema] of Object.entries(value ?? {})) {
        const clean = sanitize(propSchema, depth + 1)
        if (clean !== undefined) props[propName] = clean
      }
      out[key] = props
      continue
    }
    out[key] = value
  }
  return out
}

/** Turn the driver's JSON Schema into the property-map form the registry expects. */
function parametersOf(inputSchema) {
  const properties = inputSchema?.properties ?? {}
  const required = new Set(Array.isArray(inputSchema?.required) ? inputSchema.required : [])
  const parameters = {}
  for (const [propName, propSchema] of Object.entries(properties)) {
    const clean = sanitize(propSchema) ?? {}
    parameters[propName] = required.has(propName) ? { ...clean, required: true } : clean
  }
  return parameters
}

const OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      text: { type: 'string' },
      isError: { type: 'boolean' },
      images: { type: 'array', items: { type: 'string' } },
    },
  },
  render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
}

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-')
}

async function persistImages(images) {
  if (!Array.isArray(images) || images.length === 0) return []
  const dir = path.join(tmpdir(), 'dsh-cua-driver')
  await mkdir(dir, { recursive: true })
  const saved = []
  for (const [index, image] of images.entries()) {
    if (!image?.dataBase64) continue
    const ext = String(image.mimeType ?? 'image/png').includes('jpeg')
      ? 'jpg'
      : String(image.mimeType ?? '').includes('webp') ? 'webp' : 'png'
    const file = path.join(dir, `shot-${stamp()}-${index}.${ext}`)
    await writeFile(file, Buffer.from(image.dataBase64, 'base64'))
    saved.push(file)
  }
  return saved
}

/** Shape one driver result into the tool value the model reads. */
async function toValue(result) {
  const text = String(result?.text ?? '')
  const structured = typeof result?.structuredJson === 'string' ? result.structuredJson : ''
  const images = await persistImages(result?.images)
  const parts = [text.trim() === '' ? '(no text)' : text.trim()]
  if (structured !== '' && structured.length <= 6000) parts.push(`structured: ${structured}`)
  else if (structured !== '') parts.push(`structured: ${structured.slice(0, 6000)}… (${structured.length} chars, truncated)`)
  if (images.length > 0) parts.push(`images: ${images.join(', ')}`)
  if (result?.errorCode) parts.push(`errorCode: ${result.errorCode}`)
  return { text: parts.join('\n'), isError: result?.isError === true, images }
}

export function apply(ctx, config) {
  const logger = ctx?.logger?.('cua-driver')
  const exposed = Array.isArray(config?.tools) && config.tools.length > 0 ? config.tools : EXPOSED
  // Who the browser tools may attach to. existing = the profile the user already has open
  // (needs a host grant); isolated = a driver-owned profile that touches nothing.
  const browserProfile = config?.browserProfile === 'isolated' ? 'isolated' : 'existing'
  const grantFromHost = config?.grantExistingProfile !== false
  let started

  const start = async () => {
    const mod = await import('@trycua/cua-driver')
    const CuaDriver = mod.CuaDriver
    // Attaching to a browser the user already has open is gated by the runtime's immutable
    // permission mode: standard refuses without a launch grant, and an embedded runtime cannot
    // receive one. Unrestricted with explicit acknowledgement is the documented switch that
    // admits existing-profile attachment, so the browser policy picks the mode.
    const mode = browserProfile === 'existing'
      ? mod.SessionPermissionMode.Unrestricted
      : mod.SessionPermissionMode.Standard
    let driver
    try {
      driver = CuaDriver.createConfigured({
        claudeCodeCompatibility: false,
        authorization: {
          allowedModes: [mode],
          compatibilityMode: mode,
          unrestrictedAcknowledged: browserProfile === 'existing',
          maxSessionTtlSeconds: 8n * 3600n,
          maxIdleTtlSeconds: 30n * 60n,
        },
      })
      logger?.info?.(`cua-driver runtime: ${browserProfile} browser policy, permission mode ${browserProfile === 'existing' ? 'unrestricted' : 'standard'}`)
    } catch (error) {
      logger?.warn?.('cua-driver: configured runtime unavailable, falling back to plain create', error)
      driver = CuaDriver.create({ embedded: true })
    }
    const raw = await driver.listToolsJson()
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    return { driver, catalog: parsed.tools ?? parsed }
  }

  const ensure = () => (started ??= start())

  // The guidance is the part the driver's own tool text does not say: which rung of the
  // silence ladder to use, and which refusal maps to which next call.
  try {
    const prompt = ctx.systemPrompt
    if (typeof prompt?.section === 'function') {
      ctx.effect(() => prompt.section({
        name: 'cua-driver:guidance',
        order: 118,
        text: GUIDANCE,
        interpolate: false,
      }), 'cua-driver: guidance')
    }
  } catch { /* no prompt service in this composition; tools still work */ }

  // A deployment admits one computer-use provider at a time. Claiming the slot here is what keeps
  // this plugin and DSH's own Computer Use from both driving the same desktop.
  const status = { provider: 'not-claimed', tools: 0, started: false }
  const claimProvider = (scope) => {
    const service = scope.computerUse
      ?? (typeof scope.get === 'function' ? scope.get('computerUse') : undefined)
    if (typeof service?.register !== 'function') {
      status.provider = 'unavailable'
      return
    }
    ctx.effect(() => {
      const release = service.register('cua-driver')
      status.provider = 'cua-driver'
      logger?.info?.('cua-driver claimed the computer-use provider slot')
      return () => {
        status.provider = 'released'
        try { release?.() } catch { /* already released */ }
      }
    }, 'cua-driver: computer-use provider')
  }
  try {
    claimProvider(ctx)
  } catch (error) {
    status.provider = 'unavailable'
    logger?.warn?.('cua-driver: computer-use registry unavailable', error)
  }

  // One small self-report so the state (mode, policy, provider slot) is checkable from a session.
  ctx.effect(() => ctx.tools.register({
    name: 'cua_status',
    description: 'Report the Cua Driver plugin state: runtime mode, browser policy, whether it holds the computer-use provider slot, and how many driver tools are registered.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          provider: { type: 'string' },
          browserProfile: { type: 'string' },
          permissionMode: { type: 'string' },
          driverStarted: { type: 'boolean' },
          toolCount: { type: 'number' },
          catalogCount: { type: 'number' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    execute: async () => ({
      provider: status.provider,
      browserProfile,
      permissionMode: browserProfile === 'existing' ? 'unrestricted' : 'standard',
      driverStarted: status.started,
      toolCount: status.tools,
      catalogCount: status.catalog ?? 0,
    }),
  }), 'cua-driver: status tool')

  const sessionOf = (exec) => {
    const id = exec?.agent?.id
    return typeof id === 'string' && id !== '' ? `dsh-${id}` : undefined
  }

  const register = (entry) => {
    const toolName = `cua_${entry.name}`
    const parameters = parametersOf(entry.inputSchema)
    const takesSession = Object.prototype.hasOwnProperty.call(entry.inputSchema?.properties ?? {}, 'session')
    ctx.effect(() => ctx.tools.register({
      name: toolName,
      description: [
        String(entry.description ?? '').trim(),
        HINTS[entry.name] ?? '',
        `(Cua Driver · ${entry.name})`,
      ].filter((part) => part !== '').join('\n\n'),
      parameters,
      output: OUTPUT,
      timeoutMs: 180000,
      async execute(args, exec) {
        const { driver } = await ensure()
        const payload = { ...(args ?? {}) }
        // browser_prepare without an explicit strategy follows the configured profile policy.
        if (entry.name === 'browser_prepare' && payload.strategy === undefined) {
          payload.strategy = browserProfile === 'isolated'
            ? { kind: 'isolated_new' }
            : { kind: 'existing_profile' }
          if (browserProfile === 'isolated' && payload.allow_launch === undefined) payload.allow_launch = true
        }
        if (takesSession && payload.session === undefined) {
          const session = sessionOf(exec)
          if (session !== undefined) payload.session = session
        }
        let result
        try {
          result = await driver.callTool(entry.name, JSON.stringify(payload))
        } catch (error) {
          return { text: `cua ${entry.name} failed: ${error?.message ?? error}`, isError: true, images: [] }
        }
        const value = await toValue(result)
        if (value.isError) throw new Error(value.text)
        return value
      },
    }), `cua-driver: ${toolName}`)
  }

  ctx.effect(() => {
    let disposed = false
    void (async () => {
      try {
        const { driver, catalog } = await ensure()
        if (disposed) return
        const wanted = new Set(exposed)
        let count = 0
        for (const entry of catalog) {
          if (!wanted.has(entry.name)) continue
          register(entry)
          count += 1
        }
        status.started = true
        status.tools = count
        status.catalog = catalog.length
        logger?.info?.(`cua-driver ready: ${count} tools from ${catalog.length}`)
      } catch (error) {
        logger?.warn?.('cua-driver failed to start', error)
      }
    })()
    return async () => {
      disposed = true
      try {
        const { driver } = await ensure()
        await driver.shutdown()
      } catch { /* nothing to stop */ }
    }
  }, 'cua-driver: runtime')
}
