import { z } from 'zod'
import {
    AdDtoSchema,
    AdsQuerySchema,
    CreateOrderResultSchema,
    PlaceRequestSchema,
    PublicConfigSchema,
    UploadResultSchema,
    type AdDto,
    type AdFilter,
    type AdsQuery,
    type CreateOrderResult,
    type PlaceRequest,
    type PublicConfig,
} from '@packages/shared'

export class ApiError extends Error {
    readonly status: number
    /** Machine-readable reason from the server (e.g. CELL_TAKEN), translated in the UI. */
    readonly code: string | null

    constructor(status: number, message: string, code: string | null = null) {
        super(message)
        this.status = status
        this.code = code
    }
}

/** What the board needs from a backend. */
export interface AdsApi {
    list(query: AdsQuery): Promise<AdDto[]>
    /** Ads anywhere on the board matching the filter (name contains query, starts with letter). */
    search(filter: AdFilter, limit?: number): Promise<AdDto[]>
    /** Whether PayPal is set up, and the public client id for the button. */
    config(): Promise<PublicConfig>
    /** Picks and reserves a cell for the amount and opens a PayPal order for it. */
    createOrder(input: PlaceRequest): Promise<CreateOrderResult>
    /** After the buyer approves in PayPal: the server takes the money and publishes the ad. */
    captureOrder(orderId: string): Promise<AdDto>
    /** Stores a logo file and returns the URL to use as imageUrl. */
    uploadLogo(file: File): Promise<string>
    /** Demo only: publish without paying. Absent on the real backend. */
    place?(input: PlaceRequest): Promise<AdDto>
}

const AdListSchema = z.array(AdDtoSchema)

/** The server answers errors as { code?, message }; fall back to the raw text. */
async function toApiError(res: Response): Promise<ApiError> {
    const text = await res.text()
    try {
        const { message, code } = JSON.parse(text) as { message?: unknown; code?: unknown }
        const msg = typeof message === 'string' ? message : Array.isArray(message) ? message.join(', ') : text
        return new ApiError(res.status, msg, typeof code === 'string' ? code : null)
    } catch {
        return new ApiError(res.status, text || res.statusText)
    }
}

/** The payment may have gone through even though we got no clear answer. */
export const isUnsure = (err: unknown): boolean => !(err instanceof ApiError) || err.status >= 500 || err.status === 429

/**
 * Asks the server to take an approved payment, and asks again if the answer got lost. Safe to
 * repeat: the server and PayPal take the money for one order only once.
 */
export async function confirmPayment(api: Pick<AdsApi, 'captureOrder'>, orderId: string, waitsMs: readonly number[] = [1000, 3000]): Promise<AdDto> {
    for (const wait of waitsMs) {
        try {
            return await api.captureOrder(orderId)
        } catch (err) {
            if (!isUnsure(err)) throw err
            await new Promise((resolve) => setTimeout(resolve, wait))
        }
    }
    return api.captureOrder(orderId)
}

export async function request<T extends z.ZodType>(schema: T, url: string, init?: RequestInit): Promise<z.output<T>> {
    const isForm = init?.body instanceof FormData
    const res = await fetch(url, {
        ...init,
        headers: { ...(isForm ? {} : { 'Content-Type': 'application/json' }), ...init?.headers },
    })
    if (!res.ok) throw await toApiError(res)
    return schema.parse(res.status === 204 ? null : await res.json())
}

export function httpApi(baseUrl: string): AdsApi {
    return {
        list: (query) => {
            const q = AdsQuerySchema.parse(query)
            const params = new URLSearchParams({ under: q.under, depth: String(q.depth) })
            return request(AdListSchema, `${baseUrl}/ads?${params}`)
        },
        search: (filter, limit = 20) => {
            const params = new URLSearchParams({ q: filter.query, limit: String(limit) })
            if (filter.letter) params.set('letter', filter.letter)
            return request(AdListSchema, `${baseUrl}/ads/search?${params}`)
        },
        config: () => request(PublicConfigSchema, `${baseUrl}/config`),
        createOrder: (input) =>
            request(CreateOrderResultSchema, `${baseUrl}/orders`, {
                method: 'POST',
                body: JSON.stringify(PlaceRequestSchema.parse(input)),
            }),
        captureOrder: (orderId) =>
            request(AdDtoSchema, `${baseUrl}/orders/${encodeURIComponent(orderId)}/capture`, { method: 'POST' }),
        uploadLogo: async (file) => {
            const body = new FormData()
            body.append('file', file)
            return (await request(UploadResultSchema, `${baseUrl}/uploads`, { method: 'POST', body })).url
        },
    }
}
