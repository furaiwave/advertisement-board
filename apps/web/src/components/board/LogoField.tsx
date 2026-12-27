import { useId, useRef, useState } from 'react'
import { DATA_URL_PREFIX, ImageUrlSchema, LOGO_EXTENSIONS, LOGO_MAX_BYTES, UPLOAD_URL_PREFIX } from '@packages/shared'
import { ApiError } from '@/lib/api'
import { describeError } from '@/lib/i18n'
import { useApi } from '@/hooks/use-api'
import { useI18n } from '@/hooks/use-i18n'
import { assetUrl } from '@/lib/asset-url'

interface Props {
    readonly value: string
    readonly onChange: (url: string) => void
    /** The logo's width / height, each time a preview loads. */
    readonly onAspect?: (aspect: number) => void
    readonly invalid?: boolean
}

const ACCEPT = ['image/*', ...LOGO_EXTENSIONS.map((e) => `.${e}`), '.jpeg'].join(',')
const isStoredFile = (url: string) => url.startsWith(UPLOAD_URL_PREFIX) || url.startsWith(DATA_URL_PREFIX)

/**
 * Logo picker: upload a file (any common image format, any shape) or paste a link.
 * The value is always the URL to save as the ad's imageUrl.
 */
export function LogoField({ value, onChange, onAspect, invalid }: Props) {
    const api = useApi()
    const { t } = useI18n()
    const id = useId()
    const fileInput = useRef<HTMLInputElement>(null)
    const [fileName, setFileName] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const upload = async (file: File) => {
        setError(null)
        if (file.size > LOGO_MAX_BYTES) {
            setError(describeError(t, new ApiError(413, 'too big', 'UPLOAD_TOO_BIG'), t.uploadFailed))
            return
        }
        setBusy(true)
        try {
            onChange(await api.uploadLogo(file))
            setFileName(file.name)
        } catch (err) {
            setError(describeError(t, err, t.uploadFailed))
        } finally {
            setBusy(false)
        }
    }

    const stored = isStoredFile(value)
    const showPreview = ImageUrlSchema.safeParse(value).success

    return (
        <div className="grid gap-1">
            <span id={`${id}-label`} className="ui-label">{t.fields.imageUrl}</span>
            <div className="flex items-start gap-2">
                <div
                    className="ui-box grid size-16 shrink-0 place-items-center overflow-hidden p-1"
                    aria-hidden
                >
                    {showPreview && (
                        <img
                            src={assetUrl(value)}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="size-full object-contain"
                            onLoad={(e) => {
                                const img = e.currentTarget
                                if (img.naturalWidth > 0 && img.naturalHeight > 0) onAspect?.(img.naturalWidth / img.naturalHeight)
                            }}
                        />
                    )}
                </div>
                <div className="grid min-w-0 flex-1 gap-1">
                    <div className="flex gap-1">
                        <button
                            type="button"
                            className="ui-btn"
                            disabled={busy}
                            onClick={() => fileInput.current?.click()}
                        >
                            {busy ? t.uploading : t.uploadFile}
                        </button>
                        <input
                            ref={fileInput}
                            type="file"
                            accept={ACCEPT}
                            className="sr-only"
                            tabIndex={-1}
                            aria-labelledby={`${id}-label`}
                            onChange={(e) => {
                                const file = e.target.files?.[0]
                                e.target.value = ''
                                if (file) void upload(file)
                            }}
                        />
                    </div>
                    {stored ? (
                        <div className="flex gap-1">
                            <input
                                readOnly
                                value={fileName ?? value.split('/').pop() ?? ''}
                                aria-labelledby={`${id}-label`}
                                className="ui-field truncate"
                            />
                            <button
                                type="button"
                                className="ui-btn ui-btn-sq"
                                aria-label={t.cancel}
                                title={t.cancel}
                                onClick={() => {
                                    setFileName(null)
                                    onChange('https://')
                                }}
                            >
                                ×
                            </button>
                        </div>
                    ) : (
                        <input
                            value={value}
                            onChange={(e) => onChange(e.target.value)}
                            placeholder={t.orPasteLink}
                            aria-label={t.orPasteLink}
                            aria-invalid={invalid ? true : undefined}
                            className="ui-field"
                        />
                    )}
                </div>
            </div>
            <span className="ui-label text-[12px]">{t.logoFormats}</span>
            {error && <span className="ui-error">{error}</span>}
            {invalid && !error && <span className="ui-error">{t.checkField}</span>}
        </div>
    )
}
