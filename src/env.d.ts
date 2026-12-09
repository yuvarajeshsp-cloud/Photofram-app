/// <reference types="astro/client" />

// Bindings of the `photofram` Worker (wrangler.jsonc). Declared by hand rather
// than with `wrangler types`, whose runtime types clash with the DOM types the
// browser scripts in src/ use.
declare module 'cloudflare:workers' {
  export const env: {
    DB: import('./lib/content').D1Like;
    MEDIA: import('./lib/server/r2').R2Like;
    AR: import('./lib/server/r2').R2Like;
    ORDER_FILES?: unknown;
    /** "d1" (default) or "supabase": see src/lib/server/orders. */
    ORDERS_BACKEND?: string;
    /** "r2" (default) or "supabase". */
    ORDER_FILES_BACKEND?: string;
    SUPABASE_URL?: string;
    SUPABASE_SERVICE_ROLE_KEY?: string;
    /** Sign-in code email: "resend" or "brevo", with the EMAIL_API_KEY secret and EMAIL_FROM. */
    EMAIL_PROVIDER?: string;
    EMAIL_API_KEY?: string;
    EMAIL_FROM?: string;
    ADMIN_URL?: string;
    FORM_LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
    PUBLIC_META_PIXEL_ID?: string;
    META_CAPI_TOKEN?: string;
    META_TEST_EVENT_CODE?: string;
  };
}
