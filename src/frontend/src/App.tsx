import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell, Plus, Webhook } from 'lucide-react'
import { ConnectorDrawer } from '#/components/ConnectorDrawer'
import { ConnectorsTab } from '#/components/ConnectorsTab'
import { DeliveriesTab } from '#/components/DeliveriesTab'
import { DeliveryDetailDrawer } from '#/components/DeliveryDetailDrawer'
import { OverviewTab } from '#/components/OverviewTab'
import { RuleEditorDrawer } from '#/components/RuleEditorDrawer'
import { SettingsDrawer } from '#/components/SettingsDrawer'
import { SimulatorModal } from '#/components/SimulatorModal'
import { apiRequest } from '#/lib/api-client'
import { fetchDooTaskUsersSafe, showToast, useDooTask } from '#/lib/dootask'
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

type MainTab = 'overview' | 'connectors' | 'logs'

export function WebhookHubApp() {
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
  const [initialLoading, setInitialLoading] = useState(true)
  const hasLoadedRef = useRef(false)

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
    // SWR: only show skeleton on very first load, zero skeleton flash on refreshes or tab switches
    if (!hasLoadedRef.current) {
      setInitialLoading(true)
    }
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
        void Promise.all([
          apiRequest<{ users: Record<number, UserLite> }>('/users/resolve', {
            method: 'POST',
            json: { userIds: uids },
          })
            .then((r) => r.users ?? {})
            .catch(() => ({}) as Record<number, UserLite>),
          fetchDooTaskUsersSafe(uids),
        ]).then(([apiUsers, hostUsers]) => {
          const merged: Record<number, UserLite> = {}
          for (const uid of uids) {
            const apiU = apiUsers[uid]
            const hostU = hostUsers[uid]
            if (apiU || hostU) {
              merged[uid] = {
                userid: uid,
                nickname: hostU?.nickname || apiU?.nickname || `用户#${uid}`,
                email: hostU?.email || apiU?.email,
                avatar: hostU?.avatar || apiU?.avatar,
              }
            }
          }
          if (Object.keys(merged).length > 0) {
            setUserMap((prev) => ({ ...prev, ...merged }))
          }
        })
      }

      await fetchDeliveries()
      hasLoadedRef.current = true
    } catch (e) {
      await showToast('error', (e as Error).message)
    } finally {
      setInitialLoading(false)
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

  const navTabs = [
    { key: 'overview' as const, label: t('tabOverview'), count: 0 },
    {
      key: 'connectors' as const,
      label: t('tabConnectors'),
      count: connectors.length,
    },
    { key: 'logs' as const, label: t('tabLogs'), count: 0 },
  ]

  return (
    <div className="flex h-full flex-col overflow-x-hidden bg-transparent">
      {/* 通透无边框沉浸式顶栏：桌面端品牌 + 分段页签 + 操作按钮单行对齐宿主胶囊 */}
      <header className="wh-app-header bg-transparent">
        <div className="flex min-w-0 items-center gap-2">
          <div className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Webhook className="h-4 w-4" />
          </div>
          <h1 className="truncate text-[15px] font-semibold tracking-tight text-foreground">
            {t('appTitleShort')}
          </h1>
        </div>

        {/* 桌面端一级页签（统一分段胶囊轨） */}
        <nav className="ml-3 hidden items-center gap-0.5 rounded-xl border border-border/40 bg-muted/80 p-0.5 md:inline-flex">
          {navTabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex h-[28px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 text-[13px] font-medium transition-all duration-150 ${
                activeTab === tab.key
                  ? 'bg-segment font-semibold text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span>{tab.label}</span>
              {tab.count > 0 && (
                <span className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-fill px-1 text-[11px] font-semibold leading-none tabular-nums text-text-2">
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="flex-1" />

        <div className="flex shrink-0 items-center gap-2">
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="wh-hover-fill inline-flex h-[var(--capsule-height,30px)] w-[var(--capsule-height,30px)] shrink-0 items-center justify-center rounded-full bg-fill-button text-foreground transition-colors md:h-8 md:w-8"
                title={t('settings')}
                aria-label={t('settings')}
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
                className="wh-btn-primary inline-flex h-[var(--capsule-height,30px)] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium transition-colors md:h-8"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span className="sm:hidden">{t('newConnectorShort')}</span>
                <span className="hidden sm:inline">{t('newConnector')}</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* 移动端一级页签行（通透无底色、紧凑分段胶囊轨） */}
      <div className="shrink-0 bg-transparent px-4 pt-0 pb-3 md:hidden">
        <div className="flex w-full items-center gap-0.5 rounded-xl border border-border/40 bg-muted/80 p-0.5">
          {navTabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex h-[28px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-2 text-[13px] font-medium transition-all duration-150 ${
                activeTab === tab.key
                  ? 'bg-segment font-semibold text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <span className="truncate">{tab.label}</span>
              {tab.count > 0 && (
                <span className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-fill px-1 text-[11px] font-semibold leading-none tabular-nums text-text-2">
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* 主滚动区：移动端 pt-0 承接页签栏 12px 下边距，桌面端 md:pt-4 与顶栏底边保持 16px 间距 */}
      <main className="wh-safe-bottom min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pt-0 md:px-6 md:pt-4">
        {activeTab === 'overview' && (
          <OverviewTab
            stats={overview}
            recentDeliveries={deliveries}
            loading={initialLoading && !overview}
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
            loading={initialLoading && connectors.length === 0}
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
            loading={initialLoading && deliveries.length === 0}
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
          setRuleEditorState((prev) => ({ ...prev, open: false }))
        }
        connector={ruleEditorState.connector}
        rule={ruleEditorState.rule}
        userMap={userMap}
        onSaved={() => {
          void refreshAll()
          if (editingConnectorId) {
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
