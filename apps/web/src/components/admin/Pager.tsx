import { useI18n } from '@/hooks/use-i18n'

interface Props {
    readonly offset: number
    readonly limit: number
    readonly total: number
    readonly onOffset: (offset: number) => void
}

/** "21–40 of 132" with previous / next. */
export function Pager({ offset, limit, total, onOffset }: Props) {
    const { t } = useI18n()
    if (total === 0) return null
    return (
        <div className="flex items-center justify-end gap-3">
            <span className="ui-num ui-label">{t.admin.range(offset + 1, Math.min(offset + limit, total), total)}</span>
            <button type="button" className="ui-link" disabled={offset === 0} onClick={() => onOffset(Math.max(0, offset - limit))}>
                {t.admin.prev}
            </button>
            <button type="button" className="ui-link" disabled={offset + limit >= total} onClick={() => onOffset(offset + limit)}>
                {t.admin.next}
            </button>
        </div>
    )
}
