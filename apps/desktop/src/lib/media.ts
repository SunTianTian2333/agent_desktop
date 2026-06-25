import { $connection } from '@/store/session'

export type MediaKind = 'audio' | 'image' | 'video' | 'file'

interface MediaInfo {
  kind: MediaKind
  mime: string
}

const MEDIA_BY_EXT: Record<string, MediaInfo> = {
  avi: { kind: 'video', mime: 'video/x-msvideo' },
  bmp: { kind: 'image', mime: 'image/bmp' },
  flac: { kind: 'audio', mime: 'audio/flac' },
  gif: { kind: 'image', mime: 'image/gif' },
  jpeg: { kind: 'image', mime: 'image/jpeg' },
  jpg: { kind: 'image', mime: 'image/jpeg' },
  m4a: { kind: 'audio', mime: 'audio/mp4' },
  mkv: { kind: 'video', mime: 'video/x-matroska' },
  mov: { kind: 'video', mime: 'video/quicktime' },
  mp3: { kind: 'audio', mime: 'audio/mpeg' },
  mp4: { kind: 'video', mime: 'video/mp4' },
  ogg: { kind: 'audio', mime: 'audio/ogg' },
  opus: { kind: 'audio', mime: 'audio/ogg; codecs=opus' },
  png: { kind: 'image', mime: 'image/png' },
  svg: { kind: 'image', mime: 'image/svg+xml' },
  wav: { kind: 'audio', mime: 'audio/wav' },
  webm: { kind: 'video', mime: 'video/webm' },
  webp: { kind: 'image', mime: 'image/webp' }
}

function mediaInfo(path: string): MediaInfo | undefined {
  const ext = path.split(/[?#]/, 1)[0]?.split('.').pop()?.toLowerCase()

  return ext ? MEDIA_BY_EXT[ext] : undefined
}

export function mediaKind(path: string): MediaKind {
  return mediaInfo(path)?.kind ?? 'file'
}

export function mediaMime(path: string): string {
  return mediaInfo(path)?.mime ?? 'application/octet-stream'
}

export function mediaName(path: string): string {
  try {
    const url = new URL(path)

    return url.pathname.split('/').filter(Boolean).pop() || path
  } catch {
    return path.split(/[\\/]/).filter(Boolean).pop() || path
  }
}

export function mediaMarkdownHref(path: string): string {
  return `#media:${encodeURIComponent(path)}`
}

// Resolve a media path to a URL the shell can open. Remote mode rewrites
// gateway-local paths to an authenticated /api/files/download URL (the file
// lives on the gateway, not this disk); local mode keeps the file:// form.
export function mediaExternalUrl(path: string): string {
  if (/^https?:/i.test(path)) {
    return path
  }

  if (isRemoteGateway()) {
    const conn = $connection.get()

    if (conn?.baseUrl && conn.token) {
      const file = encodeURIComponent(filePathFromMediaPath(path))

      return `${conn.baseUrl}/api/files/download?path=${file}&token=${encodeURIComponent(conn.token)}`
    }
  }

  return /^file:/i.test(path) ? path : `file://${path}`
}

// Custom Electron scheme (registered in electron/main.cjs) that streams a local
// file with Range support. Used for audio/video so playback bypasses the data
// URL size cap and supports seeking. `path` may be a plain path or `file://…`.
export function mediaStreamUrl(path: string): string {
  const filePath = filePathFromMediaPath(path)

  return `hermes-media://stream/${encodeURIComponent(filePath)}`
}

export function remoteMediaStreamUrl(path: string): string {
  const profile = $connection.get()?.profile
  const params = new URLSearchParams()

  if (profile) {
    params.set('profile', profile)
  }

  const suffix = params.toString() ? `?${params.toString()}` : ''

  return `hermes-media://remote/${encodeURIComponent(filePathFromMediaPath(path))}${suffix}`
}

export function remoteMediaPlaybackUrl(path: string): string {
  return remoteMediaStreamUrl(path)
}

export function objectUrlFromDataUrl(dataUrl: string): string {
  if (!/^data:/i.test(dataUrl) || !globalThis.URL?.createObjectURL) {
    return dataUrl
  }

  const match = dataUrl.match(/^data:([^;,]+)?(;base64)?,(.*)$/s)

  if (!match) {
    return dataUrl
  }

  const mimeType = match[1] || 'application/octet-stream'
  const payload = match[3] || ''
  const binary = match[2] ? atob(payload) : decodeURIComponent(payload)
  const bytes = new Uint8Array(binary.length)

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }

  return URL.createObjectURL(new Blob([bytes], { type: mimeType }))
}

export async function remoteMediaInlineSrc(path: string): Promise<string> {
  try {
    return objectUrlFromDataUrl(await gatewayManagedFileDataUrl(path))
  } catch {
    return remoteMediaPlaybackUrl(path)
  }
}

export async function downloadMediaPath(path: string): Promise<void> {
  const name = mediaName(path)

  if (window.hermesDesktop && isRemoteGateway() && !/^https?:/i.test(path)) {
    const dataUrl = await gatewayManagedFileDataUrl(path)
    downloadHref(dataUrl, name)

    return
  }

  downloadHref(mediaExternalUrl(path), name)
}

function downloadHref(href: string, filename: string): void {
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  link.rel = 'noopener noreferrer'
  document.body.append(link)
  link.click()
  link.remove()
}

export function mediaPathFromMarkdownHref(href?: string): string | null {
  if (!href?.startsWith('#media:')) {
    return null
  }

  try {
    return decodeURIComponent(href.slice('#media:'.length))
  } catch {
    return null
  }
}

export function filePathFromMediaPath(path: string): string {
  if (!path.startsWith('file:')) {
    return path
  }

  try {
    return decodeURIComponent(new URL(path).pathname)
  } catch {
    return path.replace(/^file:\/\//, '')
  }
}

// True when this desktop shell is wired to a remote gateway. Local media paths
// then live on the gateway machine, not this disk, so we fetch them over the API.
export function isRemoteGateway(): boolean {
  return $connection.get()?.mode === 'remote'
}

// Fetch a gateway-local image as a data URL via the authenticated REST bridge.
// Used in remote mode where readFileDataUrl (which reads THIS machine's disk)
// can't see files the agent wrote on the gateway. Requires the gateway to
// expose GET /api/media (hermes_cli/web_server.py).
export async function gatewayMediaDataUrl(path: string): Promise<string> {
  const file = filePathFromMediaPath(path)

  const result = await window.hermesDesktop!.api<{ data_url: string }>({
    path: `/api/media?path=${encodeURIComponent(file)}`
  })

  return result.data_url
}

export async function gatewayManagedFileDataUrl(path: string): Promise<string> {
  const file = filePathFromMediaPath(path)

  const result = await window.hermesDesktop!.api<{ data_url: string }>({
    path: `/api/files/read?path=${encodeURIComponent(file)}`
  })

  return result.data_url
}

export async function persistGeneratedMedia(path: string, kind: Extract<MediaKind, 'audio' | 'image' | 'video'>): Promise<string> {
  if (!/^https?:/i.test(path) || !window.hermesDesktop?.persistGeneratedMedia) {
    return path
  }

  const profile = $connection.get()?.profile ?? null
  const result = await window.hermesDesktop.persistGeneratedMedia({ kind, profile, url: path })

  return result.cached && result.path ? result.path : path
}

async function localMediaCachePath(path: string, kind: MediaKind, fetchIfMissing: boolean): Promise<string | null> {
  if (!window.hermesDesktop?.resolveLocalMediaCache || /^https?:/i.test(path)) {
    return null
  }

  const profile = $connection.get()?.profile ?? null
  const result = await window.hermesDesktop.resolveLocalMediaCache({
    fetchIfMissing,
    kind,
    path,
    profile
  })

  return result.cached && result.localPath ? result.localPath : null
}

async function mediaSrcFromLocalPath(localPath: string, kind: MediaKind): Promise<string> {
  if (['audio', 'video'].includes(kind)) {
    return mediaStreamUrl(localPath)
  }

  if (window.hermesDesktop?.readFileDataUrl) {
    return window.hermesDesktop.readFileDataUrl(filePathFromMediaPath(localPath))
  }

  return mediaExternalUrl(localPath)
}

/** Resolve a media path to a renderer-usable src, preferring the desktop's local cache. */
export async function resolveMediaSrc(path: string): Promise<string> {
  if (/^data:/i.test(path)) {
    return path
  }

  const kind = mediaKind(path)

  if (/^https?:/i.test(path) && ['audio', 'image', 'video'].includes(kind)) {
    const persisted = await persistGeneratedMedia(path, kind as 'audio' | 'image' | 'video')

    if (persisted !== path) {
      return resolveMediaSrc(persisted)
    }

    return path
  }

  const localPath = await localMediaCachePath(path, kind, isRemoteGateway())

  if (localPath) {
    return mediaSrcFromLocalPath(localPath, kind)
  }

  if (window.hermesDesktop && isRemoteGateway()) {
    if (['audio', 'video'].includes(kind)) {
      // Stream through the custom protocol — blob/data URLs corrupt large binaries.
      return remoteMediaPlaybackUrl(path)
    }

    try {
      return await gatewayMediaDataUrl(path)
    } catch {
      return gatewayManagedFileDataUrl(path)
    }
  }

  if (window.hermesDesktop && ['audio', 'video'].includes(kind)) {
    return mediaStreamUrl(path)
  }

  if (!window.hermesDesktop?.readFileDataUrl) {
    return mediaExternalUrl(path)
  }

  return window.hermesDesktop.readFileDataUrl(filePathFromMediaPath(path))
}

export function mediaDisplayLabel(path: string): string {
  const escaped = mediaName(path).replace(/[[\]\\]/g, '\\$&')
  const kind = mediaKind(path)

  return `${kind[0].toUpperCase()}${kind.slice(1)}: ${escaped}`
}
