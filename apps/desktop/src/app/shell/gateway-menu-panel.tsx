import { IconLayoutDashboard } from '@tabler/icons-react'
// import { useState } from 'react'

import { StatusDot } from '@/components/status-dot'
import { Button } from '@/components/ui/button'
import { Tip } from '@/components/ui/tooltip'
import { useI18n } from '@/i18n'
import { Activity, AlertCircle } from '@/lib/icons'
// import { Activity, AlertCircle, Loader2, LogOut } from '@/lib/icons'
import type { RuntimeReadinessResult } from '@/lib/runtime-readiness'
import { cn } from '@/lib/utils'

interface GatewayMenuPanelProps {
  gatewayState: string
  inferenceStatus: RuntimeReadinessResult | null
  onLogout?: () => void
  onOpenSystem: () => void
}

const prettyState = (state: string) => state.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

export function GatewayMenuPanel({ gatewayState, inferenceStatus, onOpenSystem }: GatewayMenuPanelProps) {
  const { t } = useI18n()
  const copy = t.shell.gatewayMenu
  // const [loggingOut, setLoggingOut] = useState(false)
  const gatewayOpen = gatewayState === 'open'
  const gatewayConnecting = gatewayState === 'connecting'
  const inferenceReady = gatewayOpen && inferenceStatus?.ready === true

  const connectionLabel = gatewayOpen
    ? copy.connected
    : gatewayConnecting
      ? copy.connecting
      : prettyState(gatewayState || copy.offline)

  const inferenceLabel = gatewayOpen
    ? inferenceStatus?.ready
      ? copy.inferenceReady
      : inferenceStatus
        ? copy.inferenceNotReady
        : copy.checkingInference
    : copy.disconnected

  // [agentos] BFF 账户退出登录逻辑 — 恢复原版 Hermes 后不再需要
  /*
  const logout = async () => {
    if (loggingOut) {
      return
    }

    setLoggingOut(true)

    try {
      await window.hermesDesktop?.auth?.logout()
      onLogout?.()
    } finally {
      setLoggingOut(false)
    }
  }
  */

  return (
    <div className="text-sm">
      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {inferenceReady ? (
            <Activity className="size-3.5 text-primary" />
          ) : (
            <AlertCircle className={cn('size-3.5', gatewayOpen ? 'text-amber-600' : 'text-destructive')} />
          )}
          <span className="font-medium">{copy.gateway}</span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <StatusDot tone={inferenceReady ? 'good' : gatewayOpen ? 'warn' : 'bad'} />
            {inferenceLabel}
          </span>
        </div>
        <div className="flex items-center">
          <Tip label={copy.openSystem}>
            <Button
              aria-label={copy.openSystem}
              className="text-muted-foreground hover:text-foreground"
              onClick={onOpenSystem}
              size="icon-sm"
              variant="ghost"
            >
              <IconLayoutDashboard />
            </Button>
          </Tip>
        </div>
      </div>

      <div className="border-t border-border/50 px-3 py-2 text-xs text-muted-foreground">
        <div>{copy.connection(connectionLabel)}</div>
      </div>

      {/* [agentos] BFF 账户退出登录 — 恢复原版 Hermes 后不再需要
      <div className="border-t border-border/50 p-2">
        <Button
          className="w-full justify-start text-muted-foreground hover:text-foreground"
          disabled={loggingOut}
          onClick={() => void logout()}
          size="sm"
          variant="ghost"
        >
          {loggingOut ? <Loader2 className="size-3.5 animate-spin" /> : <LogOut className="size-3.5" />}
          {copy.logout}
        </Button>
      </div>
      */}
    </div>
  )
}
