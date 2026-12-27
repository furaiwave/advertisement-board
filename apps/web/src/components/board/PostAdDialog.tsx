import { useState, type FormEvent } from 'react'
import {
    AdContentSchema,
    MAX_SIZE_AMOUNT_CENTS,
    MIN_AMOUNT_CENTS,
    SIZE_STEP,
    areaTimes,
    formatUsd,
    sizeOf,
    type AdBox,
    type AdContent,
    type AdDto,
    type CellPath,
    type PlaceRequest,
} from '@packages/shared'
import { Dialog } from '@/components/kit/Dialog'
import { isSignedOut } from '@/lib/admin-api'
import { describeError } from '@/lib/i18n'
import { useAdmin, useApi } from '@/hooks/use-api'
import { useI18n } from '@/hooks/use-i18n'
import { LogoField } from './LogoField'
import { PayPalCheckout } from './PayPalCheckout'
import { assetUrl } from '@/lib/asset-url'

interface Props {
    /** Where the buyer clicked; null closes the dialog. */
    readonly point: CellPath | null
    /** The side to open on, away from the click. */
    readonly side: 'left' | 'right'
    /** What the buyer typed, in cents, or null while it is not a valid amount. */
    readonly amountCents: number | null
    readonly amountText: string
    readonly onAmountText: (text: string) => void
    /** A bigger size than the amount buys, or null for the size it buys. */
    readonly sizeCents: number | null
    readonly onSizeCents: (cents: number | null) => void
    /** The logo's width / height, once its preview has loaded. */
    readonly onAspect: (aspect: number) => void
    /** Where the ad would go for this amount, as far as this browser can tell. */
    readonly spot: AdBox | null
    readonly onClose: () => void
    readonly onPlaced: (ad: AdDto) => void
}

const EMPTY: AdContent = { title: '', linkUrl: 'https://', imageUrl: 'https://', description: '' }
type Field = keyof AdContent

/** Handy amounts, each twice as wide as the last: $2, $8, $32, … (any amount works). */
const TIERS = [0, 1, 2, 3, 4].map((level) => MIN_AMOUNT_CENTS * SIZE_STEP ** level)
/** Sizes to choose without paying more, each twice as wide as the last, up to the largest. */
const SIZES = [...TIERS.slice(1), MAX_SIZE_AMOUNT_CENTS]
/** The size meter: a bar from the smallest logo to the largest, on a log scale. */
const sizeShare = (cents: number) =>
    Math.log(Math.min(cents, MAX_SIZE_AMOUNT_CENTS) / MIN_AMOUNT_CENTS) / Math.log(MAX_SIZE_AMOUNT_CENTS / MIN_AMOUNT_CENTS)
const formatTimes = (x: number) => (x < 10 ? x.toLocaleString('en-US', { maximumFractionDigits: 1 }) : Math.round(x).toLocaleString('en-US'))

/**
 * Two steps: the ad and the amount (with a live preview of its spot on the board), then
 * payment with PayPal. In the demo it publishes for free; a signed-in admin may too.
 */
export function PostAdDialog({ point, side, amountCents, amountText, onAmountText, sizeCents, onSizeCents, onAspect, spot, onClose, onPlaced }: Props) {
    const api = useApi()
    const { admin, signedOut } = useAdmin()
    const { t } = useI18n()
    const [fields, setFields] = useState<AdContent>(EMPTY)
    const [invalid, setInvalid] = useState<ReadonlySet<Field | 'amount'>>(new Set())
    const [submitError, setSubmitError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    /** Set once the form is valid: the payment step. */
    const [ready, setReady] = useState<PlaceRequest | null>(null)
    const [aspect, setAspect] = useState(1)
    const takeAspect = (a: number) => {
        setAspect(a)
        onAspect(a)
    }

    const set = (k: Field) => (value: string) => setFields((f) => ({ ...f, [k]: value }))

    const close = () => {
        setReady(null)
        setSubmitError(null)
        onClose()
    }

    const placed = (ad: AdDto) => {
        setFields(EMPTY)
        setReady(null)
        onSizeCents(null)
        onPlaced(ad)
    }

    /** The checked request, or null after marking what is wrong. */
    const validate = (): PlaceRequest | null => {
        const parsed = AdContentSchema.safeParse(fields)
        const bad = new Set<Field | 'amount'>()
        if (!parsed.success) {
            for (const issue of parsed.error.issues) {
                const key = issue.path[0]
                if (typeof key === 'string' && key in EMPTY) bad.add(key as Field)
            }
        }
        if (amountCents === null) bad.add('amount')
        setInvalid(bad)
        if (!parsed.success || amountCents === null || point === null) return null
        return { ad: parsed.data, point, amountCents, sizeCents: sizeCents ?? undefined, aspect: Math.min(Math.max(aspect, 0.25), 4) }
    }

    const run = async (action: (req: PlaceRequest) => Promise<AdDto>) => {
        const req = validate()
        if (!req) return
        setSubmitError(null)
        setBusy(true)
        try {
            placed(await action(req))
        } catch (err) {
            if (isSignedOut(err)) signedOut()
            setSubmitError(describeError(t, err, t.placeFailed))
        } finally {
            setBusy(false)
        }
    }

    const submit = (e: FormEvent) => {
        e.preventDefault()
        if (api.place) {
            void run(api.place)
            return
        }
        const req = validate()
        if (!req) return
        setSubmitError(null)
        setReady(req)
    }

    const amountLabel = amountCents !== null ? formatUsd(amountCents) : ''

    const label = (text: string) => <span className="ui-label">{text}</span>

    if (ready) {
        return (
            <Dialog
                open={point !== null}
                onClose={close}
                closeLabel={t.close}
                title={t.payTitle(formatUsd(ready.amountCents))}
                description={t.payLead}
                placement={side}
            >
                <div className="flex items-center gap-3">
                    <div className="ui-box grid size-14 shrink-0 place-items-center overflow-hidden p-1">
                        <img src={assetUrl(ready.ad.imageUrl)} alt="" referrerPolicy="no-referrer" className="size-full object-contain" />
                    </div>
                    <div className="min-w-0">
                        <div className="truncate text-[14px] font-semibold">{ready.ad.title}</div>
                        <div className="ui-label truncate">{ready.ad.linkUrl}</div>
                    </div>
                </div>
                <div className="border-t border-black pt-3">
                    <PayPalCheckout request={ready} onPaid={placed} />
                </div>
                <div className="flex justify-end">
                    <button type="button" className="ui-link" onClick={() => setReady(null)}>
                        {t.back}
                    </button>
                </div>
            </Dialog>
        )
    }

    const atMax = amountCents !== null && amountCents >= MAX_SIZE_AMOUNT_CENTS
    /** The size the ad gets, as the amount that buys it. */
    const size = amountCents !== null ? sizeOf({ amountCents, sizeCents: sizeCents ?? undefined }) : null

    return (
        <Dialog
            open={point !== null}
            onClose={close}
            closeLabel={t.close}
            title={t.placeTitle}
            description={t.placeLead}
            placement={side}
        >
            <form onSubmit={submit} className="grid gap-3" noValidate>
                <section className="grid gap-2" aria-label={t.sizeLabel}>
                    {/* The amount, large: it is what sets the logo's size. */}
                    <div className="flex items-end justify-between gap-3">
                        <span
                            className={`ui-pixel text-[52px] leading-[0.8] font-bold ${amountCents === null ? 'text-[var(--ui-faint)]' : ''}`}
                            aria-hidden
                        >
                            {amountCents !== null ? formatUsd(amountCents) : '$?'}
                        </span>
                        {size && (
                            <span className="ui-num pb-0.5 text-right text-[13px]">
                                {t.sizeTimes(formatTimes(areaTimes(size.sizeCents)))}
                            </span>
                        )}
                    </div>
                    <div className="h-2 border border-black" aria-hidden>
                        <span
                            className="block h-full bg-[var(--ui-tag-pink)]"
                            style={{ width: `${size ? Math.max(3, sizeShare(size.sizeCents) * 100) : 0}%` }}
                        />
                    </div>
                    <label className="grid gap-1">
                        {label(t.amountLabel)}
                        <div className="flex flex-wrap items-center gap-1.5">
                            <div className="relative w-28">
                                <span aria-hidden className="absolute top-1/2 left-2 -translate-y-1/2 font-semibold">$</span>
                                <input
                                    value={amountText}
                                    onChange={(e) => onAmountText(e.target.value)}
                                    inputMode="decimal"
                                    aria-invalid={invalid.has('amount') || amountCents === null ? true : undefined}
                                    className="ui-field ui-num pl-5 text-right"
                                />
                            </div>
                            <div className="ml-auto flex gap-1" role="group" aria-label={t.sizeLabel}>
                                {TIERS.map((c) => (
                                    <button
                                        key={c}
                                        type="button"
                                        className="ui-btn ui-btn-sq ui-pixel px-1.5 text-[11px]"
                                        aria-pressed={amountCents === c}
                                        onClick={() => onAmountText(String(c / 100))}
                                    >
                                        {formatUsd(c)}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </label>
                    {amountCents === null ? (
                        <span className="ui-error">{t.checkField}</span>
                    ) : (
                        <span className="ui-label">{atMax ? t.maxSize : t.amountHelp}</span>
                    )}
                    {amountCents !== null && !atMax && (
                        <div className="grid gap-1">
                            {label(t.sizeLabel)}
                            <div className="flex flex-wrap gap-1" role="group" aria-label={t.sizeLabel}>
                                <button
                                    type="button"
                                    className="ui-btn px-2 text-[12px]"
                                    aria-pressed={!size?.stretched}
                                    onClick={() => onSizeCents(null)}
                                >
                                    {t.sizeByAmount}
                                </button>
                                {SIZES.filter((c) => c > amountCents).map((c) => (
                                    <button
                                        key={c}
                                        type="button"
                                        className="ui-btn ui-btn-sq ui-pixel px-1.5 text-[11px]"
                                        aria-pressed={sizeCents === c}
                                        onClick={() => onSizeCents(c)}
                                    >
                                        {c === MAX_SIZE_AMOUNT_CENTS ? t.sizeMax : `${areaTimes(c)}×`}
                                    </button>
                                ))}
                            </div>
                            {size?.stretched && <span className="ui-label">{t.stretchedNote(formatUsd(amountCents))}</span>}
                        </div>
                    )}
                </section>

                <label className="grid gap-1 border-t border-black pt-3">
                    {label(t.fields.title)}
                    <input
                        value={fields.title}
                        onChange={(e) => set('title')(e.target.value)}
                        maxLength={80}
                        aria-invalid={invalid.has('title') ? true : undefined}
                        className="ui-field"
                    />
                    {invalid.has('title') && <span className="ui-error">{t.checkField}</span>}
                </label>
                <label className="grid gap-1">
                    {label(t.fields.linkUrl)}
                    <input
                        value={fields.linkUrl}
                        onChange={(e) => set('linkUrl')(e.target.value)}
                        aria-invalid={invalid.has('linkUrl') ? true : undefined}
                        className="ui-field"
                    />
                    {invalid.has('linkUrl') && <span className="ui-error">{t.checkField}</span>}
                </label>
                <div className="border-t border-black pt-3">
                    <LogoField
                        value={fields.imageUrl}
                        onChange={set('imageUrl')}
                        onAspect={takeAspect}
                        invalid={invalid.has('imageUrl')}
                    />
                </div>
                <label className="grid gap-1 border-t border-black pt-3">
                    {label(t.fields.description)}
                    <textarea
                        value={fields.description}
                        onChange={(e) => set('description')(e.target.value)}
                        maxLength={500}
                        rows={2}
                        className="ui-field resize-none"
                    />
                </label>

                {submitError && <p className="ui-error">{submitError}</p>}

                <div className="flex flex-wrap items-center justify-end gap-3 border-t border-black pt-3">
                    <button type="button" className="ui-link mr-auto" onClick={close}>
                        {t.cancel}
                    </button>
                    {admin && (
                        <button
                            type="button"
                            className="ui-btn"
                            disabled={busy || spot === null}
                            onClick={() => void run(admin.placeFree)}
                        >
                            {t.placeFreeAdmin}
                        </button>
                    )}
                    <button type="submit" className="ui-btn ui-btn-primary min-h-[40px] px-4" disabled={busy || spot === null}>
                        {api.place ? t.placeDemo : t.continueToPay(amountLabel || formatUsd(MIN_AMOUNT_CENTS))}
                    </button>
                </div>
            </form>
        </Dialog>
    )
}
