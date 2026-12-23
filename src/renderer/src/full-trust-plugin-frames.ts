import type {
  FullTrustFrameHandle,
  FullTrustFrameOptions,
  FullTrustPopupHandle,
  FullTrustPopupOptions,
  FullTrustRendererDisposable,
  FullTrustRendererPluginIdentity
} from './full-trust-plugin-registry'

export interface PluginFrameHost {
  identity: Readonly<FullTrustRendererPluginIdentity>
  assertActive(): void
  trackDisposable(dispose: FullTrustRendererDisposable, label: string, commit: () => void): FullTrustRendererDisposable
}

export async function createUnsandboxedFrame(
  host: PluginFrameHost,
  options: FullTrustFrameOptions
): Promise<FullTrustFrameHandle> {
  host.assertActive()
  const token = createPolicyToken()
  const frameName = `knowbook-full-trust-frame:${host.identity.id}:${token}`
  const popupName = `knowbook-full-trust-popup:${host.identity.id}:${token}`
  const policy = {
    pluginId: host.identity.id,
    revisionHash: host.identity.revisionHash,
    frameName,
    popupName,
    allowedOrigins: resolveFrameOrigins(options.src, options.allowedOrigins),
    allowPopups: options.allowPopups ?? true,
    allowNavigation: options.allowNavigation ?? true,
    allowDownloads: options.allowDownloads ?? true,
    allowPermissions: options.allowPermissions ?? true
  }
  let policyRegistered = false
  try {
    await window.knowbook.registerSystemPluginFramePolicy(policy)
    policyRegistered = true
    host.assertActive()
    const frame = document.createElement('iframe')
    frame.name = frameName
    frame.dataset.fullTrustPlugin = host.identity.id
    frame.dataset.fullTrustPopupName = popupName
    if (options.className) frame.className = options.className
    if (options.title) frame.title = options.title
    if (options.allow) frame.allow = options.allow
    frame.src = options.src
    const dispose = host.trackDisposable(
      async () => {
        frame.remove()
        if (!policyRegistered) return
        policyRegistered = false
        await window.knowbook.removeSystemPluginFramePolicy({
          pluginId: host.identity.id,
          revisionHash: host.identity.revisionHash,
          frameName
        })
      },
      `unsandboxed frame ${frameName}`,
      () => {
        if (options.container) options.container.appendChild(frame)
      }
    )
    return Object.freeze({ frame, frameName, popupName, dispose })
  } catch (error) {
    if (policyRegistered) {
      policyRegistered = false
      await window.knowbook.removeSystemPluginFramePolicy({
        pluginId: host.identity.id,
        revisionHash: host.identity.revisionHash,
        frameName
      }).catch(() => undefined)
    }
    throw error
  }
}

export async function openPrivilegedPopup(
  host: PluginFrameHost,
  options: FullTrustPopupOptions
): Promise<FullTrustPopupHandle> {
  host.assertActive()
  const token = createPolicyToken()
  const frameName = `knowbook-full-trust-frame:${host.identity.id}:${token}`
  const popupName = `knowbook-full-trust-popup:${host.identity.id}:${token}`
  const policy = {
    pluginId: host.identity.id,
    revisionHash: host.identity.revisionHash,
    frameName,
    popupName,
    allowedOrigins: resolveFrameOrigins(options.url, options.allowedOrigins),
    allowPopups: true,
    allowNavigation: true,
    allowDownloads: true,
    allowPermissions: true
  }
  let policyRegistered = false
  let opened: Window | null = null
  try {
    await window.knowbook.registerSystemPluginFramePolicy(policy)
    policyRegistered = true
    host.assertActive()
    const dispose = host.trackDisposable(
      async () => {
        opened?.close()
        opened = null
        if (!policyRegistered) return
        policyRegistered = false
        await window.knowbook.removeSystemPluginFramePolicy({
          pluginId: host.identity.id,
          revisionHash: host.identity.revisionHash,
          frameName
        })
      },
      `privileged popup ${popupName}`,
      () => {
        opened = window.open(options.url, popupName, options.features)
      }
    )
    return Object.freeze({
      get window() { return opened },
      popupName,
      dispose
    })
  } catch (error) {
    if (policyRegistered) {
      policyRegistered = false
      await window.knowbook.removeSystemPluginFramePolicy({
        pluginId: host.identity.id,
        revisionHash: host.identity.revisionHash,
        frameName
      }).catch(() => undefined)
    }
    throw error
  }
}

function resolveFrameOrigins(url: string, declaredOrigins?: string[]): string[] {
  const values = declaredOrigins?.length ? declaredOrigins : [url]
  const origins = values.map((value) => {
    if (value === '*') {
      throw new Error('Full Trust frame origins must be explicit; wildcard origin is not allowed.')
    }
    const parsed = new URL(value, document.baseURI)
    if (parsed.protocol === 'javascript:') {
      throw new Error('Full Trust frame policy cannot register a javascript: origin.')
    }
    return parsed.origin && parsed.origin !== 'null' ? parsed.origin : parsed.protocol
  })
  return [...new Set(['about:', ...origins])]
}

function createPolicyToken(): string {
  if (typeof crypto?.randomUUID !== 'function') {
    throw new Error('Full Trust frame policies require crypto.randomUUID().')
  }
  return crypto.randomUUID()
}
