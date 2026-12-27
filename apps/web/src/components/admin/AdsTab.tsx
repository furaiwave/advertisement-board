import { useCallback, useState } from 'react'
import { formatUsd, type AdminAdDto, type AdminAdsQuery } from '@packages/shared'
import { Dialog } from '@/components/kit/Dialog'
import { isSignedOut, type AdminApi } from '@/lib/admin-api'
import { LANG_META, describeError } from '@/lib/i18n'
import { useI18n } from '@/hooks/use-i18n'
import { usePage } from '@/hooks/use-page'
import { EditAdDialog } from './EditAdDialog'
import { Pager } from './Pager'
import { assetUrl } from '@/lib/asset-url'

const LIMIT = 20
const STATUSES = ['all', 'visible', 'hidden'] as const

interface Props {
    readonly admin: AdminApi
    readonly onDenied: () => void
}

/** Every ad, hidden ones too: search, hide or show, edit, delete. */
export function AdsTab({ admin, onDenied }: Props) {
    const { t, lang } = useI18n()
    const [q, setQ] = useState('')
    const [status, setStatus] = useState<AdminAdsQuery['status']>('all')
    const [offset, setOffset] = useState(0)
    const [editing, setEditing] = useState<AdminAdDto | null>(null)
    const [deleting, setDeleting] = useState<AdminAdDto | null>(null)
    const [actionError, setActionError] = useState<string | null>(null)

    const load = useCallback(() => admin.listAds({ q, status, limit: LIMIT, offset }), [admin, q, status, offset])
    const { page, error, reload } = usePage(load, onDenied)

    const act = async (fn: () => Promise<unknown>) => {
        setActionError(null)
        try {
            await fn()
            reload()
        } catch (err) {
            if (isSignedOut(err)) onDenied()
            else setActionError(describeError(t, err, t.placeFailed))
        }
    }

    const date = (iso: string) => new Date(iso).toLocaleDateString(LANG_META[lang].locale)

    return (
        <div className="grid gap-4">
            <div className="flex flex-wrap items-center gap-4">
                <input
                    type="search"
                    value={q}
                    placeholder={t.admin.search}
                    aria-label={t.admin.search}
                    className="ui-field max-w-72"
                    onChange={(e) => {
                        setQ(e.target.value)
                        setOffset(0)
                    }}
                />
                <div role="group" aria-label={t.admin.colStatus} className="flex gap-3">
                    {STATUSES.map((s) => (
                        <button
                            key={s}
                            type="button"
                            className="ui-link"
                            aria-pressed={status === s}
                            onClick={() => {
                                setStatus(s)
                                setOffset(0)
                            }}
                        >
                            {t.admin.status[s]}
                        </button>
                    ))}
                </div>
            </div>

            {actionError && <p className="ui-error">{actionError}</p>}

            <div className="overflow-x-auto border-b border-black">
                <table className="ui-table">
                    <thead>
                        <tr>
                            <th>{t.admin.colLogo}</th>
                            <th>{t.admin.colName}</th>
                            <th>{t.admin.colPaid}</th>
                            <th>{t.admin.colPlaced}</th>
                            <th>{t.admin.colStatus}</th>
                            <th>{t.admin.colActions}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {page?.items.map((ad) => (
                            <tr key={ad.id} className={ad.hidden ? 'text-[var(--ui-muted)]' : undefined}>
                                <td>
                                    <div className={`ui-box grid size-10 place-items-center overflow-hidden p-0.5 ${ad.hidden ? 'opacity-50' : ''}`}>
                                        <img src={assetUrl(ad.imageUrl)} alt="" referrerPolicy="no-referrer" className="size-full object-contain" />
                                    </div>
                                </td>
                                <td className="max-w-56">
                                    <div className="truncate text-[14px] font-semibold">{ad.title}</div>
                                    <a href={ad.linkUrl} target="_blank" rel="noopener noreferrer" className="ui-label block truncate underline-offset-2 hover:underline">
                                        {ad.linkUrl}
                                    </a>
                                </td>
                                <td className="ui-num">
                                    {ad.amountCents === 0 ? (
                                        <span className="ui-tag" data-tone="blue">{t.admin.free}</span>
                                    ) : (
                                        formatUsd(ad.amountCents)
                                    )}
                                </td>
                                <td className="ui-num">{date(ad.createdAt)}</td>
                                <td>
                                    <span className="ui-tag" data-tone={ad.hidden ? 'pink' : 'green'}>
                                        {ad.hidden ? t.admin.status.hidden : t.admin.status.visible}
                                    </span>
                                </td>
                                <td>
                                    <div className="flex gap-3">
                                        <button type="button" className="ui-link" onClick={() => setEditing(ad)}>
                                            {t.admin.edit}
                                        </button>
                                        <button
                                            type="button"
                                            className="ui-link"
                                            onClick={() => void act(() => admin.editAd(ad.id, { hidden: !ad.hidden }))}
                                        >
                                            {ad.hidden ? t.admin.show : t.admin.hide}
                                        </button>
                                        <button type="button" className="ui-link text-[var(--ui-error)]" onClick={() => setDeleting(ad)}>
                                            {t.admin.delete}
                                        </button>
                                    </div>
                                </td>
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
            <p className="ui-label">{t.admin.placeFreeHint}</p>

            {editing && (
                <EditAdDialog
                    admin={admin}
                    ad={editing}
                    onClose={() => setEditing(null)}
                    onSaved={() => {
                        setEditing(null)
                        reload()
                    }}
                />
            )}
            {deleting && (
                <Dialog open onClose={() => setDeleting(null)} closeLabel={t.close} title={t.admin.deleteTitle}>
                    <p>{t.admin.deleteConfirm(deleting.title)}</p>
                    <div className="flex items-center justify-end gap-3 border-t border-black pt-3">
                        <button type="button" className="ui-link mr-auto" onClick={() => setDeleting(null)}>
                            {t.cancel}
                        </button>
                        <button
                            type="button"
                            className="ui-btn ui-btn-primary"
                            onClick={() => {
                                const ad = deleting
                                setDeleting(null)
                                void act(() => admin.deleteAd(ad.id))
                            }}
                        >
                            {t.admin.delete}
                        </button>
                    </div>
                </Dialog>
            )}
        </div>
    )
}
