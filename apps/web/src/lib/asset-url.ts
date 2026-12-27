import { UPLOAD_URL_PREFIX } from '@packages/shared'

const base: string | undefined = import.meta.env.VITE_API_URL
/** When the API lives on another origin (VITE_API_URL=https://api.example.com/api), uploads do too. */
const apiOrigin = base && /^https?:\/\//.test(base) ? new URL(base).origin : ''

/** Where the browser should fetch a logo from: uploaded files come from the API's origin. */
export const assetUrl = (url: string): string => (url.startsWith(UPLOAD_URL_PREFIX) ? apiOrigin + url : url)
