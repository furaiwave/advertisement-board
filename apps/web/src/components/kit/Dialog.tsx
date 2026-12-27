import type { ReactNode } from 'react'
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'

interface Props {
    readonly open: boolean
    readonly onClose: () => void
    readonly title: ReactNode
    /** A quiet line under the title, also read out to screen readers when the dialog opens. */
    readonly description?: ReactNode
    readonly closeLabel: string
    readonly children: ReactNode
    /** 'left' and 'right' dock it there and keep the board visible behind (for a live preview). */
    readonly placement?: 'center' | 'left' | 'right'
}

const POSITION = {
    center: 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 max-h-[calc(100svh-2rem)]',
    left: 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 max-h-[calc(100svh-2rem)] md:top-[72px] md:left-4 md:translate-x-0 md:translate-y-0 md:max-h-[calc(100svh-120px)]',
    right: 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 max-h-[calc(100svh-2rem)] md:top-[72px] md:right-4 md:left-auto md:translate-x-0 md:translate-y-0 md:max-h-[calc(100svh-120px)]',
}

/** A modal panel: a title in large type, a (Close) link, a black frame. */
export function Dialog({ open, onClose, title, description, closeLabel, children, placement = 'center' }: Props) {
    return (
        <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && onClose()}>
            <DialogPrimitive.Portal>
                <DialogPrimitive.Backdrop
                    className={placement === 'center' ? 'fixed inset-0 z-50 bg-white/70' : 'fixed inset-0 z-50 bg-white/50 md:bg-transparent'}
                />
                <DialogPrimitive.Popup
                    className={`ui ui-panel fixed z-50 flex w-[440px] max-w-[calc(100vw-1rem)] flex-col outline-none ${placement === 'center' ? '' : 'ui-pinned'} ${POSITION[placement]}`}
                >
                    <div className="ui-panel-head">
                        <div className="grid min-w-0 gap-0.5">
                            <DialogPrimitive.Title className="ui-panel-title">{title}</DialogPrimitive.Title>
                            {description && (
                                <DialogPrimitive.Description className="ui-label">{description}</DialogPrimitive.Description>
                            )}
                        </div>
                        <DialogPrimitive.Close className="ui-link shrink-0">{closeLabel}</DialogPrimitive.Close>
                    </div>
                    <div className="grid min-h-0 gap-3 overflow-y-auto p-[14px]">{children}</div>
                </DialogPrimitive.Popup>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    )
}
