import { useState, type FormEvent } from 'react'
import { AdContentSchema, type AdContent, type AdminAdDto } from '@packages/shared'
import { LogoField } from '@/components/board/LogoField'
import { Dialog } from '@/components/kit/Dialog'
import type { AdminApi } from '@/lib/admin-api'
import { describeError } from '@/lib/i18n'
import { useI18n } from '@/hooks/use-i18n'

interface Props {
    readonly admin: AdminApi
    readonly ad: AdminAdDto
    readonly onClose: () => void
    readonly onSaved: () => void
}

type Field = keyof AdContent

/** Change an ad's text, link or logo. Its spot and size stay as they are. */
export function EditAdDialog({ admin, ad, onClose, onSaved }: Props) {
    const { t } = useI18n()
    const [fields, setFields] = useState<AdContent>({
        title: ad.title,
        linkUrl: ad.linkUrl,
        imageUrl: ad.imageUrl,
        description: ad.description,
    })
    const [invalid, setInvalid] = useState<ReadonlySet<Field>>(new Set())
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const set = (k: Field) => (value: string) => setFields((f) => ({ ...f, [k]: value }))

    const submit = async (e: FormEvent) => {
        e.preventDefault()
        const parsed = AdContentSchema.safeParse(fields)
        if (!parsed.success) {
            setInvalid(new Set(parsed.error.issues.map((i) => i.path[0]).filter((k): k is Field => typeof k === 'string')))
            return
        }
        setInvalid(new Set())
        setBusy(true)
        try {
            await admin.editAd(ad.id, parsed.data)
            onSaved()
        } catch (err) {
            setError(describeError(t, err, t.placeFailed))
        } finally {
            setBusy(false)
        }
    }

    const text = (k: 'title' | 'linkUrl') => (
        <label className="grid gap-0.5">
            <span className="ui-label">{t.fields[k]}</span>
            <input
                value={fields[k]}
                onChange={(e) => set(k)(e.target.value)}
                maxLength={k === 'title' ? 80 : undefined}
                aria-invalid={invalid.has(k) ? true : undefined}
                className="ui-field"
            />
            {invalid.has(k) && <span className="ui-error">{t.checkField}</span>}
        </label>
    )

    return (
        <Dialog open onClose={onClose} closeLabel={t.close} title={t.admin.editTitle(ad.title)}>
            <form onSubmit={submit} className="grid gap-2.5" noValidate>
                {text('title')}
                {text('linkUrl')}
                <LogoField value={fields.imageUrl} onChange={set('imageUrl')} invalid={invalid.has('imageUrl')} />
                <label className="grid gap-0.5">
                    <span className="ui-label">{t.fields.description}</span>
                    <textarea
                        value={fields.description}
                        onChange={(e) => set('description')(e.target.value)}
                        maxLength={500}
                        rows={2}
                        className="ui-field resize-none"
                    />
                </label>
                {error && <p className="ui-error">{error}</p>}
                <div className="flex items-center justify-end gap-3 border-t border-black pt-3">
                    <button type="button" className="ui-link mr-auto" onClick={onClose}>
                        {t.cancel}
                    </button>
                    <button type="submit" className="ui-btn ui-btn-primary" disabled={busy}>
                        {t.admin.save}
                    </button>
                </div>
            </form>
        </Dialog>
    )
}
