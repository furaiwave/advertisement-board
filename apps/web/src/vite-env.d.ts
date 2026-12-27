interface ImportMetaEnv {
    /** Backend base URL, e.g. http://localhost:3000. Unset → in-browser demo API. */
    readonly VITE_API_URL?: string
}

interface ImportMeta {
    readonly env: ImportMetaEnv
}
