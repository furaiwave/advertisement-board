import path from "path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv, type Plugin } from "vite"

/**
 * Content Security Policy for the built site, as a <meta> tag (only in `vite build`: the dev
 * server's hot reload needs inline scripts). Scripts run only from this site and PayPal; logos
 * may come from any https host; nothing may be embedded except PayPal's checkout.
 */
function contentSecurityPolicy(apiUrl: string | undefined): Plugin {
  const api = apiUrl && /^https?:\/\//.test(apiUrl) ? new URL(apiUrl).origin : ""
  const paypal = "https://*.paypal.com https://*.paypalobjects.com https://*.venmo.com"
  const policy = [
    "default-src 'self'",
    `script-src 'self' ${paypal}`,
    `connect-src 'self' ${api} ${paypal}`,
    `frame-src ${paypal}`,
    "img-src 'self' https: data: blob:",
    // Inline style attributes (React) and PayPal's own styles.
    `style-src 'self' 'unsafe-inline' ${paypal}`,
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action 'self' ${paypal}`,
  ]
    .map((d) => d.replace(/\s+/g, " ").trim())
    .join("; ")

  return {
    name: "content-security-policy",
    apply: "build",
    transformIndexHtml: () => [
      { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: policy }, injectTo: "head-prepend" },
      { tag: "meta", attrs: { name: "referrer", content: "strict-origin-when-cross-origin" }, injectTo: "head-prepend" },
    ],
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_")
  return {
    plugins: [react(), tailwindcss(), contentSecurityPolicy(env.VITE_API_URL)],
    server: {
      // `npm run dev:api` (.env.api) sends /api here, to the Nest backend in apps/api.
      proxy: { "/api": "http://localhost:3000" },
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
        "@packages/shared": path.resolve(__dirname, "../../packages/shared/index.ts"),
      },
    },
  }
})
