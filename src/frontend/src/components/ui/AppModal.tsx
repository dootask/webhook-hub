import { X } from 'lucide-react'
import { useBackLayer } from '#/lib/back-intercept'
import { useAnimatedPresence } from '#/lib/use-animated-presence'

export function AppModal({
  open,
  onClose,
  title,
  footer,
  maxWidthClass = 'max-w-2xl',
  children,
}: {
  open: boolean
  onClose: () => void
  title: React.ReactNode
  footer?: React.ReactNode
  maxWidthClass?: string
  children: React.ReactNode
}) {
  const { mounted, state: animState } = useAnimatedPresence(open, 180)

  useBackLayer(open, onClose)

  if (!mounted) return null

  return (
    <div
      data-state={animState}
      className="wh-backdrop fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{
        paddingTop: 'calc(var(--overlay-top) + 16px)',
        paddingBottom: 'calc(var(--safe-area-bottom) + 16px)',
      }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-state={animState}
        className={`wh-modal-panel relative z-10 flex w-full flex-col overflow-hidden rounded-2xl bg-overlay ${maxWidthClass}`}
        style={{
          maxHeight:
            'calc(100dvh - 2rem - var(--overlay-top) - var(--safe-area-bottom))',
          boxShadow: 'var(--overlay-shadow)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-separator px-5 py-3.5">
          <div className="min-w-0 flex-1 truncate text-base font-semibold">
            {title}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="wh-hover-fill flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-text-2"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {children}
        </div>
        {footer && (
          <div className="shrink-0 border-t border-separator px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}
