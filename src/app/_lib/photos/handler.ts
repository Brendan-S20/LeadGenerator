import { isControlHost } from "@/middleware";
import * as copy from "./copy";
import { askPage, confirmFinishPage, consentPage, deadLinkPage, donePage, PHOTO_PAGE_CSP, unavailablePage, type AskNotice } from "./html";
import { PHOTO_FORM_OVERHEAD_BYTES, PHOTO_MAX_BYTES } from "./token";
import { acceptPhoto, agree, finish, openLink, type AcceptOutcome, type BodyRead, type LiveLink, type UploadDeps } from "./upload";

/**
 * `/u/<token>` on the control host, GET and POST. ADR-0019 decisions 1 to 3.
 *
 * One handler at the link's own path, never under `/api/` (the middleware
 * skips `/api/`, so a handler there would answer on every tenant host). The
 * middleware rewrites control-host paths to `/control/...`, and this checks
 * the control host again itself, first, so a request that reached the route
 * another way is refused like a dead link.
 *
 * Steps ride in the query (`?step=agree|photo|done`, and `slot` for a
 * photo), so every check that can refuse runs before the body is read: the
 * host, the link, the grant, the slot, the caps, the writer. The body is
 * read last and capped while streaming.
 *
 * Two photo paths share the boundary. The plain form (no JavaScript) posts
 * `multipart/form-data` with one file in `photo` and gets the page back. The
 * JavaScript path (its client is slice B) posts the downscaled image as the
 * raw body with an optional `x-upload-id` retry key and gets JSON back. The
 * server trusts neither the file name (never read) nor the declared type:
 * the writer sniffs magic bytes and re-encodes.
 *
 * Every response: `no-store`, `noindex`, `Referrer-Policy: no-referrer`, a
 * self-only CSP with one hashed style block, `nosniff`. The token is never
 * logged and never written into any response; dead, unknown, malformed,
 * expired, done, revoked, superseded and full links, and a wrong host, all
 * get the same 404 document.
 */

export const PHOTO_PAGE_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store, private",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  "content-security-policy": PHOTO_PAGE_CSP,
  "x-content-type-options": "nosniff",
};

const UPLOAD_ID = /^[A-Za-z0-9_-]{8,64}$/;

function html(body: string, status = 200): Response {
  return new Response(body, { status, headers: { ...PHOTO_PAGE_HEADERS, "content-type": "text/html; charset=utf-8" } });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...PHOTO_PAGE_HEADERS, "content-type": "application/json" } });
}

export function deadLinkResponse(): Response {
  return html(deadLinkPage(), 404);
}

function hostOf(req: Request): string {
  return (req.headers.get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
}

/** Reads at most `cap` bytes; a declared or streamed length over it stops the read. */
export async function readCapped(req: Request, cap: number): Promise<Uint8Array<ArrayBuffer> | "too_big"> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > cap) return "too_big";
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel();
      return "too_big";
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

async function readFormPhoto(req: Request): Promise<BodyRead> {
  const raw = await readCapped(req, PHOTO_MAX_BYTES + PHOTO_FORM_OVERHEAD_BYTES);
  if (raw === "too_big") return { kind: "too_big" };
  let form: FormData;
  try {
    form = await new Response(raw, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return { kind: "no_file" };
  }
  const files = form.getAll("photo").filter((v): v is File => typeof v !== "string" && v.size > 0);
  const file = files[0];
  if (!file) return { kind: "no_file" };
  if (file.size > PHOTO_MAX_BYTES) return { kind: "too_big" };
  // The file name is never read: it can be a customer's address.
  return { kind: "file", bytes: new Uint8Array(await file.arrayBuffer()), clientUploadId: null };
}

async function readRawPhoto(req: Request): Promise<BodyRead> {
  const raw = await readCapped(req, PHOTO_MAX_BYTES);
  if (raw === "too_big") return { kind: "too_big" };
  if (raw.byteLength === 0) return { kind: "no_file" };
  const id = req.headers.get("x-upload-id");
  return { kind: "file", bytes: raw, clientUploadId: id !== null && UPLOAD_ID.test(id) ? id : null };
}

function outcomeNotice(outcome: AcceptOutcome, slotId: string): AskNotice | null {
  switch (outcome.kind) {
    case "sent":
      return { slotId, line: outcome.slotFull ? copy.SENT_ROW_FULL : copy.SENT, tone: "ok" };
    case "duplicate":
      return { slotId, line: copy.REFUSAL_LINES.duplicate, tone: "ok" };
    case "refused":
      return { slotId, line: copy.REFUSAL_LINES[outcome.case], tone: "bad" };
    default:
      return null;
  }
}

/** Whether a sent photo filled the link, so the page after it is the dead one. */
function linkNowFull(link: LiveLink, outcome: AcceptOutcome): boolean {
  return outcome.kind === "sent" && link.photos.length + 1 >= link.request.maxPhotos;
}

export async function handlePhotoLinkRequest(req: Request, token: string, deps: () => UploadDeps): Promise<Response> {
  if (!isControlHost(hostOf(req))) return deadLinkResponse();

  const url = new URL(req.url);
  const step = url.searchParams.get("step");

  const resolved = deps();
  const link = await openLink(token, resolved, { allowFull: req.method === "POST" && step === "done" });
  if (!link) return deadLinkResponse();

  if (req.method === "GET" || req.method === "HEAD") {
    return html(link.consented ? askPage(link, { welcomeBack: true }) : consentPage(link));
  }
  if (req.method !== "POST") return deadLinkResponse();

  if (step === "agree") {
    const agreed = await agree(link, resolved);
    return html(askPage(agreed));
  }

  if (step === "done") {
    const full = link.photos.length >= link.request.maxPhotos;
    const outcome = await finish(link, full || url.searchParams.get("confirm") === "1", resolved);
    return html(outcome.kind === "done" ? donePage() : confirmFinishPage(link));
  }

  if (step === "photo") {
    const slotId = url.searchParams.get("slot") ?? "";
    const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
    const isForm = contentType.startsWith("multipart/form-data");
    const outcome = await acceptPhoto(link, slotId, () => (isForm ? readFormPhoto(req) : readRawPhoto(req)), resolved);

    if (!isForm) return jsonOutcome(outcome);

    if (outcome.kind === "needs_consent") return html(consentPage(link), 409);
    if (outcome.kind === "unavailable") return html(unavailablePage(), 503);
    if (outcome.kind === "unknown_slot") return html(askPage(link), 400);
    if (linkNowFull(link, outcome)) {
      return html(askPage({ ...link, photos: [...link.photos, ...(outcome.kind === "sent" ? [outcome.media] : [])] }, {
        notice: { slotId, line: copy.REFUSAL_LINES.link_full, tone: "ok" },
      }));
    }
    const fresh = await openLink(token, resolved);
    const notice = outcomeNotice(outcome, slotId);
    return html(askPage(fresh ?? link, notice ? { notice } : {}));
  }

  return html(askPage(link), 400);
}

function jsonOutcome(outcome: AcceptOutcome): Response {
  switch (outcome.kind) {
    case "sent":
      return json({ result: "sent", line: outcome.slotFull ? copy.SENT_ROW_FULL : copy.SENT });
    case "duplicate":
      return json({ result: "duplicate", line: copy.REFUSAL_LINES.duplicate });
    case "refused":
      return json({ result: "refused", case: outcome.case, line: copy.REFUSAL_LINES[outcome.case] }, outcome.case === "too_big_to_send" ? 413 : 422);
    case "needs_consent":
      return json({ result: "needs_consent" }, 409);
    case "unknown_slot":
      return json({ result: "unknown_slot" }, 400);
    case "unavailable":
      return json({ result: "unavailable", line: copy.UNAVAILABLE_HEADING }, 503);
  }
}
