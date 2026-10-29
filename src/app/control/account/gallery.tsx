import type { ReactElement } from "react";
import type { OwnerGalleryPairView, OwnerGalleryView, PairablePhoto } from "@/app/_lib/owner-gallery/store";
import { CAPTION_REASONS, isCaptionReason, type CaptionReason } from "@/lib/pipeline/gallery-caption";
import { OWNER_GALLERY_CAPTION_MAX, OWNER_GALLERY_MAX_PAIRS } from "@/lib/providers/db/owner-gallery";

type Action = (formData: FormData) => Promise<void>;

/** Where /account shows one of the owner's own approved photos (the route checks the session). */
export const galleryPhotoSrc = (mediaId: string) => `/account/gallery-photo/${mediaId}`;

export interface GalleryMessage {
  readonly tone: "ok" | "error";
  readonly lines: readonly string[];
}

/** The line for `?gallery=` and the reasons for `?gallery_why=`, from fixed copy only. */
export function galleryMessage(value: string | undefined, why: string | undefined): GalleryMessage | undefined {
  if (value === "added") return { tone: "ok", lines: ["Pair added. It shows on your site now."] };
  if (value === "captioned") return { tone: "ok", lines: ["Caption saved."] };
  if (value === "moved") return { tone: "ok", lines: ["Order saved."] };
  if (value === "removed") return { tone: "ok", lines: ["Pair taken off your site. You can pair those photos again below."] };
  if (value === "unavailable") return { tone: "error", lines: ["The before and after gallery comes with the Growth and Command plans."] };
  if (value === "full") return { tone: "error", lines: [`Your gallery holds ${OWNER_GALLERY_MAX_PAIRS} pairs. Take one off to add another.`] };
  if (value === "photos") return { tone: "error", lines: ["One of those photos isn't available to pair. Pick a before photo and an after photo from the lists below."] };
  if (value === "mismatch") {
    return { tone: "error", lines: ["Those two photos don't sit well side by side. Pick a before and an after taken the same way, both wide or both tall."] };
  }
  if (value === "taken") return { tone: "error", lines: ["One of those photos is already in a pair. Pick another."] };
  if (value === "length") return { tone: "error", lines: [`Keep the caption to ${OWNER_GALLERY_CAPTION_MAX} characters, on one line.`] };
  if (value === "not_found") return { tone: "error", lines: ["That pair isn't in your gallery any more."] };
  if (value === "claims") {
    const codes = (why ?? "").split(",").filter(isCaptionReason);
    const lines = [...new Set<CaptionReason>(codes)].map((c) => CAPTION_REASONS[c]);
    return { tone: "error", lines: ["We can't put that caption on your site yet.", ...lines] };
  }
  return undefined;
}

/** The query keys a refusal sends the owner's entries back in: key, form field, longest kept. */
export const GALLERY_DRAFT_FIELDS = [
  ["g_caption", "caption", OWNER_GALLERY_CAPTION_MAX],
  ["g_before", "before", 36],
  ["g_after", "after", 36],
] as const;

export interface GalleryDraft {
  readonly caption: string;
  readonly before: string;
  readonly after: string;
}

/** The owner's entries from a refusal's query, or undefined. React escapes them as text and attribute values. */
export function galleryDraft(q: Readonly<Record<string, string | undefined>>): GalleryDraft | undefined {
  if (q.g_caption === undefined) return undefined;
  const id = (v: string | undefined) => (v && /^[0-9a-f-]{36}$/.test(v) ? v : "");
  return { caption: (q.g_caption ?? "").slice(0, OWNER_GALLERY_CAPTION_MAX), before: id(q.g_before), after: id(q.g_after) };
}

export const GALLERY_CSS = `
.gallery-own{margin:24px 0}
.gallery-own .np-eyebrow{margin:0 0 4px;color:var(--np-accent)}
.gallery-own .np-h2{margin:0 0 8px}
.gallery-own .np-h3{margin:20px 0 10px;font-size:var(--np-h3)}
.gal-intro{margin:0 0 14px}
.gal-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.gal-msg p{margin:0}
.gal-msg p+p{margin-top:6px}
.gal-msg-ok{border-color:var(--np-accent)}
.gal-msg-error{border-color:var(--np-danger)}
.gal-empty{margin:0 0 14px;padding:12px 14px;border:1px dashed var(--np-edge);border-radius:var(--np-radius-s)}
.gal-pairs{list-style:none;margin:0 0 8px;padding:0;display:grid;gap:14px}
.gal-pair{border:1px solid var(--np-line);border-radius:var(--np-radius-s);padding:12px;display:grid;gap:10px}
.gal-halves{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.gal-half{position:relative;margin:0;aspect-ratio:4/3;overflow:hidden;border-radius:var(--np-radius-s);background:var(--np-surface-alt)}
.gal-half img{display:block;width:100%;height:100%;object-fit:cover}
.gal-gone{display:flex;align-items:center;justify-content:center;height:100%;padding:8px;text-align:center;font-size:13px;color:var(--np-ink-muted);border:1px dashed var(--np-edge);border-radius:var(--np-radius-s);box-sizing:border-box}
.gal-tag{position:absolute;left:6px;bottom:6px;background:var(--np-surface);color:var(--np-ink);border:1px solid var(--np-line);border-radius:var(--np-radius-pill);padding:2px 8px;font-size:12px;font-weight:800}
.gal-num{font-weight:800;font-size:13px;color:var(--np-ink-muted)}
.gal-caption-form{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:end}
.gal-caption-form label,.gal-add label.gal-cap{display:grid;gap:6px;font-weight:800;font-size:14px}
.gallery-own input[type=text]{width:100%;box-sizing:border-box;border:2px solid var(--np-line);border-radius:var(--np-radius-s);padding:10px 12px;font:inherit;background:var(--np-surface)}
.gal-tools{display:flex;flex-wrap:wrap;gap:8px}
.gal-tools form{margin:0}
.gal-add{display:grid;gap:14px}
.gal-add fieldset{border:0;margin:0;padding:0}
.gal-add legend{font-weight:800;font-size:14px;margin:0 0 8px}
.gal-picks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.gal-pick{position:relative;display:block;cursor:pointer}
.gal-pick input{position:absolute;opacity:0;width:1px;height:1px}
.gal-pick img{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:var(--np-radius-s);border:3px solid transparent}
.gal-pick input:checked+img{border-color:var(--np-accent)}
.gal-pick input:focus-visible+img{outline:3px solid var(--np-ink);outline-offset:2px}
.gal-pick span{display:block;font-size:12px;font-weight:800;margin-top:4px}
.gal-add button{justify-self:start}
@media (min-width:641px){.gal-picks{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media (max-width:640px){.gal-caption-form{grid-template-columns:1fr}.gal-caption-form button{justify-self:start}}
`;

/** Why a pair is listed but not on the site, from fixed copy only. */
function PairOff({ pair }: { pair: OwnerGalleryPairView }): ReactElement {
  const lines =
    pair.status === "photo_off"
      ? ["Off your site. One of these photos was taken down, and we only show before and after photos in pairs. Take this pair off, then pair the other photo again."]
      : ["Off your site. This caption no longer matches your confirmed business details. Change the caption to put the pair back.", ...(pair.reasons ?? []).map((r) => CAPTION_REASONS[r])];
  return (
    <div className="gal-msg gal-msg-error" role="status">
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}

function Picks({ name, label, photos, picked }: { name: "before" | "after"; label: string; photos: readonly PairablePhoto[]; picked?: string }): ReactElement {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="gal-picks">
        {photos.map((p, i) => (
          <label className="gal-pick" key={p.mediaId}>
            <input type="radio" name={name} value={p.mediaId} required defaultChecked={picked === p.mediaId} />
            <img src={galleryPhotoSrc(p.mediaId)} alt={`${name === "before" ? "Before" : "After"} photo ${i + 1}`} width={160} height={120} loading="lazy" />
            <span aria-hidden="true">
              {name === "before" ? "Before" : "After"} {i + 1}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function OwnerGallerySection({
  view,
  addAction,
  captionAction,
  moveAction,
  removeAction,
  message,
  draft,
}: {
  view: OwnerGalleryView | null;
  addAction: Action;
  captionAction: Action;
  moveAction: Action;
  removeAction: Action;
  message?: GalleryMessage;
  draft?: GalleryDraft;
}): ReactElement | null {
  if (view === null) return null;
  const { pairs, befores, afters } = view;
  const canAdd = view.available && pairs.length < view.max && befores.length > 0 && afters.length > 0;
  return (
    <section className="gallery-own np-card" id="gallery" aria-labelledby="gallery-h">
      <p className="np-eyebrow">Your jobs</p>
      <h2 className="np-h2" id="gallery-h">
        Before and after gallery
      </h2>
      <p className="np-body gal-intro">
        Pick a before photo and the after photo of the same job, and add a short caption in your own words. Your pairs show on your site in
        this order, and you can take one off at any time.
      </p>

      {message ? (
        <div className={`gal-msg gal-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          {message.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}

      {!view.available ? <p className="gal-empty">Your plan doesn&apos;t include the gallery, so these pairs don&apos;t show on your site.</p> : null}

      {pairs.length > 0 ? (
        <>
          <h3 className="np-h3">On your site, in this order</h3>
          <ol className="gal-pairs">
            {pairs.map((pair, i) => (
              <li className="gal-pair" key={pair.id}>
                <span className="gal-num">Pair {i + 1}</span>
                {pair.status !== "showing" && view.available ? <PairOff pair={pair} /> : null}
                <div className="gal-halves">
                  <figure className="gal-half">
                    {pair.beforeShown ? (
                      <img src={galleryPhotoSrc(pair.beforeMediaId)} alt={`Before: ${pair.caption}`} width={320} height={240} loading="lazy" />
                    ) : (
                      <span className="gal-gone">Photo taken down</span>
                    )}
                    <span className="gal-tag" aria-hidden="true">
                      Before
                    </span>
                  </figure>
                  <figure className="gal-half">
                    {pair.afterShown ? (
                      <img src={galleryPhotoSrc(pair.afterMediaId)} alt={`After: ${pair.caption}`} width={320} height={240} loading="lazy" />
                    ) : (
                      <span className="gal-gone">Photo taken down</span>
                    )}
                    <span className="gal-tag" aria-hidden="true">
                      After
                    </span>
                  </figure>
                </div>
                {view.available ? (
                  <form action={captionAction} className="gal-caption-form">
                    <input type="hidden" name="id" value={pair.id} />
                    <label>
                      <span>Caption</span>
                      <input type="text" name="caption" required maxLength={OWNER_GALLERY_CAPTION_MAX} defaultValue={pair.caption} />
                    </label>
                    <button type="submit" className="np-btn np-btn-ghost">
                      Save caption
                    </button>
                  </form>
                ) : (
                  <p className="np-body">{pair.caption}</p>
                )}
                <div className="gal-tools">
                  {view.available && i > 0 ? (
                    <form action={moveAction}>
                      <input type="hidden" name="id" value={pair.id} />
                      <input type="hidden" name="direction" value="up" />
                      <button type="submit" className="np-btn np-btn-ghost">
                        Move up
                      </button>
                    </form>
                  ) : null}
                  {view.available && i < pairs.length - 1 ? (
                    <form action={moveAction}>
                      <input type="hidden" name="id" value={pair.id} />
                      <input type="hidden" name="direction" value="down" />
                      <button type="submit" className="np-btn np-btn-ghost">
                        Move down
                      </button>
                    </form>
                  ) : null}
                  <form action={removeAction}>
                    <input type="hidden" name="id" value={pair.id} />
                    <button type="submit" className="np-btn np-btn-ghost">
                      Take off site
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ol>
        </>
      ) : null}

      {view.available ? (
        <>
          <h3 className="np-h3">Add a pair</h3>
          {befores.length === 0 || afters.length === 0 ? (
            <p className="gal-empty">
              {view.photoLinkOn
                ? "Send before and after photos with your photo link. We look at each one, and the ones we approve show up here to pair."
                : "Your gallery fills from before and after photos of your real jobs. The link to send them from your phone is not switched on yet."}
            </p>
          ) : pairs.length >= view.max ? (
            <p className="gal-empty">Your gallery holds {view.max} pairs. Take one off to add another.</p>
          ) : null}
          {canAdd ? (
            <form action={addAction} className="gal-add">
              <Picks name="before" label="Before photo" photos={befores} picked={draft?.before} />
              <Picks name="after" label="After photo, same job" photos={afters} picked={draft?.after} />
              <label className="gal-cap">
                <span>Caption</span>
                <input type="text" name="caption" required maxLength={OWNER_GALLERY_CAPTION_MAX} placeholder="Tear-off and new roof in Okemos" defaultValue={draft?.caption} />
              </label>
              <p className="np-small">Say what the job was and the town. Leave out the customer&apos;s name, the house number, prices, ratings and words like &quot;best&quot;.</p>
              <button type="submit" className="np-btn np-btn-primary">
                Add pair
              </button>
            </form>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
