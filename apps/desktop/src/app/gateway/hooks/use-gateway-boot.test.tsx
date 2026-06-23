import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $desktopBoot } from '@/store/boot'
import { $gatewayState } from '@/store/session'

import { useGatewayBoot } from './use-gateway-boot'

// End-to-end-ish repro of the "remote VPS → stuck on CONNECTING, no login"
// bug that drives the REAL useGatewayBoot hook + REAL HermesGateway through a
// fake WebSocket we fully control. No Docker / no real port: from the desktop's
// point of view a "remote VPS" is just a WebSocket that opens once and later
// refuses to reopen, so that is exactly (and only) what we fake.
//
// This proves the hook owns the recovery path: it retries a dropped remote
// connection, then returns to login instead of leaving the user on a dead-end
// recovery surface.

type Listener = (ev: unknown) => void

// Minimal WebSocket stand-in implementing only what json-rpc-gateway.connect()
// touches: readyState, add/removeEventListener('open'|'error'|'close'), close().
class FakeWebSocket {
  static OPEN = 1
  static CLOSED = 3
  // Flipped by the test: 'open' = next socket connects; 'fail' = next socket
  // errors (a dead remote). Mirrors a VPS going away after the first connect.
  static mode: 'open' | 'fail' = 'open'
  static queue: Array<'open' | 'fail'> = []
  static instances: FakeWebSocket[] = []

  readyState = 0
  private listeners: Record<string, Set<Listener>> = {}

  constructor(public url: string) {
    FakeWebSocket.instances.push(this)
    const willOpen = (FakeWebSocket.queue.shift() ?? FakeWebSocket.mode) === 'open'
    // Resolve on the next microtask/macrotask so connect()'s promise wiring is
    // in place before open/error fires (matches real async socket handshake).
    setTimeout(() => {
      if (willOpen) {
        this.readyState = FakeWebSocket.OPEN
        this.emit('open', {})
      } else {
        this.readyState = FakeWebSocket.CLOSED
        this.emit('error', {})
      }
    }, 0)
  }

  addEventListener(type: string, fn: Listener) {
    ;(this.listeners[type] ??= new Set()).add(fn)
  }

  removeEventListener(type: string, fn: Listener) {
    this.listeners[type]?.delete(fn)
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED
    this.emit('close', {})
  }

  // Force-drop an open socket, as a sleeping laptop / restarted remote would.
  drop() {
    this.readyState = FakeWebSocket.CLOSED
    this.emit('close', {})
  }

  private emit(type: string, ev: unknown) {
    for (const fn of this.listeners[type] ?? []) {
      fn(ev)
    }
  }
}

function fakeDesktop() {
  const conn = {
    authMode: 'token' as const,
    baseUrl: 'https://vps.example.com',
    mode: 'remote' as const,
    profile: 'default',
    token: 't',
    wsUrl: 'wss://vps.example.com/api/ws?token=t'
  }

  return {
    getConnection: vi.fn(async () => conn),
    getGatewayWsUrl: vi.fn(async () => conn.wsUrl),
    getBootProgress: vi.fn(async () => ({
      error: null,
      fakeMode: false,
      message: '',
      phase: 'init',
      progress: 0,
      running: true,
      timestamp: Date.now()
    })),
    onBootProgress: vi.fn(() => () => undefined),
    onBackendExit: vi.fn(() => () => undefined),
    onPowerResume: vi.fn(() => () => undefined),
    onWindowStateChanged: vi.fn(() => () => undefined),
    touchBackend: vi.fn(async () => undefined),
    profile: { get: vi.fn(async () => ({ profile: 'default' })) }
  }
}

function Harness({ onLoginRequired }: { onLoginRequired?: () => void }) {
  useGatewayBoot({
    handleGatewayEvent: () => undefined,
    onLoginRequired,
    onConnectionReady: () => undefined,
    onGatewayReady: () => undefined,
    refreshHermesConfig: async () => undefined,
    refreshSessions: async () => undefined
  })

  return null
}

const originalWebSocket = globalThis.WebSocket

beforeEach(() => {
  vi.useFakeTimers()
  FakeWebSocket.mode = 'open'
  FakeWebSocket.queue = []
  FakeWebSocket.instances = []
  ;(globalThis as { WebSocket: unknown }).WebSocket = FakeWebSocket
  ;(window as { hermesDesktop?: unknown }).hermesDesktop = fakeDesktop()
  $gatewayState.set('idle')
  $desktopBoot.set({
    error: null,
    fakeMode: false,
    message: '',
    phase: 'init',
    progress: 0,
    running: true,
    timestamp: Date.now(),
    visible: true
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  ;(globalThis as { WebSocket: unknown }).WebSocket = originalWebSocket
  delete (window as { hermesDesktop?: unknown }).hermesDesktop
})

// Let pending microtasks (awaits) AND the queued 0ms socket open/error fire.
async function flushAsync() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1)
  })
}

// Drive the exponential backoff forward by its full cap so the next scheduled
// reconnect attempt actually runs (1s,2s,4s,8s,15s,15s…). Returns after the
// attempt's async work settles.
async function advanceBackoff() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000)
  })
}

describe('useGatewayBoot remote reconnect loop (real hook, fake socket)', () => {
  it('refreshes the remote token URL and retries once before completing boot', async () => {
    const desktop = fakeDesktop()
    let mintCount = 0
    desktop.getGatewayWsUrl = vi.fn(async () => {
      mintCount += 1

      return `wss://vps.example.com/api/ws?token=token-${mintCount}`
    })
    ;(window as { hermesDesktop?: unknown }).hermesDesktop = desktop
    FakeWebSocket.queue = ['fail', 'open']

    render(<Harness />)

    await flushAsync()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    await flushAsync()

    expect($gatewayState.get()).toBe('open')
    expect($desktopBoot.get().error).toBeNull()
    expect(desktop.getGatewayWsUrl).toHaveBeenCalledTimes(2)
    expect(FakeWebSocket.instances.map(socket => socket.url)).toEqual([
      'wss://vps.example.com/api/ws?token=token-1',
      'wss://vps.example.com/api/ws?token=token-2'
    ])
  })

  it('returns to login after initial boot fails three times', async () => {
    // The report's actual path: a fresh launch pointed at an unreachable VPS.
    // startHermes()'s remote branch awaits waitForAgentOS() for 45s before it
    // throws, so the renderer's `await desktop.getConnection()` stays pending
    // that whole window. During it: gatewayState is still 'idle' (connect was
    // never reached) and boot.error is null → connecting=true → the fullscreen
    // CONNECTING overlay, latched, blocking the login fallback.
    let rejectConn: (e: Error) => void = () => undefined
    let connectionAttempts = 0
    const desktop = fakeDesktop()
    desktop.getConnection = vi.fn(() => {
      connectionAttempts += 1

      if (connectionAttempts === 1) {
        return new Promise((_resolve, reject) => {
          rejectConn = reject
        })
      }

      return Promise.reject(new Error('AgentOS backend did not become ready: timeout'))
    })
    ;(window as { hermesDesktop?: unknown }).hermesDesktop = desktop
    const onLoginRequired = vi.fn()

    render(<Harness onLoginRequired={onLoginRequired} />)
    await flushAsync()

    // getConnection is still pending — the dead-VPS wait. No socket was ever
    // created, gatewayState never left idle, boot.error is null.
    expect(FakeWebSocket.instances).toHaveLength(0)
    expect($gatewayState.get()).not.toBe('open')
    expect($desktopBoot.get().error).toBeNull()
    // ^ connecting === true here → fullscreen CONNECTING, no login fallback yet.

    // After the dead-VPS wait gives up, the hook retries, then returns to the
    // login screen instead of setting boot.error and showing BootFailureOverlay.
    await act(async () => {
      rejectConn(new Error('AgentOS backend did not become ready: timeout'))
      await vi.advanceTimersByTimeAsync(6_000)
    })

    expect(desktop.getConnection).toHaveBeenCalledTimes(3)
    expect(onLoginRequired).toHaveBeenCalledTimes(1)
    expect($desktopBoot.get().error).toBeNull()
  })

  it('a remote that drops post-boot retries without setting boot.error before the limit', async () => {
    const onLoginRequired = vi.fn()
    render(<Harness onLoginRequired={onLoginRequired} />)
    await flushAsync()

    // Initial boot connected.
    expect($gatewayState.get()).toBe('open')
    expect($desktopBoot.get().error).toBeNull()
    expect(FakeWebSocket.instances).toHaveLength(1)

    // The remote VPS goes away: drop the live socket, and make every reopen
    // fail from here on.
    FakeWebSocket.mode = 'fail'
    act(() => FakeWebSocket.instances[0].drop())
    await flushAsync()

    // Burn one backoff cycle before the login fallback threshold. The socket is
    // down and the hook is retrying, but boot.error stays null so the old
    // BootFailureOverlay path is not activated.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    await flushAsync()

    expect($gatewayState.get()).not.toBe('open')
    expect(onLoginRequired).not.toHaveBeenCalled()
    expect($desktopBoot.get().error).toBeNull()
    // It is actively retrying, not idle — more sockets were minted.
    expect(FakeWebSocket.instances.length).toBeGreaterThan(1)
  })

  it('returns to login after three failed post-boot reconnects', async () => {
    const onLoginRequired = vi.fn()
    render(<Harness onLoginRequired={onLoginRequired} />)
    await flushAsync()
    expect($desktopBoot.get().error).toBeNull()

    FakeWebSocket.mode = 'fail'
    act(() => FakeWebSocket.instances[0].drop())
    await flushAsync()

    // Walk the backoff past the three reconnect attempts.
    for (let i = 0; i < 8; i += 1) {
      await advanceBackoff()
    }

    expect($gatewayState.get()).not.toBe('open')
    expect(onLoginRequired).toHaveBeenCalledTimes(1)
    expect($desktopBoot.get().error).toBeNull()
  })

  it('a successful reconnect before the third failure keeps boot healthy', async () => {
    const onLoginRequired = vi.fn()
    render(<Harness onLoginRequired={onLoginRequired} />)
    await flushAsync()

    FakeWebSocket.mode = 'fail'
    act(() => FakeWebSocket.instances[0].drop())
    await flushAsync()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    await flushAsync()

    // The remote comes back: next reconnect attempt opens.
    FakeWebSocket.mode = 'open'
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })
    await flushAsync()

    expect($gatewayState.get()).toBe('open')
    expect(onLoginRequired).not.toHaveBeenCalled()
    expect($desktopBoot.get().error).toBeNull()
  })
})
