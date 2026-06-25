import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'

import { BrandMark } from '@/components/brand-mark'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { DesktopAuthState } from '@/global'
import { AlertCircle, Loader2, LogIn } from '@/lib/icons'

interface LoginScreenProps {
  initialState: DesktopAuthState | null
  onAuthenticated: (state: DesktopAuthState) => void
}

function loginErrorMessage(err: unknown) {
  const raw = err instanceof Error ? err.message : String(err || '')

  const message = raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .replace(/\s*\([^)]*[A-Za-z][^)]*\)\s*$/g, '')
    .replace(/AgentOS BFF/gi, 'AgentOS 服务')
    .replace(/BFF hosted-gateway/gi, '服务')
    .trim()

  if (!message) {
    return ''
  }

  if (/timed out|timeout/i.test(message)) {
    return '登录超时，请检查网络或服务地址配置。'
  }

  if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ECONNRESET|Failed to fetch|network/i.test(message)) {
    return '无法连接服务，请检查客户端服务地址配置。'
  }

  if (/Desktop auth session is unavailable/i.test(message)) {
    return '桌面登录会话不可用，请重新启动客户端。'
  }

  return /[\u4e00-\u9fff]/.test(message) ? message : '登录失败，请检查账号密码或服务配置。'
}

export function LoginScreen({ initialState, onAuthenticated }: LoginScreenProps) {
  const [username, setUsername] = useState(initialState?.username || '')
  const [password, setPassword] = useState(initialState?.savedPassword || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(() => loginErrorMessage(initialState?.error || ''))

  const canSubmit = useMemo(() => username.trim() && password, [password, username])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()

    if (!canSubmit || busy) {
      return
    }

    const auth = window.hermesDesktop?.auth

    if (!auth) {
      setError('桌面登录桥接不可用。请重新启动客户端。')

      return
    }

    setBusy(true)
    setError('')

    try {
      const next = await auth.login({
        password,
        username: username.trim()
      })

      onAuthenticated(next)
    } catch (err) {
      setError(loginErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex h-screen min-h-0 items-center justify-center bg-background px-5 py-8 text-foreground">
      <section className="grid w-full max-w-[380px] gap-5">
        <div className="flex items-center gap-3">
          <BrandMark className="size-12 rounded-md" />
          <div className="min-w-0">
            <h1 className="text-lg font-semibold leading-6">登录 AgentOS</h1>
          </div>
        </div>

        {error ? (
          <Alert variant="destructive">
            <AlertCircle />
            <AlertTitle>登录失败</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <form className="grid gap-3" onSubmit={submit}>
          <label className="grid gap-1.5 text-xs font-medium">
            <span>用户名</span>
            <Input
              autoComplete="username"
              autoFocus
              disabled={busy}
              onChange={event => setUsername(event.target.value)}
              size="lg"
              value={username}
            />
          </label>

          <label className="grid gap-1.5 text-xs font-medium">
            <span>密码</span>
            <Input
              autoComplete="current-password"
              disabled={busy}
              onChange={event => setPassword(event.target.value)}
              size="lg"
              type="password"
              value={password}
            />
          </label>

          <Button className="mt-1" disabled={!canSubmit || busy} size="lg" type="submit">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <LogIn className="size-4" />}
            登录
          </Button>
        </form>
      </section>
    </main>
  )
}
