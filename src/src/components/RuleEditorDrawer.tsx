import { useEffect, useRef, useState } from 'react'
import { Loader2, Plus, Trash2, Users } from 'lucide-react'
import { AppDrawer } from '#/components/ui/AppDrawer'
import { AppSelect } from '#/components/ui/AppSelect'
import { UserChip } from '#/components/UserChip'
import { apiRequest } from '#/lib/api-client'
import { pickDooTaskUsers, showToast } from '#/lib/dootask'
import { useI18n } from '#/lib/i18n'
import { PROVIDER_TEMPLATES } from '#/lib/providers'
import type {
  ConditionOperator,
  ConnectorDto,
  DooTaskDialogLite,
  DooTaskProjectLite,
  DooTaskMessageAction,
  DooTaskTaskAction,
  FieldCondition,
  RoutingRuleRecord,
  RuleAction,
  UserLite,
} from '#/lib/types'

export function RuleEditorDrawer({
  open,
  onClose,
  connector,
  rule,
  userMap,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  connector: ConnectorDto | null
  rule: RoutingRuleRecord | null
  userMap: Record<number, UserLite>
  onSaved: () => void
}) {
  const { t, locale } = useI18n()
  const [name, setName] = useState('')
  const [nameError, setNameError] = useState('')
  const [priority, setPriority] = useState(10)
  const [enabled, setEnabled] = useState(true)
  const [eventsText, setEventsText] = useState('')
  const [conditions, setConditions] = useState<Array<FieldCondition>>([])

  // Action A: DooTask Bot Message
  const [msgEnabled, setMsgEnabled] = useState(true)
  const [targetType, setTargetType] = useState<'user' | 'group'>('group')
  const [targetUserIds, setTargetUserIds] = useState<Array<number>>([])
  const [targetDialogId, setTargetDialogId] = useState<string>('')
  const [msgTitle, setMsgTitle] = useState('')
  const [msgBody, setMsgBody] = useState('')

  // Action B: DooTask Task
  const [taskEnabled, setTaskEnabled] = useState(false)
  const [projectId, setProjectId] = useState<string>('')
  const [taskTitle, setTaskTitle] = useState('')
  const [taskContent, setTaskContent] = useState('')

  const [groups, setGroups] = useState<Array<DooTaskDialogLite>>([])
  const [projects, setProjects] = useState<Array<DooTaskProjectLite>>([])
  const [localUsers, setLocalUsers] = useState<Record<number, UserLite>>({})
  const [saving, setSaving] = useState(false)

  const nameInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!open || !connector) return
    const tpl = PROVIDER_TEMPLATES[connector.provider]

    if (rule) {
      setName(rule.name)
      setPriority(rule.priority)
      setEnabled(rule.enabled)
      setEventsText((rule.conditions.eventTypes ?? []).join(', '))
      setConditions(rule.conditions.fieldConditions ?? [])

      const msgAct = rule.actions.find(
        (a): a is DooTaskMessageAction => a.type === 'dootask_message',
      )
      setMsgEnabled(Boolean(msgAct?.enabled))
      setTargetType(msgAct?.targetType ?? 'group')
      setTargetUserIds(msgAct?.targetUserIds ?? [])
      setTargetDialogId(msgAct?.targetDialogId ? String(msgAct.targetDialogId) : '')
      setMsgTitle(msgAct?.titleTemplate || tpl.defaultTitleTemplate)
      setMsgBody(msgAct?.bodyTemplate || tpl.defaultBodyTemplate)

      const taskAct = rule.actions.find(
        (a): a is DooTaskTaskAction => a.type === 'dootask_task',
      )
      setTaskEnabled(Boolean(taskAct?.enabled))
      setProjectId(taskAct?.projectId ? String(taskAct.projectId) : '')
      setTaskTitle(taskAct?.titleTemplate || `[${tpl.shortName}] {{title}}`)
      setTaskContent(
        taskAct?.contentTemplate ||
          '来源：{{repo}} ({{event}})\n操作人：{{actor}}\n摘要：{{summary}}\n链接：{{url}}',
      )
    } else {
      setName('')
      setPriority(10)
      setEnabled(true)
      setEventsText('')
      setConditions([])
      setMsgEnabled(true)
      setTargetType('group')
      setTargetUserIds([])
      setTargetDialogId('')
      setMsgTitle(tpl.defaultTitleTemplate)
      setMsgBody(tpl.defaultBodyTemplate)
      setTaskEnabled(false)
      setProjectId('')
      setTaskTitle(`[${tpl.shortName}] {{title}}`)
      setTaskContent(
        '来源：{{repo}} ({{event}})\n操作人：{{actor}}\n摘要：{{summary}}\n链接：{{url}}',
      )
    }
    setNameError('')

    void Promise.all([
      apiRequest<{ items: Array<DooTaskDialogLite> }>('/dialogs').catch(() => ({
        items: [],
      })),
      apiRequest<{ items: Array<DooTaskProjectLite> }>('/projects').catch(
        () => ({ items: [] }),
      ),
    ]).then(([dlgRes, projRes]) => {
      setGroups(dlgRes.items ?? [])
      setProjects(projRes.items ?? [])
    })
  }, [open, connector, rule])

  async function handlePickUsers() {
    const picked = await pickDooTaskUsers({ selected: targetUserIds, max: 20 })
    if (!picked) {
      await showToast(
        'info',
        locale === 'zh'
          ? '请在 DooTask 客户端内选择成员'
          : 'Select users inside DooTask',
      )
      return
    }
    setTargetUserIds(picked.map((u) => u.userid))
    const next = { ...localUsers }
    for (const u of picked) next[u.userid] = u
    setLocalUsers(next)
  }

  function addCondition() {
    setConditions((prev) => [
      ...prev,
      { path: 'branch', operator: 'equals', value: 'main' },
    ])
  }

  function updateCondition(idx: number, patch: Partial<FieldCondition>) {
    setConditions((prev) =>
      prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
    )
  }

  function removeCondition(idx: number) {
    setConditions((prev) => prev.filter((_, i) => i !== idx))
  }

  async function handleSave() {
    if (!connector) return
    if (!name.trim()) {
      setNameError(locale === 'zh' ? '请输入规则名称' : 'Rule name is required')
      nameInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      if (window.matchMedia('(pointer: fine)').matches) {
        nameInputRef.current?.focus()
      }
      return
    }
    if (!msgEnabled && !taskEnabled) {
      await showToast(
        'warning',
        locale === 'zh'
          ? '请至少启用一个执行动作'
          : 'Enable at least one action',
      )
      return
    }

    const actions: Array<RuleAction> = []
    if (msgEnabled) {
      const dlgIdNum = targetDialogId ? Number.parseInt(targetDialogId, 10) : null
      const matchedGroup = groups.find((g) => g.id === dlgIdNum)
      actions.push({
        type: 'dootask_message',
        enabled: true,
        targetType,
        targetUserIds,
        targetDialogId: targetType === 'group' ? dlgIdNum : null,
        targetDialogName: targetType === 'group' ? matchedGroup?.name : undefined,
        titleTemplate: msgTitle,
        bodyTemplate: msgBody,
      })
    }
    if (taskEnabled) {
      const projNum = projectId ? Number.parseInt(projectId, 10) : null
      const matchedProj = projects.find((p) => p.id === projNum)
      actions.push({
        type: 'dootask_task',
        enabled: true,
        projectId: projNum,
        projectName: matchedProj?.name,
        titleTemplate: taskTitle,
        contentTemplate: taskContent,
      })
    }

    const eventTypes = eventsText
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)

    const payload = {
      name: name.trim(),
      enabled,
      priority: Number(priority) || 10,
      conditions: {
        eventTypes,
        fieldConditions: conditions.filter((c) => c.path.trim()),
      },
      actions,
    }

    setSaving(true)
    try {
      const res = rule
        ? await apiRequest<{
            groupJoinNotices?: Array<{ ok: boolean; message: string }>
          }>(`/rules/${rule.id}`, {
            method: 'PATCH',
            json: payload,
          })
        : await apiRequest<{
            groupJoinNotices?: Array<{ ok: boolean; message: string }>
          }>(`/connectors/${connector.id}/rules`, {
            method: 'POST',
            json: payload,
          })

      const notice = res.groupJoinNotices?.find((n) => !n.ok)
      if (notice) {
        await showToast('warning', `规则已保存，但自动拉群提示：${notice.message}`)
      } else {
        await showToast('success', locale === 'zh' ? '路由规则已保存' : 'Rule saved')
      }
      onSaved()
      onClose()
    } catch (e) {
      await showToast('error', (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const operatorOptions: Array<{ value: ConditionOperator; label: string }> = [
    { value: 'equals', label: 'equals (==)' },
    { value: 'not_equals', label: 'not_equals (!=)' },
    { value: 'contains', label: 'contains' },
    { value: 'regex', label: 'regex' },
  ]

  const groupOptions = [
    {
      value: '',
      label: locale === 'zh' ? '请选择 DooTask 群组...' : 'Select group...',
    },
    ...groups.map((g) => ({
      value: String(g.id),
      label: `${g.name}${g.people ? ` (${g.people}人)` : ''}`,
    })),
  ]

  const projectOptions = [
    {
      value: '',
      label: locale === 'zh' ? '请选择目标项目...' : 'Select project...',
    },
    ...projects.map((p) => ({ value: String(p.id), label: p.name })),
  ]

  return (
    <AppDrawer
      open={open}
      onClose={onClose}
      title={
        rule
          ? locale === 'zh'
            ? '编辑路由规则'
            : 'Edit Routing Rule'
          : locale === 'zh'
            ? '新建路由规则'
            : 'New Routing Rule'
      }
      widthClass="md:w-[620px]"
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="wh-btn wh-btn-secondary"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="wh-btn wh-btn-primary min-w-[84px]"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : t('save')}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* 基本属性 */}
        <div className="space-y-3 rounded-2xl bg-block p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="space-y-1 md:col-span-2">
              <label className="block text-xs font-medium text-text-2">
                {t('ruleName')} *
              </label>
              <input
                ref={nameInputRef}
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  if (nameError) setNameError('')
                }}
                placeholder={
                  locale === 'zh'
                    ? '例如：主干推送通知研发群'
                    : 'e.g. Notify engineering on main push'
                }
                className="wh-input"
              />
              {nameError && (
                <p className="text-xs text-danger-text">{nameError}</p>
              )}
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium text-text-2">
                {t('rulePriority')}
              </label>
              <input
                type="number"
                min={1}
                max={999}
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value) || 10)}
                className="wh-input"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-xs font-medium text-text-2">
              {locale === 'zh' ? '启用此规则' : 'Rule Enabled'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              onClick={() => setEnabled((v) => !v)}
              className="wh-switch"
            />
          </div>
        </div>

        {/* 条件匹配 */}
        <div className="space-y-3 rounded-2xl bg-block p-4">
          <div className="text-sm font-semibold text-foreground">
            {locale === 'zh' ? '触发条件' : 'Trigger Conditions'}
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium text-text-2">
              {t('ruleEvents')}
            </label>
            <input
              type="text"
              value={eventsText}
              onChange={(e) => setEventsText(e.target.value)}
              placeholder="push, pull_request.closed, firing"
              className="wh-input"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-text-2">
                {t('ruleConditions')}
              </span>
              <button
                type="button"
                onClick={addCondition}
                className="wh-btn wh-btn-secondary text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t('addCondition')}</span>
              </button>
            </div>

            {conditions.map((cond, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 gap-2 rounded-xl bg-fill-subtle p-2.5 md:grid-cols-12"
              >
                <input
                  type="text"
                  value={cond.path}
                  onChange={(e) =>
                    updateCondition(idx, { path: e.target.value })
                  }
                  placeholder="branch / severity / title"
                  className="wh-input md:col-span-4"
                />
                <div className="md:col-span-3">
                  <AppSelect
                    value={cond.operator}
                    onValueChange={(v) =>
                      updateCondition(idx, {
                        operator: v as ConditionOperator,
                      })
                    }
                    options={operatorOptions}
                  />
                </div>
                <input
                  type="text"
                  value={cond.value}
                  onChange={(e) =>
                    updateCondition(idx, { value: e.target.value })
                  }
                  placeholder="main / critical"
                  className="wh-input md:col-span-4"
                />
                <div className="flex justify-end md:col-span-1">
                  <button
                    type="button"
                    onClick={() => removeCondition(idx)}
                    className="wh-btn wh-btn-danger wh-btn-icon"
                    aria-label="Remove condition"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 动作 A：DooTask 机器人推送卡片 */}
        <div className="space-y-3 rounded-2xl bg-block p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-foreground">
              {t('actionMessage')}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={msgEnabled}
              onClick={() => setMsgEnabled((v) => !v)}
              className="wh-switch"
            />
          </div>

          {msgEnabled && (
            <div className="space-y-3 pt-1">
              <div className="inline-flex rounded-xl bg-fill p-1">
                <button
                  type="button"
                  onClick={() => setTargetType('group')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    targetType === 'group'
                      ? 'bg-segment text-foreground'
                      : 'text-text-2'
                  }`}
                >
                  {t('targetTypeGroup')}
                </button>
                <button
                  type="button"
                  onClick={() => setTargetType('user')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    targetType === 'user'
                      ? 'bg-segment text-foreground'
                      : 'text-text-2'
                  }`}
                >
                  {t('targetTypeUser')}
                </button>
              </div>

              {targetType === 'group' ? (
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-text-2">
                    {t('selectGroup')}
                  </label>
                  <AppSelect
                    value={targetDialogId}
                    onValueChange={setTargetDialogId}
                    options={groupOptions}
                  />
                  <p className="text-[11px] text-text-3">
                    {locale === 'zh'
                      ? '保存规则时会自动尝试将「集成助手」机器人拉入所选群组。'
                      : 'Saving will automatically invite the Integration Assistant bot to the selected group.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-text-2">
                      {t('selectUsers')}
                    </label>
                    <button
                      type="button"
                      onClick={() => void handlePickUsers()}
                      className="wh-btn wh-btn-secondary text-xs"
                    >
                      <Users className="h-3.5 w-3.5" />
                      <span>{t('selectUsers')}</span>
                    </button>
                  </div>
                  {targetUserIds.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {targetUserIds.map((uid) => {
                        const u = localUsers[uid] || userMap[uid]
                        return (
                          <span
                            key={uid}
                            className="inline-flex items-center rounded-full bg-fill px-2 py-1"
                          >
                            <UserChip
                              userid={uid}
                              name={u?.nickname || `用户#${uid}`}
                              avatar={u?.avatar}
                              size="xs"
                            />
                          </span>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-medium text-text-2">
                  {t('msgTitleTemplate')}
                </label>
                <input
                  type="text"
                  value={msgTitle}
                  onChange={(e) => setMsgTitle(e.target.value)}
                  className="wh-input"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-text-2">
                  {t('msgBodyTemplate')}
                </label>
                <textarea
                  value={msgBody}
                  onChange={(e) => setMsgBody(e.target.value)}
                  rows={4}
                  className="wh-textarea font-mono text-xs"
                />
              </div>
            </div>
          )}
        </div>

        {/* 动作 B：自动创建 DooTask 任务 */}
        <div className="space-y-3 rounded-2xl bg-block p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-foreground">
              {t('actionTask')}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={taskEnabled}
              onClick={() => setTaskEnabled((v) => !v)}
              className="wh-switch"
            />
          </div>

          {taskEnabled && (
            <div className="space-y-3 pt-1">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-text-2">
                  {t('selectProject')}
                </label>
                <AppSelect
                  value={projectId}
                  onValueChange={setProjectId}
                  options={projectOptions}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-text-2">
                  {t('taskTitleTemplate')}
                </label>
                <input
                  type="text"
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  className="wh-input"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-text-2">
                  {t('taskContentTemplate')}
                </label>
                <textarea
                  value={taskContent}
                  onChange={(e) => setTaskContent(e.target.value)}
                  rows={3}
                  className="wh-textarea font-mono text-xs"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </AppDrawer>
  )
}
