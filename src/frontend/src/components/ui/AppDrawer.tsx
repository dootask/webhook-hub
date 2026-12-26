import { useEffect } from 'react'
import { ArrowLeft, X } from 'lucide-react'
import { useBackLayer } from '#/lib/back-intercept'
import { holdDrawerCapsule } from '#/lib/host-layout'
import { useAnimatedPresence } from '#/lib/use-animated-presence'

export function AppDrawer({
  open,
  onClose,
  title,
  headerActions,
  footer,
  widthClass = 'md:w-[680px]',
  children,
}: {
  open: boolean
  onClose: () => void
  title: React.ReactNode
  headerActions?: React.ReactNode
  footer?: React.ReactNode
  widthClass?: string
  children: React.ReactNode
}) {
  const { mounted, state: animState } = useAnimatedPresence(open, 200)

  useBackLayer(open, onClose)

  useEffect(() => {
    if (!open) return
    return holdDrawerCapsule()
  }, [open])

  if (!mounted) return null

  return (
    <div
      data-state={animState}
      className="wh-backdrop fixed inset-0 z-40 flex justify-end"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-state={animState}
        className={`wh-drawer-panel relative z-10 flex h-full w-full flex-col bg-canvas ${widthClass}`}
        style={{ boxShadow: 'var(--drawer-shadow)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 抽屉顶栏：关闭按钮放左侧（窄屏返回箭头 / 宽屏 X），右侧让出胶囊 */}
        <div className="wh-drawer-header border-b border-separator bg-canvas">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="wh-hover-fill flex h-[var(--capsule-height,30px)] w-[var(--capsule-height,30px)] shrink-0 items-center justify-center rounded-full text-foreground"
          >
            <ArrowLeft className="h-5 w-5 md:hidden" />
            <X className="hidden h-5 w-5 md:block" />
          </button>
          <div className="min-w-0 flex-1 truncate text-base font-semibold md:text-lg">
            {title}
          </div>
          {headerActions && (
            <div className="flex shrink-0 items-center gap-2">
              {headerActions}
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
          {children}
          {!footer && <div style={{ height: 'var(--safe-bottom)' }} />}
        </div>

        {footer && (
          <div
            className="shrink-0 border-t border-separator bg-canvas px-4 pt-3 md:px-6"
            style={{ paddingBottom: 'calc(12px + var(--safe-bottom))' }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}
