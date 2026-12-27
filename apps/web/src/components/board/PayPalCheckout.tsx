import { useEffect, useState } from 'react'
import { PayPalOneTimePaymentButton, PayPalProvider } from '@paypal/react-paypal-js'
import type { AdDto, PlaceRequest, PublicConfig } from '@packages/shared'
import { ApiError, confirmPayment, isUnsure, type AdsApi } from '@/lib/api'
import { LANG_META, describeError } from '@/lib/i18n'
import { useApi } from '@/hooks/use-api'
import { useI18n } from '@/hooks/use-i18n'

interface Props {
    /** The checked ad, click point and amount; the server picks the spot and charges the amount. */
    readonly request: PlaceRequest
    readonly onPaid: (ad: AdDto) => void
}

let configOnce: Promise<PublicConfig> | null = null
const loadConfig = (api: AdsApi): Promise<PublicConfig> => (configOnce ??= api.config())

/**
 * The PayPal button. The flow is server-driven: our API reserves the cell and creates the
 * PayPal order, the buyer approves in PayPal, then our API captures the payment and only
 * then publishes the ad.
 */
export function PayPalCheckout({ request, onPaid }: Props) {
    const api = useApi()
    const { t, lang } = useI18n()
    const [config, setConfig] = useState<PublicConfig | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    /** Approved in PayPal, but not known to be paid: no second payment until this one is settled. */
    const [open, setOpen] = useState<{ orderId: string; canCheck: boolean } | null>(null)

    const confirm = async (orderId: string) => {
        setBusy(true)
        setError(null)
        try {
            const ad = await confirmPayment(api, orderId)
            setOpen(null)
            onPaid(ad)
        } catch (err) {
            const unsure = isUnsure(err)
            const pending = err instanceof ApiError && err.code === 'PAYMENT_PENDING'
            setOpen(unsure || pending ? { orderId, canCheck: unsure } : null)
            setError(unsure ? t.unconfirmed : describeError(t, err, t.paymentFailed))
        } finally {
            setBusy(false)
        }
    }

    useEffect(() => {
        let cancelled = false
        loadConfig(api)
            .then((c) => !cancelled && setConfig(c))
            .catch((err: unknown) => {
                configOnce = null
                if (!cancelled) setError(describeError(t, err, t.paymentFailed))
            })
        return () => {
            cancelled = true
        }
    }, [api, t])

    const note = (text: string, tone: 'info' | 'error' = 'info') => (
        <p className={tone === 'error' ? 'ui-error' : 'ui-label'}>{text}</p>
    )

    if (error && !config) return note(error, 'error')
    if (!config) return note(t.loadingPayPal)
    if (!config.paypal) return note(t.paymentsOff, 'error')

    return (
        <div className="grid gap-2">
            {/* Keyed by language so the button re-renders in it. */}
            <PayPalProvider
                key={lang}
                clientId={config.paypal.clientId}
                environment={config.paypal.environment}
                components={['paypal-payments']}
                pageType="checkout"
                locale={LANG_META[lang].paypalLocale}
            >
                {!open && <PayPalOneTimePaymentButton
                    disabled={busy}
                    createOrder={async () => {
                        setError(null)
                        try {
                            const { orderId } = await api.createOrder(request)
                            return { orderId }
                        } catch (err) {
                            setError(describeError(t, err, t.paymentFailed))
                            throw err
                        }
                    }}
                    onApprove={({ orderId }) => confirm(orderId)}
                    onCancel={() => setError(t.paymentCancelled)}
                    onError={(err) => {
                        console.error('PayPal error', err)
                        setError((prev) => prev ?? t.paypalError)
                    }}
                />}
            </PayPalProvider>
            {busy && note(t.confirming)}
            {error && note(error, 'error')}
            {open?.canCheck && !busy && (
                <button type="button" className="ui-btn justify-self-start" onClick={() => void confirm(open.orderId)}>
                    {t.checkAgain}
                </button>
            )}
            {config.paypal.environment === 'sandbox' && <p className="ui-tag justify-self-start" data-tone="violet">{t.sandboxNote}</p>}
        </div>
    )
}
