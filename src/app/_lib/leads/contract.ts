/**
 * The quote form's fixed contract (ADR-0028 decisions 1 to 3), shared by the
 * serve switch, the `/_lead` endpoint, the middleware and the renderer.
 *
 * The shared constants are the pipeline's, `@/lib/schemas/lead`, re-exported
 * here under the names the platform modules already use; `contract.test.ts`
 * pins each one identical (and `src/lib/schemas/lead.test.ts` pins them equal
 * from the other side). Only the surface header is the platform's own.
 *
 * Pure constants with no store access: the middleware (Edge) imports this
 * module, and the LF7 fence (`fence.test.ts`) lets the renderer import it and
 * nothing else under `src/app/_lib/leads`.
 */

export {
  LEAD_PATH,
  LEAD_TOKEN_FIELD,
  LEAD_HONEYPOT_FIELD,
  LEAD_FIELD_KEYS,
  LEAD_FORM_INERT_OPEN,
  LEAD_TOKEN_SHAPE,
  liveLeadFormOpen,
  LEAD_REQUIRED_FIELDS as REQUIRED_LEAD_FIELDS,
  LEAD_EXTRA_FIELDS as EXTRA_LEAD_FIELDS,
} from "@/lib/schemas/lead";
export type { LeadFieldKey } from "@/lib/schemas/lead";

/**
 * Set by the middleware on every request it rewrites into the tenant renderer:
 * which surface the request arrived on. `public` only for a published tenant
 * (its own subdomain, ADR-0034, or a resolved custom domain, ADR-0030);
 * `preview` for the share-token gate and everything else. A form goes live
 * only on `public`, and only once LEAD_CAPTURE_LIVE and the rest of
 * `leadFormState` agree. The middleware sets it with `set`, so a visitor
 * cannot name their own surface.
 */
export const SURFACE_HEADER = "x-northlight-surface";
export const PUBLIC_SURFACE = "public";
export const PREVIEW_SURFACE = "preview";
