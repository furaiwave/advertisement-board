import { useCallback, useState } from 'react'
import { ORDER_STATUSES, formatUsd, type OrderStatus } from '@packages/shared'
import type { AdminApi } from '@/lib/admin-api'
import { LANG_META, describeError } from '@/lib/i18n'
import { useI18n } from '@/hooks/use-i18n'
import { usePage } from '@/hooks/use-page'
import { Pager } from './Pager'

const LIMIT = 25
const STATUS_TONE: Record<OrderStatus, string> = { pending: 'blue', completed: 'green', review: 'error', refunded: 'error', paid_conflict: 'error' }

interface Props {
    readonly admin: AdminApi
    readonly onDenied: () => void
}

/** Every PayPal order, newest first. "Check by hand" rows were paid with a different amount than asked. "Refund needed" rows (old records only) were paid but lost their spot. */
export function PaymentsTab({ admin, onDenied }: Props) {
    const { t, lang } = useI18n()
    const [status, setStatus] = useState<OrderStatus | ''>('')
    const [offset, setOffset] = useState(0)

    const load = useCallback(
        () => admin.listOrders({ status: status || undefined, limit: LIMIT, offset }),
        [admin, status, offset],
    )
    const { page, error, reload } = usePage(load, onDenied)
    const when = (iso: string) =>
        new Date(iso).toLocaleString(LANG_META[lang].locale, { dateStyle: 'short', timeStyle: 'short' })

    return (
        <div className="grid gap-4">
            <label className="flex items-center gap-2">
                <span className="ui-label">{t.admin.colStatus}</span>
                <select
                    className="ui-field"
                    value={status}
                    onChange={(e) => {
                        setStatus(e.target.value as OrderStatus | '')
                        setOffset(0)
                    }}
                >
                    <option value="">{t.admin.allStatuses}</option>
                    {ORDER_STATUSES.map((s) => (
                        <option key={s} value={s}>
                            {t.admin.orderStatus[s]}
                        </option>
                    ))}
                </select>
            </label>

            <div className="overflow-x-auto border-b border-black">
                <table className="ui-table">
                    <thead>
                        <tr>
                            <th>{t.admin.colDate}</th>
                            <th>{t.admin.colAd}</th>
                            <th>{t.admin.colAmount}</th>
                            <th>{t.admin.colStatus}</th>
                            <th>{t.admin.colPayer}</th>
                            <th>{t.admin.colPaypal}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {page?.items.map((o) => (
                            <tr key={o.id} data-flag={o.status === 'paid_conflict' || o.status === 'review' ? 'refund' : undefined}>
                                <td className="ui-num whitespace-nowrap">{when(o.createdAt)}</td>
                                <td className="max-w-48 truncate font-semibold">{o.title}</td>
                                <td className="ui-num">{formatUsd(o.amountCents)}</td>
                                <td>
                                    <span className="ui-tag" data-tone={STATUS_TONE[o.status]}>
                                        {t.admin.orderStatus[o.status]}
                                    </span>
                                </td>
                                <td className="max-w-48 truncate">{o.payerEmail ?? ''}</td>
                                <td className="ui-label font-mono text-[11px]">{o.paypalOrderId ?? ''}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {page?.items.length === 0 && <p className="ui-label border-t border-black py-6 text-center">{t.admin.empty}</p>}
                {error !== null && (
                    <p className="flex items-center justify-center gap-3 border-t border-black py-6">
                        <span className="ui-error">{describeError(t, error, t.admin.loadFailed)}</span>
                        <button type="button" className="ui-link" onClick={reload}>
                            {t.admin.retry}
                        </button>
                    </p>
                )}
            </div>
            {page && <Pager offset={offset} limit={LIMIT} total={page.total} onOffset={setOffset} />}
        </div>
    )
}
