import type { ReactNode } from 'react'
import { cn } from 'cn'

interface Props {
    readonly title: ReactNode
    readonly children: ReactNode
    readonly className?: string
    /** Shows a (Close) link in the header. */
    readonly onClose?: () => void
    readonly closeLabel?: string
}

/** A framed panel with a large title and a hairline under it. */
export function Panel({ title, children, className, onClose, closeLabel = 'Close' }: Props) {
    return (
        <section className={cn('ui-panel', className)}>
            <header className="ui-panel-head">
                <h2 className="ui-panel-title truncate">{title}</h2>
                {onClose && (
                    <button type="button" className="ui-link shrink-0" onClick={onClose}>
                        {closeLabel}
                    </button>
                )}
            </header>
            <div className="p-[14px]">{children}</div>
        </section>
    )
}
