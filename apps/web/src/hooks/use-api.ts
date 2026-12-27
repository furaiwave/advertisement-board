import { useCallback, useEffect, useState } from 'react'
import { httpAdminApi, isSignedOut, type AdminApi } from '@/lib/admin-api'
import { httpApi, type AdsApi } from '@/lib/api'
import { mockAdminApi, mockApi } from '@/lib/mock-api'

const baseUrl: string | undefined = import.meta.env.VITE_API_URL

/** Real backend when VITE_API_URL is set, otherwise the in-browser demo. Created once per page. */
const api: AdsApi = baseUrl ? httpApi(baseUrl) : mockApi()

export const isMockApi = !baseUrl

export function useApi(): AdsApi {
    return api
}

const adminApi: AdminApi = baseUrl ? httpAdminApi(baseUrl) : mockAdminApi()

/**
 * Remembers only *that* someone signed in, so ordinary visitors never ask the server about it.
 * The session itself is a cookie page scripts can't read, and the server decides what it is worth.
 */
const SIGNED_IN_KEY = 'advertisement-board:admin'

const readSignedIn = (): boolean => {
    try {
        // Earlier versions kept the password itself here: wipe it.
        sessionStorage.removeItem('advertisement-board:admin-token')
        return localStorage.getItem(SIGNED_IN_KEY) === '1'
    } catch {
        return false
    }
}

/** `admin` is the admin API while signed in, null otherwise. */
export function useAdmin() {
    const [signedIn, setSignedIn] = useState(readSignedIn)

    const remember = useCallback((on: boolean) => {
        try {
            if (on) localStorage.setItem(SIGNED_IN_KEY, '1')
            else localStorage.removeItem(SIGNED_IN_KEY)
        } catch {
            /* storage blocked: this page still knows */
        }
        setSignedIn(on)
    }, [])

    // The session may have ended since the last visit.
    useEffect(() => {
        if (signedIn)
            adminApi.session().catch((err: unknown) => {
                if (isSignedOut(err)) remember(false)
            })
    }, [signedIn, remember])

    const signIn = useCallback(
        async (password: string, code?: string) => {
            await adminApi.login(password, code)
            remember(true)
        },
        [remember],
    )
    const signOut = useCallback(async () => {
        await adminApi.logout()
        remember(false)
    }, [remember])
    /** The server already ended the session. */
    const signedOut = useCallback(() => remember(false), [remember])

    return { admin: signedIn ? adminApi : null, signIn, signOut, signedOut }
}
