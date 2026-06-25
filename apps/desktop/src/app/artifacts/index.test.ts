import { describe, expect, it } from 'vitest'

import type { SessionInfo, SessionMessage } from '@/types/hermes'

import { artifactTabCounts, collectArtifactsForSession } from './index'

function makeSession(overrides: Partial<SessionInfo> = {}): SessionInfo {
  return {
    ended_at: null,
    id: 'session-1',
    input_tokens: 0,
    is_active: false,
    last_active: 1000,
    message_count: 1,
    model: null,
    output_tokens: 0,
    preview: null,
    source: null,
    started_at: 1000,
    title: 'Session',
    tool_call_count: 0,
    ...overrides
  }
}

describe('collectArtifactsForSession', () => {
  it('indexes plain https links from assistant text', () => {
    const artifacts = collectArtifactsForSession(makeSession(), [
      {
        content: 'Reference: https://example.com/docs/getting-started',
        role: 'assistant',
        timestamp: 2000
      }
    ])

    expect(artifacts).toHaveLength(1)
    expect(artifacts[0]).toMatchObject({
      href: 'https://example.com/docs/getting-started',
      kind: 'link',
      value: 'https://example.com/docs/getting-started'
    })
  })

  it('indexes http links present in tool JSON payloads', () => {
    const messages: SessionMessage[] = [
      {
        content: JSON.stringify({ source_url: 'https://example.com/changelog/latest' }),
        role: 'tool',
        timestamp: 3000
      }
    ]

    const artifacts = collectArtifactsForSession(makeSession({ id: 'session-2' }), messages)

    expect(artifacts).toHaveLength(1)
    expect(artifacts[0]).toMatchObject({
      href: 'https://example.com/changelog/latest',
      kind: 'link',
      value: 'https://example.com/changelog/latest'
    })
  })

  it('indexes hinted generated video URLs as media artifacts', () => {
    const messages: SessionMessage[] = [
      {
        content: JSON.stringify({ video_url: 'https://cdn.example.com/temporary/result' }),
        role: 'tool',
        timestamp: 3000
      }
    ]

    const artifacts = collectArtifactsForSession(makeSession({ id: 'session-video' }), messages)

    expect(artifacts).toHaveLength(1)
    expect(artifacts[0]).toMatchObject({
      href: 'https://cdn.example.com/temporary/result',
      kind: 'video',
      value: 'https://cdn.example.com/temporary/result'
    })
  })

  it('skips expiring remote image and video URLs from artifacts', () => {
    const expiringImage =
      'https://s3.siliconflow.cn/temporary/None/cat.png?X-Amz-Date=20260624T073930Z&X-Amz-Expires=3600&X-Amz-Signature=abc'

    const expiringVideo =
      'https://cdn.example.com/temporary/video.mp4?Expires=1800&Signature=abc&token=secret'

    const expiringTosVideo =
      'https://ark-content-generation-cn-beijing.tos-cn-beijing.volces.com/temporary/cat.mp4?X-Tos-Date=20260624T073930Z&X-Tos-Expires=3600&X-Tos-Signature=abc'

    const artifacts = collectArtifactsForSession(makeSession({ id: 'session-expiring-media' }), [
      {
        content: JSON.stringify({
          image_url: expiringImage,
          video_url: expiringVideo,
          media_url: expiringTosVideo,
          source_url: 'https://example.com/docs?Expires=1800&Signature=abc'
        }),
        role: 'tool',
        timestamp: 3000
      }
    ])

    expect(artifacts.map(artifact => artifact.value)).toEqual(['https://example.com/docs?Expires=1800&Signature=abc'])
    expect(artifacts[0]?.kind).toBe('link')
  })

  it('keeps gateway-local cached media artifacts', () => {
    const artifacts = collectArtifactsForSession(makeSession({ id: 'session-cached-media' }), [
      {
        content: JSON.stringify({
          image_url: '/opt/data/cache/images/siliconflow_20260624.png',
          video_url: '/opt/data/cache/videos/siliconflow_20260624.mp4'
        }),
        role: 'tool',
        timestamp: 3000
      }
    ])

    expect(artifacts.map(artifact => artifact.kind).sort()).toEqual(['image', 'video'])
  })
})

describe('artifactTabCounts', () => {
  it('counts links as their own visible tab', () => {
    const artifacts = collectArtifactsForSession(makeSession(), [
      {
        content: 'Image: /tmp/lion_720.jpg\nFile: /tmp/report.pdf\nReference: https://example.com/docs',
        role: 'assistant',
        timestamp: 2000
      }
    ])

    expect(artifacts.map(artifact => artifact.kind).sort()).toEqual(['file', 'image', 'link'])
    expect(artifactTabCounts(artifacts)).toEqual({
      file: 1,
      image: 1,
      link: 1,
      video: 0
    })
  })

  it('counts generated videos in the video grid tab', () => {
    const artifacts = collectArtifactsForSession(makeSession(), [
      {
        content: JSON.stringify({ video: '/tmp/puppy.mp4' }),
        role: 'tool',
        timestamp: 2000
      }
    ])

    expect(artifacts.map(artifact => artifact.kind)).toEqual(['video'])
    expect(artifactTabCounts(artifacts)).toEqual({
      file: 0,
      image: 0,
      link: 0,
      video: 1
    })
  })
})
