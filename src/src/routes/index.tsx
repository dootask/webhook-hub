import { useCallback, useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { Bell, Plus } from 'lucide-react'
import { ConnectorDrawer } from '#/components/ConnectorDrawer'
import { ConnectorsTab } from '#/components/ConnectorsTab'
import { DeliveriesTab } from '#/components/DeliveriesTab'
import { DeliveryDetailDrawer } from '#/components/DeliveryDetailDrawer'
import { OverviewTab } from '#/components/OverviewTab'
import { RuleEditorDrawer } from '#/components/RuleEditorDrawer'
import { SettingsDrawer } from '#/components/SettingsDrawer'
import { SimulatorModal } from '#/components/SimulatorModal'
import { apiRequest } from '#/lib/api-client'
import { showToast, useDooTask } from '#/lib/dootask'
import { useI18n } from '#/lib/i18n'
import type {
  AlertSettings,
  AuthUser,
  ConnectorDto,
  DeliveryRecord,
  OverviewStats,
  ProviderType,
  RoutingRuleRecord,
  UserLite,
} from '#/lib/types'

export const Route = createFileRoute('/')({
  component: WebhookHubApp,
})

type MainTab = 'overview' | 'connectors' | 'logs'

function WebhookHubApp() {
  const { t } = useI18n()
  const { status: hostStatus } = useDooTask()

  const [activeTab, setActiveTab] = useState<MainTab>('overview')
  const [me, setMe] = useState<AuthUser | null>(null)
  const [settings, setSettings] = useState<AlertSettings | null>(null)
  const [overview, setOverview] = useState<OverviewStats | null>(null)
  const [connectors, setConnectors] = useState<Array<ConnectorDto>>([])
  const [deliveries, setDeliveries] = useState<Array<DeliveryRecord>>([])
  const [deliveriesTotal, setDeliveriesTotal] = useState(0)
  const [userMap, setUserMap] = useState<Record<number, UserLite>>({})
  const [loading, setLoading] = useState(true)

  // Logs filters
  const [logConnectorId, setLogConnectorId] = useState('all')
  const [logStatus, setLogStatus] = useState('all')
  const [logQuery, setLogQuery] = useState('')

  // Drawers & modals
  const [connectorDrawerOpen, setConnectorDrawerOpen] = useState(false)
  const [editingConnectorId, setEditingConnectorId] = useState<string | null>(
    null,
  )
  const [presetProvider, setPresetProvider] = useState<
    ProviderType | undefined
  >(undefined)
  const [ruleEditorState, setRuleEditorState] = useState<{
    open: boolean
    connector: ConnectorDto | null
    rule: RoutingRuleRecord | null
  }>({ open: false, connector: null, rule: null })
  const [simulatorConnector, setSimulatorConnector] =
    useState<ConnectorDto | null>(null)
  const [selectedDelivery, setSelectedDelivery] =
    useState<DeliveryRecord | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const isAdmin = Boolean(me?.isAdmin)

  const fetchDeliveries = useCallback(
    async (opts?: { connectorId?: string; status?: string; q?: string }) => {
      const cid = opts?.connectorId ?? logConnectorId
      const st = opts?.status ?? logStatus
      const q = opts?.q ?? logQuery
      const params = new URLSearchParams()
      if (cid && cid !== 'all') params.set('connectorId', cid)
      if (st && st !== 'all') params.set('status', st)
      if (q.trim()) params.set('q', q.trim())
      params.set('limit', '50')

      const res = await apiRequest<{
        items: Array<DeliveryRecord>
        total: number
      }>(`/deliveries?${params.toString()}`)
      setDeliveries(res.items ?? [])
      setDeliveriesTotal(res.total ?? 0)
    },
    [logConnectorId, logStatus, logQuery],
  )

  const refreshAll = useCallback(async () => {
    setLoading(true)
    try {
      const [meRes, ovRes, connRes] = await Promise.all([
        apiRequest<{ user: AuthUser; settings: AlertSettings }>('/me'),
        apiRequest<OverviewStats>('/overview'),
        apiRequest<{ items: Array<ConnectorDto> }>('/connectors'),
      ])
      setMe(meRes.user)
      setSettings(meRes.settings)
      setOverview(ovRes)
      setConnectors(connRes.items ?? [])

      const uids = Array.from(
        new Set([
          ...connRes.items.map((c) => c.ownerUserId),
          ...meRes.settings.alertAdminUserIds,
        ]),
      ).filter((id) => id > 0)
      if (uids.length > 0) {
        apiRequest<{ users: Record<number, UserLite> }>('/users/resolve', {
          method: 'POST',
          json: { userIds: uids },
        })
          .then((r) => setUserMap((prev) => ({ ...prev, ...r.users })))
          .catch(() => {})
      }

      await fetchDeliveries()
    } catch (e) {
      await showToast('error', (e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [fetchDeliveries])

  // Wait for host handshake before first authenticated fetch
  useEffect(() => {
    if (hostStatus === 'loading') return
    void refreshAll()
  }, [hostStatus, refreshAll])

  // Deep-link support: ?tab=logs&deliveryId=dlv_xxx（消费后立即清理 tab/deliveryId，保留 theme/lang）
  useEffect(() => {
    if (hostStatus === 'loading') return
    const url = new URL(window.location.href)
    const tab = url.searchParams.get('tab')
    const deliveryId = url.searchParams.get('deliveryId')
    if (!tab && !deliveryId) return

    if (tab === 'logs' || tab === 'connectors' || tab === 'overview') {
      setActiveTab(tab)
    }
    if (deliveryId) {
      setActiveTab('logs')
      apiRequest<{ item: DeliveryRecord }>(`/deliveries/${deliveryId}`)
        .then((res) => setSelectedDelivery(res.item))
        .catch(() => {})
    }

    url.searchParams.delete('tab')
    url.searchParams.delete('deliveryId')
    const nextSearch = url.searchParams.toString()
    const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`
    window.history.replaceState(null, '', nextUrl)
  }, [hostStatus])

  async function handleToggleConnector(c: ConnectorDto, nextEnabled: boolean) {
    try {
      await apiRequest(`/connectors/${c.id}/toggle`, {
        method: 'POST',
        json: { enabled: nextEnabled },
      })
      await showToast('success', nextEnabled ? t('enabled') : t('disabled'))
      void refreshAll()
    } catch (e) {
      await showToast('error', (e as Error).message)
    }
  }

  function handleFilterChange(next: {
    connectorId?: string
    status?: string
    query?: string
  }) {
    const cid = next.connectorId ?? logConnectorId
    const st = next.status ?? logStatus
    const q = next.query ?? logQuery
    if (next.connectorId !== undefined) setLogConnectorId(next.connectorId)
    if (next.status !== undefined) setLogStatus(next.status)
    if (next.query !== undefined) setLogQuery(next.query)
    void fetchDeliveries({ connectorId: cid, status: st, q })
  }

  return (
    <div className="flex h-full flex-col bg-transparent">
      {/* 顶栏与胶囊同一条中线 */}
      <header className="wh-app-header">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <h1 className="truncate text-lg font-semibold text-foreground md:text-xl">
            {t('appTitle')}
          </h1>
          {me && (
            <span className="hidden shrink-0 rounded-full bg-fill px-2.5 py-0.5 text-[11px] font-medium text-text-2 sm:inline-flex">
              {isAdmin ? t('adminBadge') : t('readOnlyBadge')}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="wh-btn wh-btn-secondary wh-btn-icon"
                title={t('settings')}
              >
                <Bell className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingConnectorId(null)
                  setPresetProvider(undefined)
                  setConnectorDrawerOpen(true)
                }}
                className="wh-btn wh-btn-primary"
              >
                <Plus className="h-4 w-4" />
                <span className="sm:hidden">{t('newConnectorShort')}</span>
                <span className="hidden sm:inline">{t('newConnector')}</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* 分段导航栏（窄屏可横滑不裁切） */}
      <div className="shrink-0 px-4 pb-3 md:px-6">
        <div className="wh-no-scrollbar inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-xl bg-fill p-1">
          {(
            [
              ['overview', t('tabOverview')],
              ['connectors', `${t('tabConnectors')} (${connectors.length})`],
              ['logs', t('tabLogs')],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors md:text-sm ${
                activeTab === key
                  ? 'bg-segment text-foreground'
                  : 'text-text-2'
              }`}
              style={
                activeTab === key
                  ? { boxShadow: 'var(--segment-shadow)' }
                  : undefined
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 主滚动区 */}
      <main className="wh-safe-bottom min-h-0 flex-1 overflow-y-auto px-4 md:px-6">
        {activeTab === 'overview' && (
          <OverviewTab
            stats={overview}
            recentDeliveries={deliveries}
            loading={loading}
            onSelectDelivery={(d) => setSelectedDelivery(d)}
            onJumpToLogs={() => setActiveTab('logs')}
            onRefresh={() => void refreshAll()}
          />
        )}

        {activeTab === 'connectors' && (
          <ConnectorsTab
            connectors={connectors}
            userMap={userMap}
            isAdmin={isAdmin}
            loading={loading}
            onCreateNew={(preset) => {
              setEditingConnectorId(null)
              setPresetProvider(preset)
              setConnectorDrawerOpen(true)
            }}
            onOpenConnector={(c) => {
              setEditingConnectorId(c.id)
              setPresetProvider(undefined)
              setConnectorDrawerOpen(true)
            }}
            onOpenSimulator={(c) => setSimulatorConnector(c)}
            onToggleConnector={handleToggleConnector}
          />
        )}

        {activeTab === 'logs' && (
          <DeliveriesTab
            deliveries={deliveries}
            total={deliveriesTotal}
            connectors={connectors}
            isAdmin={isAdmin}
            loading={loading}
            connectorId={logConnectorId}
            status={logStatus}
            query={logQuery}
            onFilterChange={handleFilterChange}
            onSelectDelivery={(d) => setSelectedDelivery(d)}
            onRefresh={() => void fetchDeliveries()}
          />
        )}
      </main>

      {/* 连接器配置/新建抽屉 */}
      <ConnectorDrawer
        open={connectorDrawerOpen}
        onClose={() => setConnectorDrawerOpen(false)}
        connectorId={editingConnectorId}
        presetProvider={presetProvider}
        isAdmin={isAdmin}
        onSaved={() => void refreshAll()}
        onDeleted={() => void refreshAll()}
        onOpenRuleEditor={(c, rule) =>
          setRuleEditorState({ open: true, connector: c, rule })
        }
        onOpenSimulator={(c) => setSimulatorConnector(c)}
      />

      {/* 路由规则编辑抽屉（叠加在连接器抽屉之上） */}
      <RuleEditorDrawer
        open={ruleEditorState.open}
        onClose={() =>
          setRuleEditorState({ open: false, connector: null, rule: null })
        }
        connector={ruleEditorState.connector}
        rule={ruleEditorState.rule}
        userMap={userMap}
        onSaved={() => {
          void refreshAll()
          if (editingConnectorId) {
            // Re-trigger detail refresh by toggling id
            const id = editingConnectorId
            setEditingConnectorId(null)
            setTimeout(() => setEditingConnectorId(id), 0)
          }
        }}
      />

      {/* 签名测试模拟器弹窗 */}
      <SimulatorModal
        open={Boolean(simulatorConnector)}
        onClose={() => setSimulatorConnector(null)}
        connector={simulatorConnector}
        onSimulated={() => void refreshAll()}
      />

      {/* 投递日志详情抽屉 */}
      <DeliveryDetailDrawer
        delivery={selectedDelivery}
        isAdmin={isAdmin}
        onClose={() => setSelectedDelivery(null)}
        onReplayed={(next) => {
          setSelectedDelivery(next)
          void refreshAll()
        }}
      />

      {/* 管理员告警与机器人设置抽屉 */}
      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        userMap={userMap}
        onSaved={(next) => setSettings(next)}
      />
    </div>
  )
}
