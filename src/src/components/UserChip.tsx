import { openUserCardSafe } from '#/lib/dootask'

export function UserChip({
  userid,
  name,
  avatar,
  size = 'sm',
}: {
  userid?: number
  name: string
  avatar?: string
  size?: 'xs' | 'sm'
}) {
  const initial = (name || '?').slice(0, 1).toUpperCase()
  const clickable = Boolean(userid && userid > 0)

  const content = (
    <>
      {avatar ? (
        <img
          src={avatar}
          alt={name}
          className={`${size === 'xs' ? 'h-4 w-4' : 'h-5 w-5'} shrink-0 rounded-full object-cover`}
        />
      ) : (
        <span
          className={`${size === 'xs' ? 'h-4 w-4 text-[10px]' : 'h-5 w-5 text-[11px]'} inline-flex shrink-0 items-center justify-center rounded-full bg-primary-soft font-medium text-primary-text`}
        >
          {initial}
        </span>
      )}
      <span className="truncate">{name || `用户#${userid}`}</span>
    </>
  )

  if (!clickable) {
    return (
      <span className="inline-flex max-w-full items-center gap-1.5 text-xs text-text-2">
        {content}
      </span>
    )
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        if (userid) void openUserCardSafe(userid)
      }}
      className="wh-hover-fill inline-flex max-w-full items-center gap-1.5 rounded-full px-1.5 py-0.5 text-xs text-text-2 transition-colors"
    >
      {content}
    </button>
  )
}
