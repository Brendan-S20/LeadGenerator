import type { ReactNode } from "react";
import type { PendingUploadsView } from "@/app/_lib/ops/uploads";
import type { OwnerUploadOpsRow } from "@/app/_lib/ops/uploads-reads";
import { OPS_GALLERY_STATUS_TEXT, type OpsGalleryRow } from "@/app/_lib/ops/owner-gallery";
import type { OwnerReviewStatus } from "@/lib/providers/db/types";
import { heroFloorProblem, OWNER_FLOORS, peopleFloorProblem } from "@/lib/design/owner-positions";
import { Badge, EmptyState, PageHead } from "@/app/control/ops/_components/page-head";
import { AccessNote, type AccessSession } from "@/app/control/ops/_components/access-note";
import type { NavFlags } from "@/app/control/ops/_components/ops-nav";
import { MEDIA_CSS, MediaFilters, MediaGrid, ReviewPanel, reviewHref, Thumb, type MediaCardProps, type MediaThumb } from "./media-review";

/**
 * /ops/media/uploads and /ops/media/gallery as thumbnails and one review
 * view (issue #171). The pages read; these lay out, so a test renders them.
 *
 * Every check the old pages carried is kept: a pending photo is approved
 * only with its explicit confirm line ticked (the promote puts it live),
 * reject goes through its confirm page, withdraw through the typed-slug
 * confirm, all to the same `/ops/uploads/act` and confirm routes. The
 * thumbnail is the existing operator route (`/ops/uploads/<slug>/<id>`),
 * which serves an approved photo's 640 rendition or the store's read-only
 * thumbnail of a pending master and nothing else; a rejected photo's bytes
 * are deleted and a withdrawn one is not served, so both show a placeholder.
 * Owner photos never leave this review (INV-14 ruling): nothing here links
 * them anywhere but the operator's own routes.
 */

export type UploadFilter = OwnerReviewStatus;
export const UPLOAD_FILTERS: readonly { readonly id: UploadFilter; readonly label: string }[] = [
  { id: "pending", label: "Pending" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
  { id: "withdrawn", label: "Withdrawn" },
];

export function parseUploadFilter(value: unknown): UploadFilter {
  return UPLOAD_FILTERS.some((f) => f.id === value) ? (value as UploadFilter) : "pending";
}

const TONE: Readonly<Record<OwnerReviewStatus, "ok" | "bad" | "ink" | "muted">> = { pending: "ink", approved: "ok", rejected: "bad", withdrawn: "muted" };
const WORD: Readonly<Record<OwnerReviewStatus, string>> = { pending: "Pending", approved: "Approved", rejected: "Rejected", withdrawn: "Withdrawn" };

const UPLOADS = "/ops/media/uploads";
const GALLERY = "/ops/media/gallery";

export interface WriteControls extends AccessSession {
  readonly csrf: string;
}

export interface ThumbAvailability {
  readonly pending: boolean;
  readonly approved: boolean;
}

const thumbSrc = (slug: string, mediaId: string) => `/ops/uploads/${slug}/${mediaId}`;
const day = (iso: string) => iso.slice(0, 10);
const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;

function ownerThumb(photo: OwnerUploadOpsRow, business: string, thumbs: ThumbAvailability): MediaThumb {
  const alt = `${photo.slot} photo from ${business}`;
  if (photo.reviewStatus === "rejected") return { src: null, alt, none: "Deleted when it was rejected" };
  if (photo.reviewStatus === "withdrawn") return { src: null, alt, none: "Taken off the site; not shown here" };
  if (photo.reviewStatus === "pending" && !thumbs.pending) return { src: null, alt, none: "No preview until the store's review thumbnail is wired" };
  if (photo.reviewStatus === "approved" && !thumbs.approved) return { src: null, alt, none: "Preview not available in this process" };
  return { src: thumbSrc(photo.slug, photo.mediaId), alt };
}

/** The size floor the slot is held to when it is placed (ADR-0019 decision 7), as words. */
export function slotFloorLine(photo: Pick<OwnerUploadOpsRow, "slot" | "width" | "height">): string {
  const slot = photo.slot;
  if (slot === "hero" || slot.endsWith("hero")) {
    const problem = heroFloorProblem(photo);
    return `Hero floor (long edge ${OWNER_FLOORS.hero.minLongEdge} px, width over height ${OWNER_FLOORS.hero.minAspect} to ${OWNER_FLOORS.hero.maxAspect}): ${problem ? `not met, ${problem}, so the hero shows the designed panel instead` : "met"}.`;
  }
  if (slot.includes("before") || slot.includes("after")) {
    const long = Math.max(photo.width, photo.height);
    return `Before and after floor (long edge ${OWNER_FLOORS.pair.minLongEdge} px, both halves the same orientation): this half ${long >= OWNER_FLOORS.pair.minLongEdge ? "meets the long edge" : `is under it at ${long} px`}.`;
  }
  if (slot === "crew" || slot === "person" || slot.startsWith("team")) {
    const problem = peopleFloorProblem(photo);
    return `People floor (short edge ${OWNER_FLOORS.people.minShortEdge} px, portrait or square): ${problem ? `not met, ${problem}` : "met"}.`;
  }
  return "No size floor applies to this slot.";
}

/** ADR-0019 decision 6: what review is for, because no machine catches it reliably. */
export const OWNER_REVIEW_RULE =
  "Reject a photo that is a forwarded link or not the business's own, shows a customer's face or a house number, has a patient in frame (INV-12), or carries another firm's watermark.";

export interface UploadsMediaProps {
  readonly views: Readonly<Record<OwnerReviewStatus, PendingUploadsView>>;
  readonly filter: UploadFilter;
  readonly reviewId: string | null;
  readonly names: ReadonlyMap<string, string>;
  /** Gallery pairs, to say when a photo is half of one. */
  readonly gallery: readonly OpsGalleryRow[];
  readonly thumbs: ThumbAvailability;
  readonly write: WriteControls | null;
  readonly banners?: readonly { readonly text: ReactNode; readonly bad?: boolean }[];
  readonly flags?: NavFlags;
  /** Issue #257: "<slug>/<media id>" for every photo with an open hold. Omitted, none. */
  readonly held?: ReadonlySet<string>;
}

/** Issue #257: a held photo's badge, beside its review status. */
function StatusBadges({ photo, held }: { photo: OwnerUploadOpsRow; held: boolean }) {
  return (
    <>
      <Badge tone={TONE[photo.reviewStatus]}>{WORD[photo.reviewStatus]}</Badge>
      {held ? (
        <>
          {" "}
          <Badge tone="bad">Held</Badge>
        </>
      ) : null}
    </>
  );
}

export function UploadsMediaView({ views, filter, reviewId, names, gallery, thumbs, write, banners = [], flags, held = new Set() }: UploadsMediaProps) {
  const isHeld = (p: OwnerUploadOpsRow) => held.has(`${p.slug}/${p.mediaId}`);
  const current = views[filter];
  const nameOf = (slug: string) => names.get(slug) ?? slug;
  const head = (
    <PageHead
      current={UPLOADS}
      title="Owner uploads"
      purpose="Photos owners uploaded for their own sites. Open one to see it with where it goes, its source and the rule that applies, then decide."
      aside={<AccessNote write={write} pageHasActions={true} />}
      flags={flags}
    />
  );
  const bannerNodes = banners.map((b, i) => (
    <p key={i} className={`ops-banner${b.bad ? " ops-banner-audit" : ""}`} role={b.bad ? "alert" : "status"}>
      {b.text}
    </p>
  ));
  if (current.state === "not_wired") {
    return (
      <main>
        <style>{MEDIA_CSS}</style>
        {head}
        {bannerNodes}
        <EmptyState title="Owner photos cannot be read here." next="The database adapter does not carry the owner photo tables yet, so there is nothing to review." />
      </main>
    );
  }
  const all = (Object.values(views) as PendingUploadsView[]).flatMap((v) => (v.state === "ready" ? v.tenants.flatMap((t) => t.photos) : []));
  const selected = reviewId ? (all.find((p) => p.mediaId === reviewId) ?? null) : null;
  const links = UPLOAD_FILTERS.map((f) => {
    const v = views[f.id];
    return { id: f.id, label: f.label, count: v.state === "ready" ? v.total : null, href: `${UPLOADS}?status=${f.id}` };
  });
  return (
    <main>
      <style>{MEDIA_CSS}</style>
      {head}
      {bannerNodes}
      {write ? (
        <p className="ops-note">
          To ask an owner for photos, open the business in <a href="/ops/businesses">Businesses</a> and choose Send photo link. The next page shows the email
          before anything is sent.
        </p>
      ) : null}
      <MediaFilters label="Filter owner uploads by status" links={links} current={filter} />
      <div className={`media-layout${selected ? " has-review" : ""}`}>
        {selected ? (
          <UploadReview photo={selected} filter={filter} business={nameOf(selected.slug)} gallery={gallery} thumbs={thumbs} write={write} held={isHeld(selected)} />
        ) : null}
        <div>
          {current.tenants.length === 0 ? (
            <EmptyState
              title={`No ${WORD[filter].toLowerCase()} owner photos.`}
              next={filter === "pending" ? "Nothing is waiting for review. Photos arrive when an owner uses their photo link." : "Pick another status above."}
            />
          ) : (
            current.tenants.map((tenant) => {
              const cards: MediaCardProps[] = tenant.photos.map((photo) => ({
                key: photo.mediaId,
                href: reviewHref(UPLOADS, filter, photo.mediaId),
                selected: photo.mediaId === selected?.mediaId,
                thumb: ownerThumb(photo, nameOf(tenant.slug), thumbs),
                title: slotWords(photo.slot),
                sub: `${photo.width} x ${photo.height}, arrived ${day(photo.createdAt)}`,
                status: <StatusBadges photo={photo} held={isHeld(photo)} />,
                cta: photo.reviewStatus === "pending" ? "Review" : "Open",
              }));
              return (
                <section key={tenant.slug} className="media-group" aria-labelledby={`uploads-${tenant.slug}`}>
                  <h2 id={`uploads-${tenant.slug}`}>
                    <a href={`/ops/prospects/${tenant.slug}`}>{nameOf(tenant.slug)}</a>
                  </h2>
                  <p className="media-rule-line">
                    {tenant.photos.length} {WORD[filter].toLowerCase()}. {OWNER_REVIEW_RULE}
                  </p>
                  <MediaGrid cards={cards} label={`${nameOf(tenant.slug)} photos`} />
                </section>
              );
            })
          )}
        </div>
      </div>
    </main>
  );
}

function slotWords(slot: string): string {
  const s = slot.replace(/_/g, " ");
  return `${s.charAt(0).toUpperCase()}${s.slice(1)} photo`;
}

function UploadReview({
  photo,
  filter,
  business,
  gallery,
  thumbs,
  write,
  held = false,
}: {
  photo: OwnerUploadOpsRow;
  filter: UploadFilter;
  business: string;
  gallery: readonly OpsGalleryRow[];
  thumbs: ThumbAvailability;
  write: WriteControls | null;
  held?: boolean;
}) {
  const image = ownerThumb(photo, business, thumbs);
  const pair = gallery.find((g) => g.pair.slug === photo.slug && (g.pair.beforeMediaId === photo.mediaId || g.pair.afterMediaId === photo.mediaId));
  const placed: Record<OwnerReviewStatus, string> = {
    pending: `Goes on ${business}'s site in the ${slotWords(photo.slot).toLowerCase()} slot when approved. Approving puts it live.`,
    approved: `On ${business}'s site, ${slotWords(photo.slot).toLowerCase()} slot.`,
    rejected: "Never placed. The stored photo was deleted on reject.",
    withdrawn: `Taken off ${business}'s site.`,
  };
  return (
    <ReviewPanel
      heading={`${slotWords(photo.slot)}, ${business}`}
      status={<StatusBadges photo={photo} held={held} />}
      closeHref={`${UPLOADS}?status=${filter}`}
      image={image}
      links={
        image.src ? (
          <a className="ops-btn ops-btn-s" href={image.src} target="_blank" rel="noreferrer">
            Open the preview in a new tab
          </a>
        ) : null
      }
      facts={[
        {
          title: "Where it is used",
          body: (
            <ul>
              <li>{placed[photo.reviewStatus]}</li>
              {pair ? (
                <li>
                  Half of a before and after pair in the owner gallery: &ldquo;{pair.pair.caption}&rdquo;, {OPS_GALLERY_STATUS_TEXT[pair.status]}.
                </li>
              ) : null}
            </ul>
          ),
        },
        {
          title: "Source and license",
          body: (
            <ul>
              <li>Uploaded by the owner of {business} through their photo link, {day(photo.createdAt)}.</li>
              <li>The owner&apos;s own photo, used only on their own site under the site photos permission they granted at upload.</li>
              <li>
                Master {photo.width} x {photo.height}, {kb(photo.bytes)}, re-encoded with no metadata. The preview here is the 640 px rendition (approved) or the
                store&apos;s review thumbnail (pending).
              </li>
            </ul>
          ),
        },
        {
          title: "The rule that applies",
          rule: true,
          body: (
            <ul>
              <li>{OWNER_REVIEW_RULE}</li>
              <li>{slotFloorLine(photo)}</li>
              <li>Owner photos never leave this review: not into marketing, outbound, email, docs, fixtures or a model.</li>
            </ul>
          ),
        },
      ]}
      decide={<UploadDecision photo={photo} write={write} held={held} />}
    />
  );
}

function UploadDecision({ photo, write, held = false }: { photo: OwnerUploadOpsRow; write: WriteControls | null; held?: boolean }) {
  if (!write) {
    return (
      <p className="ops-note" style={{ margin: 0 }}>
        View only. Sign in as a named operator to approve, reject or withdraw.
      </p>
    );
  }
  if (photo.reviewStatus === "pending") {
    return (
      <>
        <form action="/ops/uploads/act" method="post" className="ops-act">
          <input type="hidden" name="action" value="approve" />
          <input type="hidden" name="slug" value={photo.slug} />
          <input type="hidden" name="id" value={photo.mediaId} />
          <input type="hidden" name="csrf" value={write.csrf} />
          <label>
            <input type="checkbox" name="confirm" value="1" required />
            <span>I have opened this photo at full size and confirm it goes live on {photo.slug}&apos;s site.</span>
          </label>
          <button type="submit">Approve and publish</button>
        </form>
        <div className="media-decide-row">
          <a className="media-danger" href={`/ops/uploads/confirm?action=reject&slug=${photo.slug}&id=${photo.mediaId}`}>
            Reject
          </a>
        </div>
      </>
    );
  }
  if (photo.reviewStatus === "approved") {
    return (
      <>
        <p className="ops-note" style={{ margin: "0 0 4px" }}>
          Withdraw takes it off the live site and asks you to type the business&apos;s slug first.
        </p>
        <div className="media-decide-row">
          <a className="media-danger" href={`/ops/uploads/confirm?action=withdraw&slug=${photo.slug}&id=${photo.mediaId}`}>
            Withdraw
          </a>
        </div>
        <HoldControl photo={photo} write={write} held={held} />
      </>
    );
  }
  return null;
}

/**
 * Issue #257: hold this photo by hand, for a complaint that came in by
 * email. The site shows a plain placeholder in its place from the next page
 * view; the hold shows in the Work queue, where Restore puts it back. Posts
 * to the allowlisted `/ops/publishing/act`. Operator-only words.
 */
function HoldControl({ photo, write, held }: { photo: OwnerUploadOpsRow; write: WriteControls; held: boolean }) {
  if (held) {
    return (
      <p className="ops-note" style={{ margin: "8px 0 0" }}>
        Held: the site shows a plain placeholder in its place. Restore or remove it from the <a href="/ops/work">Work queue</a>.
      </p>
    );
  }
  return (
    <form action="/ops/publishing/act" method="post" className="ops-act" style={{ marginTop: 8 }}>
      <input type="hidden" name="action" value="photo_hold" />
      <input type="hidden" name="slug" value={photo.slug} />
      <input type="hidden" name="mediaId" value={photo.mediaId} />
      <input type="hidden" name="csrf" value={write.csrf} />
      <label htmlFor={`hold-reason-${photo.mediaId}`}>Reason for the hold (who asked, and how)</label>
      <input
        id={`hold-reason-${photo.mediaId}`}
        name="reason"
        type="text"
        maxLength={500}
        required
        style={{ display: "block", width: "100%", minHeight: 40, padding: "0 10px", margin: "4px 0 8px", font: "inherit" }}
      />
      <button type="submit">Hold this photo</button>
    </form>
  );
}

// ------------------------------------------------------------ the gallery

export type GalleryFilter = "showing" | "hidden";
export function parseGalleryFilter(value: unknown): GalleryFilter | "all" {
  return value === "showing" || value === "hidden" ? value : "all";
}

const withdrawHref = (slug: string, mediaId: string) =>
  `/ops/uploads/confirm?action=withdraw&slug=${encodeURIComponent(slug)}&id=${encodeURIComponent(mediaId)}`;

export interface GalleryMediaProps {
  readonly rows: readonly OpsGalleryRow[];
  readonly filter: GalleryFilter | "all";
  readonly reviewId: string | null;
  readonly names: ReadonlyMap<string, string>;
  readonly approvedThumbs: boolean;
  readonly write: AccessSession | null;
  readonly flags?: NavFlags;
}

/**
 * The owner gallery's before and after pairs, side by side. Read only, as it
 * was: a pair shows on a site only on a plan that carries the gallery, with
 * both photos approved under a live grant and the caption passing the claims
 * check, and this view says which of those stops a pair that is not showing.
 * Taking a photo down is the owner upload withdraw, through its typed-slug
 * confirm; its pair leaves the site on the next request.
 */
export function GalleryMediaView({ rows, filter, reviewId, names, approvedThumbs, write, flags }: GalleryMediaProps) {
  const nameOf = (slug: string) => names.get(slug) ?? slug;
  const showing = rows.filter((r) => r.status === "showing");
  const shown = filter === "all" ? rows : filter === "showing" ? showing : rows.filter((r) => r.status !== "showing");
  const selected = reviewId ? (rows.find((r) => r.pair.id === reviewId) ?? null) : null;
  const half = (slug: string, mediaId: string, label: string): MediaThumb =>
    approvedThumbs ? { src: thumbSrc(slug, mediaId), alt: `${label} photo from ${nameOf(slug)}` } : { src: null, alt: label, none: "Preview not available in this process" };
  const links = [
    { id: "all", label: "All pairs", count: rows.length, href: GALLERY },
    { id: "showing", label: "Showing", count: showing.length, href: `${GALLERY}?status=showing` },
    { id: "hidden", label: "Not shown", count: rows.length - showing.length, href: `${GALLERY}?status=hidden` },
  ];
  return (
    <main>
      <style>{MEDIA_CSS}</style>
      <PageHead
        current={GALLERY}
        title="Owner gallery"
        purpose="Before and after pairs owners made in their account, and whether a visitor sees each one now."
        aside={<AccessNote write={write} pageHasActions={true} />}
        flags={flags}
      />
      <p className="ops-note">
        A pair shows only on a Growth or Command plan, with both photos approved under a live grant and the caption passing the claims check against the
        current record. To take a pair down, withdraw one of its photos.
      </p>
      <MediaFilters label="Filter gallery pairs" links={links} current={filter} />
      <div className={`media-layout${selected ? " has-review" : ""}`}>
        {selected ? (
          <ReviewPanel
            heading={`Pair from ${nameOf(selected.pair.slug)}`}
            status={selected.status === "showing" ? <Badge tone="ok">Showing</Badge> : <Badge>Not shown</Badge>}
            closeHref={filter === "all" ? GALLERY : `${GALLERY}?status=${filter}`}
            image={half(selected.pair.slug, selected.pair.afterMediaId, "After")}
            links={
              <>
                <span className="media-card-sub" style={{ width: "100%" }}>
                  Above, the after photo. Below, the before photo.
                </span>
                <Thumb thumb={half(selected.pair.slug, selected.pair.beforeMediaId, "Before")} />
              </>
            }
            facts={[
              { title: "Where it is used", body: <p>{selected.status === "showing" ? `The gallery band on ${nameOf(selected.pair.slug)}'s site.` : `Not on the site: ${OPS_GALLERY_STATUS_TEXT[selected.status].replace(/^not shown: /, "")}.`}</p> },
              {
                title: "Source and license",
                body: (
                  <ul>
                    <li>Both photos are the owner&apos;s own uploads, approved in Owner uploads.</li>
                    <li>Caption in the owner&apos;s words: &ldquo;{selected.pair.caption}&rdquo;</li>
                  </ul>
                ),
              },
              {
                title: "The rule that applies",
                rule: true,
                body: (
                  <ul>
                    <li>Shown only on a plan that carries the gallery (Growth or Command).</li>
                    <li>The caption must pass the claims check against the business&apos;s confirmed record.</li>
                    <li>Both halves at least {OWNER_FLOORS.pair.minLongEdge} px on the long edge, in the same orientation.</li>
                  </ul>
                ),
              },
            ]}
            decide={
              write ? (
                <div className="media-decide-row">
                  <a className="media-danger" href={withdrawHref(selected.pair.slug, selected.pair.beforeMediaId)}>
                    Withdraw before
                  </a>
                  <a className="media-danger" href={withdrawHref(selected.pair.slug, selected.pair.afterMediaId)}>
                    Withdraw after
                  </a>
                </div>
              ) : (
                <p className="ops-note" style={{ margin: 0 }}>
                  View only. Sign in as a named operator to withdraw a photo.
                </p>
              )
            }
          />
        ) : null}
        <div>
          {shown.length === 0 ? (
            <EmptyState title="No pairs here." next="Pairs appear when a Growth or Command owner makes one in their account." />
          ) : (
            <MediaGrid
              label="Gallery pairs"
              cards={shown.map((r) => ({
                key: r.pair.id,
                href: `${GALLERY}?${filter === "all" ? "" : `status=${filter}&`}review=${r.pair.id}#review`,
                selected: r.pair.id === selected?.pair.id,
                thumb: half(r.pair.slug, r.pair.afterMediaId, "After"),
                title: nameOf(r.pair.slug),
                sub: r.pair.caption,
                status: r.status === "showing" ? <Badge tone="ok">Showing</Badge> : <Badge>Not shown</Badge>,
                cta: "Open",
              }))}
            />
          )}
        </div>
      </div>
    </main>
  );
}
