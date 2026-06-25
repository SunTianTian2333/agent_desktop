import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $connection } from '@/store/session'

import {
  downloadMediaPath,
  filePathFromMediaPath,
  gatewayManagedFileDataUrl,
  gatewayMediaDataUrl,
  isRemoteGateway,
  mediaExternalUrl,
  persistGeneratedMedia,
  remoteMediaInlineSrc,
  remoteMediaPlaybackUrl,
  remoteMediaStreamUrl,
  resolveMediaSrc
} from './media'

describe('isRemoteGateway', () => {
  afterEach(() => {
    $connection.set(null)
  })

  it('is false with no connection', () => {
    $connection.set(null)
    expect(isRemoteGateway()).toBe(false)
  })

  it('is false in local mode', () => {
    $connection.set({ mode: 'local' } as never)
    expect(isRemoteGateway()).toBe(false)
  })

  it('is true in remote mode', () => {
    $connection.set({ mode: 'remote' } as never)
    expect(isRemoteGateway()).toBe(true)
  })
})

describe('filePathFromMediaPath', () => {
  it('passes through a plain path', () => {
    expect(filePathFromMediaPath('/home/u/.hermes/images/a.png')).toBe('/home/u/.hermes/images/a.png')
  })

  it('decodes a file:// URL with encoded characters', () => {
    expect(filePathFromMediaPath('file:///tmp/a%20b.png')).toBe('/tmp/a b.png')
  })
})

describe('mediaExternalUrl', () => {
  afterEach(() => {
    $connection.set(null)
  })

  it('passes through http(s) URLs untouched', () => {
    $connection.set({ mode: 'remote', baseUrl: 'https://gw', token: 't' } as never)
    expect(mediaExternalUrl('https://example.com/a.png')).toBe('https://example.com/a.png')
  })

  it('keeps file:// form in local mode', () => {
    $connection.set({ mode: 'local' } as never)
    expect(mediaExternalUrl('/tmp/a.png')).toBe('file:///tmp/a.png')
    expect(mediaExternalUrl('file:///tmp/a.png')).toBe('file:///tmp/a.png')
  })

  it('rewrites gateway-local paths to an authenticated download URL', () => {
    $connection.set({ mode: 'remote', baseUrl: 'https://gw', token: 's e/cret' } as never)
    expect(mediaExternalUrl('file:///tmp/a b.png')).toBe(
      'https://gw/api/files/download?path=%2Ftmp%2Fa%20b.png&token=s%20e%2Fcret'
    )
    expect(mediaExternalUrl('/tmp/a b.png')).toBe(
      'https://gw/api/files/download?path=%2Ftmp%2Fa%20b.png&token=s%20e%2Fcret'
    )
  })

  it('falls back to file:// when remote connection lacks a token', () => {
    $connection.set({ mode: 'remote', baseUrl: 'https://gw' } as never)
    expect(mediaExternalUrl('/tmp/a.png')).toBe('file:///tmp/a.png')
  })
})

describe('gatewayMediaDataUrl', () => {
  const api = vi.fn(async () => ({ data_url: 'data:image/png;base64,ZHVtbXk=' }))

  beforeEach(() => {
    api.mockClear()
    vi.stubGlobal('window', { hermesDesktop: { api } })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('requests the encoded gateway path and returns the data URL', async () => {
    const url = await gatewayMediaDataUrl('/home/u/.hermes/images/a b.png')

    expect(url).toBe('data:image/png;base64,ZHVtbXk=')
    expect(api).toHaveBeenCalledWith({
      path: '/api/media?path=%2Fhome%2Fu%2F.hermes%2Fimages%2Fa%20b.png'
    })
  })
})

describe('gatewayManagedFileDataUrl', () => {
  const api = vi.fn(async () => ({ data_url: 'data:image/png;base64,Y2FjaGU=' }))

  beforeEach(() => {
    api.mockClear()
    vi.stubGlobal('window', { hermesDesktop: { api } })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reads an arbitrary managed remote file as a data URL', async () => {
    const url = await gatewayManagedFileDataUrl('/home/u/.hermes/cache/images/a b.png')

    expect(url).toBe('data:image/png;base64,Y2FjaGU=')
    expect(api).toHaveBeenCalledWith({
      path: '/api/files/read?path=%2Fhome%2Fu%2F.hermes%2Fcache%2Fimages%2Fa%20b.png'
    })
  })
})

describe('remoteMediaStreamUrl', () => {
  afterEach(() => {
    $connection.set(null)
  })

  it('builds a remote media protocol URL for the gateway file path', () => {
    $connection.set({ mode: 'remote' } as never)
    expect(remoteMediaStreamUrl('/home/u/.hermes/cache/videos/cat.mp4')).toBe(
      'hermes-media://remote/%2Fhome%2Fu%2F.hermes%2Fcache%2Fvideos%2Fcat.mp4'
    )
  })

  it('preserves the active profile for global remote routing', () => {
    $connection.set({ mode: 'remote', profile: 'work' } as never)
    expect(remoteMediaStreamUrl('/home/u/cat.webm')).toBe('hermes-media://remote/%2Fhome%2Fu%2Fcat.webm?profile=work')
  })
})

describe('remoteMediaPlaybackUrl', () => {
  afterEach(() => {
    $connection.set(null)
  })

  it('uses the Electron remote media protocol when a remote token is available', () => {
    $connection.set({ baseUrl: 'https://gw', mode: 'remote', token: 'sek ret' } as never)

    expect(remoteMediaPlaybackUrl('/opt/data/cache/videos/kitten playing.mp4')).toBe(
      'hermes-media://remote/%2Fopt%2Fdata%2Fcache%2Fvideos%2Fkitten%20playing.mp4'
    )
  })

  it('uses the Electron remote media protocol without a token', () => {
    $connection.set({ baseUrl: 'https://gw', mode: 'remote', token: '' } as never)

    expect(remoteMediaPlaybackUrl('/opt/data/cache/videos/kitten.mp4')).toBe(
      'hermes-media://remote/%2Fopt%2Fdata%2Fcache%2Fvideos%2Fkitten.mp4'
    )
  })
})

describe('remoteMediaInlineSrc', () => {
  const api = vi.fn(async () => ({ data_url: 'data:video/mp4;base64,AAAA' }))

  beforeEach(() => {
    api.mockClear()
    $connection.set({ mode: 'remote', profile: 'work' } as never)
    vi.stubGlobal('window', { hermesDesktop: { api } })
  })

  afterEach(() => {
    $connection.set(null)
    vi.unstubAllGlobals()
  })

  it('loads remote gateway videos as blob URLs before using the stream protocol', async () => {
    const src = await remoteMediaInlineSrc('/opt/data/cache/videos/cat.mp4')

    expect(src).toMatch(/^blob:/)
    expect(api).toHaveBeenCalledWith({
      path: '/api/files/read?path=%2Fopt%2Fdata%2Fcache%2Fvideos%2Fcat.mp4'
    })
    URL.revokeObjectURL(src)
  })

  it('falls back to the remote media protocol when the managed read fails', async () => {
    api.mockRejectedValueOnce(new Error('too large'))

    await expect(remoteMediaInlineSrc('/opt/data/cache/videos/cat.mp4')).resolves.toBe(
      'hermes-media://remote/%2Fopt%2Fdata%2Fcache%2Fvideos%2Fcat.mp4?profile=work'
    )
  })
})

describe('downloadMediaPath', () => {
  const api = vi.fn(async () => ({ data_url: 'data:video/mp4;base64,AAAA' }))
  const click = vi.fn()

  beforeEach(() => {
    api.mockClear()
    click.mockClear()
    $connection.set({ mode: 'remote' } as never)
    vi.stubGlobal('window', { hermesDesktop: { api } })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(click)
  })

  afterEach(() => {
    $connection.set(null)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('downloads remote gateway media through the authenticated file read bridge', async () => {
    await downloadMediaPath('/opt/data/cache/videos/cat.mp4')

    expect(api).toHaveBeenCalledWith({
      path: '/api/files/read?path=%2Fopt%2Fdata%2Fcache%2Fvideos%2Fcat.mp4'
    })
    expect(click).toHaveBeenCalled()
  })
})

describe('persistGeneratedMedia', () => {
  const persist = vi.fn(async () => ({
    cached: true,
    localPath: '/Users/me/Library/Application Support/agentos-desktop/generated-media/videos/cat.mp4',
    path: '/home/u/.hermes/cache/videos/cat.mp4'
  }))

  beforeEach(() => {
    persist.mockClear()
    $connection.set({ mode: 'remote', profile: 'work' } as never)
    vi.stubGlobal('window', { hermesDesktop: { persistGeneratedMedia: persist } })
  })

  afterEach(() => {
    $connection.set(null)
    vi.unstubAllGlobals()
  })

  it('asks Electron to cache HTTP generated media on the remote gateway', async () => {
    await expect(persistGeneratedMedia('https://cdn.example/cat.mp4', 'video')).resolves.toBe(
      '/home/u/.hermes/cache/videos/cat.mp4'
    )
    expect(persist).toHaveBeenCalledWith({ kind: 'video', profile: 'work', url: 'https://cdn.example/cat.mp4' })
  })

  it('leaves existing gateway paths untouched', async () => {
    await expect(persistGeneratedMedia('/home/u/.hermes/cache/images/cat.png', 'image')).resolves.toBe(
      '/home/u/.hermes/cache/images/cat.png'
    )
    expect(persist).not.toHaveBeenCalled()
  })
})

describe('resolveMediaSrc', () => {
  const resolveLocalMediaCache = vi.fn(
    async (): Promise<{ cached: boolean; localPath: null | string }> => ({ cached: false, localPath: null })
  )
  const api = vi.fn(async () => ({ data_url: 'data:image/png;base64,ZHVtbXk=' }))

  beforeEach(() => {
    resolveLocalMediaCache.mockReset()
    api.mockClear()
    $connection.set({ mode: 'remote', profile: 'work' } as never)
    vi.stubGlobal('window', {
      hermesDesktop: {
        api,
        resolveLocalMediaCache
      }
    })
  })

  afterEach(() => {
    $connection.set(null)
    vi.unstubAllGlobals()
  })

  it('prefers a local cache hit over the remote gateway read', async () => {
    resolveLocalMediaCache.mockResolvedValueOnce({
      cached: true,
      localPath: '/Users/me/Library/Application Support/agentos-desktop/generated-media/videos/cat.mp4'
    })

    await expect(resolveMediaSrc('/opt/data/cache/videos/cat.mp4')).resolves.toBe(
      'hermes-media://stream/%2FUsers%2Fme%2FLibrary%2FApplication%20Support%2Fagentos-desktop%2Fgenerated-media%2Fvideos%2Fcat.mp4'
    )
    expect(resolveLocalMediaCache).toHaveBeenCalledWith({
      fetchIfMissing: true,
      kind: 'video',
      path: '/opt/data/cache/videos/cat.mp4',
      profile: 'work'
    })
    expect(api).not.toHaveBeenCalled()
  })

  it('falls back to the remote gateway when no local cache exists', async () => {
    resolveLocalMediaCache.mockResolvedValueOnce({ cached: false, localPath: null })

    await expect(resolveMediaSrc('/opt/data/cache/images/cat.png')).resolves.toBe('data:image/png;base64,ZHVtbXk=')
    expect(api).toHaveBeenCalledWith({
      path: '/api/media?path=%2Fopt%2Fdata%2Fcache%2Fimages%2Fcat.png'
    })
  })

  it('streams remote gateway videos through the custom protocol instead of blob URLs', async () => {
    resolveLocalMediaCache.mockResolvedValueOnce({ cached: false, localPath: null })

    await expect(resolveMediaSrc('/opt/data/kitten_playing.mp4')).resolves.toBe(
      'hermes-media://remote/%2Fopt%2Fdata%2Fkitten_playing.mp4?profile=work'
    )
    expect(api).not.toHaveBeenCalled()
  })
})
