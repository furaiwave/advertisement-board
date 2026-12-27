import { z } from 'zod'
import {
    AdminAdDtoSchema,
    AdminAdEditSchema,
    OrderDtoSchema,
    PlaceRequestSchema,
    pageSchema,
    type AdminAdDto,
    type AdminAdEdit,
    type AdminAdsQuery,
    type AdminOrdersQuery,
    type OrderDto,
    type Page,
    type PlaceRequest,
} from '@packages/shared'
import { ApiError, request } from './api'

/**
 * What the admin panel needs. Signing in swaps the password for a session cookie that page
 * scripts can't read; the browser sends it along with every call.
 */
export interface AdminApi {
    /**
     * Rejects with ADMIN_DENIED if the password is wrong, and with ADMIN_CODE_NEEDED if it is
     * right but the server also wants the authenticator app's code.
     */
    login(password: string, code?: string): Promise<void>
    logout(): Promise<void>
    /** Resolves while signed in, rejects with ADMIN_SIGNED_OUT otherwise. */
    session(): Promise<void>
    listAds(query: AdminAdsQuery): Promise<Page<AdminAdDto>>
    editAd(id: string, edit: AdminAdEdit): Promise<AdminAdDto>
    deleteAd(id: string): Promise<void>
    /** Put an ad on the board without payment; the amount only sets its size. */
    placeFree(input: PlaceRequest): Promise<AdminAdDto>
    listOrders(query: AdminOrdersQuery): Promise<Page<OrderDto>>
}

const AdsPage = pageSchema(AdminAdDtoSchema)
const OrdersPage = pageSchema(OrderDtoSchema)

const params = (query: Record<string, string | number | undefined>): string => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') p.set(k, String(v))
    return p.toString()
}

/** The session is over (or never was): ask for the password again. */
export const isSignedOut = (err: unknown): boolean =>
    err instanceof ApiError && (err.code === 'ADMIN_SIGNED_OUT' || err.code === 'ADMIN_OFF')

export function httpAdminApi(baseUrl: string): AdminApi {
    // Other sites can't send this header, so they can't act through a signed-in admin's browser.
    const own = { 'X-Admin-Request': '1' }
    const call = <T extends z.ZodType>(schema: T, path: string, init: RequestInit = {}) =>
        request(schema, `${baseUrl}/admin${path}`, { ...init, headers: { ...own, ...init.headers } })

    return {
        login: async (password, code) => {
            await call(z.null(), '/login', { method: 'POST', body: JSON.stringify({ password, code }) })
        },
        logout: async () => {
            await call(z.null(), '/logout', { method: 'POST' })
        },
        session: async () => {
            await call(z.object({ ok: z.literal(true) }), '/session')
        },
        listAds: (q) => call(AdsPage, `/ads?${params(q)}`),
        editAd: (id, edit) =>
            call(AdminAdDtoSchema, `/ads/${encodeURIComponent(id)}`, {
                method: 'PATCH',
                body: JSON.stringify(AdminAdEditSchema.parse(edit)),
            }),
        deleteAd: async (id) => {
            await call(z.null(), `/ads/${encodeURIComponent(id)}`, { method: 'DELETE' })
        },
        placeFree: (input) =>
            call(AdminAdDtoSchema, '/ads', { method: 'POST', body: JSON.stringify(PlaceRequestSchema.parse(input)) }),
        listOrders: (q) => call(OrdersPage, `/orders?${params(q)}`),
    }
}
