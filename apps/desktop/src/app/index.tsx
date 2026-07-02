// import { useEffect, useState } from 'react'
//
// import { LoginScreen } from '@/components/login-screen'
// import { PageLoader } from '@/components/page-loader'
// import type { DesktopAuthState } from '@/global'

import { DesktopController } from './desktop-controller'

// [agentos] 恢复原版 Hermes：跳过 BFF 账号登录门禁，直接进入桌面。
// 原 fork 逻辑见下方注释块，需要恢复账户系统时可取消注释。
export default function App() {
  return <DesktopController />
}

/*
export default function App() {
  const [authState, setAuthState] = useState<DesktopAuthState | null>(null)
  const [checking, setChecking] = useState(true)

  useEffect(() => {
    let cancelled = false
    const auth = window.hermesDesktop?.auth

    if (!auth) {
      setAuthState({
        authenticated: false,
        bffUrl: 'http://192.168.1.101:5001',
        error: '桌面登录桥接不可用。请重新启动客户端。',
        hasSavedCredentials: false,
        username: ''
      })
      setChecking(false)

      return () => {
        cancelled = true
      }
    }

    auth
      .getStatus()
      .then(state => {
        if (!cancelled) {
          setAuthState(state)
        }
      })
      .catch(error => {
        if (!cancelled) {
          setAuthState({
            authenticated: false,
            bffUrl: 'http://192.168.1.101:5001',
            error: error instanceof Error ? error.message : String(error),
            hasSavedCredentials: false,
            username: ''
          })
        }
      })
      .finally(() => {
        if (!cancelled) {
          setChecking(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [])

  if (checking) {
    return <PageLoader label="正在登录 AgentOS…" />
  }

  if (!authState?.authenticated) {
    return <LoginScreen initialState={authState} onAuthenticated={setAuthState} />
  }

  return <DesktopController onLogout={() => void window.hermesDesktop?.auth?.getStatus().then(setAuthState)} />
}
*/
