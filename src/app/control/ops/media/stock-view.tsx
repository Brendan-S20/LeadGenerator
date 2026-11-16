import type { ReactNode } from "react";
import type { StockLibraryView } from "@/app/_lib/ops/stock";
import { stockAttestation } from "@/app/_lib/media/stock-record";
import type { StockPhotoRow, StockPhotoStatus } from "@/app/_lib/media/stock-tables";
import { stockPreviewable, stockPreviewHref } from "@/app/_lib/ops/stock-preview";
import { stockFloorsPass } from "@/lib/providers/db/rules";
import type { PackId } from "@/lib/industry/packs";
import { Badge, EmptyState, PageHead } from "@/app/control/ops/_components/page-head";
import { AccessNote, type AccessSession } from "@/app/control/ops/_components/access-note";
import type { NavFlags } from "@/app/control/ops/_components/ops-nav";
import { BYTES_RETRY_LINE, STOCK_WITHDRAW_REASON_LABELS, type BytesBanner } from "@/app/control/ops/stock/banners";
import { MEDIA_CSS, MediaFilters, MediaGrid, ReviewPanel, reviewHref, type MediaCardProps, type MediaThumb } from "./media-review";

/**
 * /ops/media, the stock library as thumbnails (issue #171). The page reads;
 * this lays it out, so a test renders it. Every rule the old table carried is
 * kept and moved into the review view: the subject's refuse-if line, the
 * trades an approval attests for, the bound-3 attestation verbatim on the
 * approve form, the confirm step for reject and withdraw, and the refusal to
 * approve a row off the allowlist (the act route and the CLI refuse it too).
 */

export type StockFilter = StockPhotoStatus;
export const STOCK_FILTERS: readonly { readonly id: StockFilter; readonly label: string }[] = [
  { id: "pending", label: "Pending" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
  { id: "withdrawn", label: "Withdrawn" },
];

export function parseStockFilter(value: unknown): StockFilter {
  return STOCK_FILTERS.some((f) => f.id === value) ? (value as StockFilter) : "pending";
}

const STATUS_TONE: Readonly<Record<StockPhotoStatus, "ok" | "bad" | "ink" | "muted">> = {
  pending: "ink",
  approved: "ok",
  rejected: "bad",
  withdrawn: "muted",
};

const STATUS_WORD: Readonly<Record<StockPhotoStatus, string>> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

const REASON = new Map(STOCK_WITHDRAW_REASON_LABELS);
const BASE = "/ops/media";

interface Located {
  readonly photo: StockPhotoRow;
  readonly pack: { readonly id: PackId; readonly label: string; readonly examples: readonly string[] } | null;
  readonly subject: { readonly id: string; readonly query: string; readonly alt: string; readonly rejectIf: string } | null;
}

function locate(view: Extract<StockLibraryView, { state: "ready" }>): Located[] {
  const out: Located[] = [];
  for (const pack of view.packs) {
    for (const subject of pack.subjects) {
      for (const photo of subject.photos) out.push({ photo, pack: { id: pack.pack, label: pack.label, examples: pack.examples }, subject });
    }
  }
  for (const photo of view.offList) out.push({ photo, pack: null, subject: null });
  return out;
}

function thumbOf(photo: StockPhotoRow, previews: boolean, file: "640.webp" | "1280.webp"): MediaThumb {
  const alt = `Stock photo ${photo.providerPhotoId} by ${photo.photographerName}`;
  if (!stockPreviewable(photo.status)) return { src: null, alt, none: "Image deleted when it was rejected" };
  if (!previews) return { src: null, alt, none: "Preview not available in this process" };
  return { src: stockPreviewHref(photo.id, file), alt };
}

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "not recorded");

export interface StockMediaProps {
  readonly view: StockLibraryView;
  readonly filter: StockFilter;
  readonly reviewId: string | null;
  /** The businesses the reviewed photo is placed on, by name, or null when not read. */
  readonly usage: readonly string[] | null;
  readonly write: (AccessSession & { readonly csrf: string }) | null;
  /** Whether the stored renditions can be read in this process. */
  readonly previews: boolean;
  readonly banners?: { readonly bytes?: BytesBanner | null; readonly takedown?: string | null; readonly audit?: string | null };
  readonly flags?: NavFlags;
}

export function StockMediaView({ view, filter, reviewId, usage, write, previews, banners = {}, flags }: StockMediaProps) {
  const head = (
    <PageHead
      current={BASE}
      title="Stock library"
      purpose="Every stock photo as a thumbnail. Open one to see it large with its source, license, where it is used and the rule that applies, then decide."
      aside={<AccessNote write={write} pageHasActions={true} />}
      flags={flags}
    />
  );
  const bannerNodes = (
    <>
      {banners.bytes ? (
        <p className="ops-banner" role="alert">
          {banners.bytes.text}
          {banners.bytes.retryHref ? (
            <>
              {" "}
              <a href={banners.bytes.retryHref}>{BYTES_RETRY_LINE}</a>
            </>
          ) : null}
        </p>
      ) : null}
      {banners.takedown ? (
        <p className="ops-banner" role="status">
          {banners.takedown}
        </p>
      ) : null}
      {banners.audit ? (
        <p className="ops-banner" role="alert">
          {banners.audit}
        </p>
      ) : null}
    </>
  );
  const provider = (
    <p className="ops-note">
      <a className="ops-btn ops-btn-s" href={view.providerLink.url} rel="noreferrer">
        {view.providerLink.label}
      </a>
    </p>
  );

  if (view.state === "files") {
    return (
      <main>
        <style>{MEDIA_CSS}</style>
        {head}
        {bannerNodes}
        {provider}
        <EmptyState title="The stock library is not in this backend." next="Stock photos live in the database only. This console is reading local files, so there is nothing to review here." />
      </main>
    );
  }

  const all = locate(view);
  const shown = all.filter((l) => l.photo.status === filter);
  const selected = reviewId ? (all.find((l) => l.photo.id === reviewId) ?? null) : null;
  const links = STOCK_FILTERS.map((f) => ({ id: f.id, label: f.label, count: view.counts[f.id], href: `${BASE}?status=${f.id}` }));
  const emptySubjects = view.packs.flatMap((p) => p.subjects.filter((s) => s.photos.length === 0).map((s) => ({ pack: p, subject: s })));

  return (
    <main>
      <style>{MEDIA_CSS}</style>
      {head}
      {bannerNodes}
      {provider}
      <MediaFilters label="Filter stock photos by status" links={links} current={filter} />

      <div className={`media-layout${selected ? " has-review" : ""}`}>
        {selected ? <StockReview located={selected} filter={filter} usage={usage} write={write} previews={previews} /> : null}
        <div>
          {shown.length === 0 ? (
            <EmptyState
              title={`No ${STATUS_WORD[filter].toLowerCase()} stock photos.`}
              next={filter === "pending" ? "Nothing is waiting for review. New photos arrive by operator search from Pexels." : "Pick another status above."}
            />
          ) : (
            <StockGroups shown={shown} filter={filter} selectedId={selected?.photo.id ?? null} previews={previews} />
          )}
        </div>
      </div>

      {emptySubjects.length > 0 ? (
        <details className="ops-diag" style={{ marginTop: 24 }}>
          <summary>Diagnostics: {emptySubjects.length} subjects with no photos fetched</summary>
          <div>
            <ul className="ops-note" style={{ margin: "8px 0 0", paddingLeft: 18 }}>
              {emptySubjects.map(({ pack, subject }) => (
                <li key={`${pack.pack}-${subject.id}`}>
                  {pack.label}, {subject.id}: <span className="ops-mono">npm run stock -- fetch {pack.pack} {subject.id}</span>
                </li>
              ))}
            </ul>
          </div>
        </details>
      ) : null}
    </main>
  );
}

function StockGroups({ shown, filter, selectedId, previews }: { shown: readonly Located[]; filter: StockFilter; selectedId: string | null; previews: boolean }) {
  const groups = new Map<string, Located[]>();
  for (const l of shown) {
    const key = l.pack && l.subject ? `${l.pack.id}/${l.subject.id}` : "off-list";
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  return (
    <>
      {[...groups.entries()].map(([key, items]) => {
        const first = items[0]!;
        const cards: MediaCardProps[] = items.map(({ photo }) => ({
          key: photo.id,
          href: reviewHref(BASE, filter, photo.id),
          selected: photo.id === selectedId,
          thumb: thumbOf(photo, previews, "640.webp"),
          title: `Photo ${photo.providerPhotoId}`,
          sub: `${photo.photographerName}, ${photo.width} x ${photo.height}`,
          status: <Badge tone={STATUS_TONE[photo.status]}>{STATUS_WORD[photo.status]}</Badge>,
          cta: photo.status === "pending" ? "Review" : "Open",
        }));
        return (
          <section key={key} className="media-group" aria-labelledby={`stock-${key.replace("/", "-")}`}>
            <h2 id={`stock-${key.replace("/", "-")}`}>{first.pack && first.subject ? `${first.pack.label}: ${first.subject.query}` : "Off the allowlist"}</h2>
            <p className="media-rule-line">
              {first.subject ? (
                <>
                  <strong>Reject if:</strong> {first.subject.rejectIf}
                </>
              ) : (
                "These rows name a pack or subject the atmosphere allowlist no longer carries. The console and the CLI both refuse to approve them."
              )}
            </p>
            <MediaGrid cards={cards} label={first.subject ? `${first.subject.query} photos` : "Off the allowlist"} />
          </section>
        );
      })}
    </>
  );
}

function StockReview({
  located,
  filter,
  usage,
  write,
  previews,
}: {
  located: Located;
  filter: StockFilter;
  usage: readonly string[] | null;
  write: (AccessSession & { readonly csrf: string }) | null;
  previews: boolean;
}) {
  const { photo, pack, subject } = located;
  const floors = stockFloorsPass(photo.width, photo.height);
  const full = stockPreviewable(photo.status) && previews;
  const usedOn: ReactNode =
    usage === null ? (
      <p>Not read.</p>
    ) : usage.length === 0 ? (
      <p>{photo.status === "pending" ? "On no site. Only an approved photo is ever placed." : "On no site right now."}</p>
    ) : (
      <ul>
        {usage.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
    );
  const reason = photo.withdrawReason ? REASON.get(photo.withdrawReason) : null;
  return (
    <ReviewPanel
      heading={`Photo ${photo.providerPhotoId}${subject ? `, ${subject.query}` : ""}`}
      status={<Badge tone={STATUS_TONE[photo.status]}>{STATUS_WORD[photo.status]}</Badge>}
      closeHref={`${BASE}?status=${filter}`}
      image={thumbOf(photo, previews, "1280.webp")}
      links={
        <>
          {full ? (
            <a className="ops-btn ops-btn-s" href={stockPreviewHref(photo.id, "1920.webp")} target="_blank" rel="noreferrer">
              Open full size (1920 px)
            </a>
          ) : null}
          <a className="ops-btn ops-btn-s" href={photo.providerPageUrl} target="_blank" rel="noreferrer">
            Open the original on Pexels
          </a>
        </>
      }
      facts={[
        { title: "Where it is used", body: usedOn },
        {
          title: "Source and license",
          body: (
            <ul>
              <li>
                Pexels photo by{" "}
                <a href={photo.photographerUrl} rel="noreferrer">
                  {photo.photographerName}
                </a>
                , {photo.width} x {photo.height}
              </li>
              <li>
                <a href={photo.termsUrl} rel="noreferrer">
                  {photo.licenseName}
                </a>
                , terms version {photo.termsVersion}, read on {photo.termsReadOn}
              </li>
              <li>Fetched {day(photo.retrievedAt)} by operator search, stored in our private bucket</li>
              <li>
                {photo.reviewedBy ? `Reviewed by ${photo.reviewedBy} on ${day(photo.reviewedAt)}` : "Not reviewed yet"}
                {photo.withdrawnAt ? `. Withdrawn by ${photo.withdrawnBy ?? "an operator"} on ${day(photo.withdrawnAt)}${reason ? `: ${reason}` : ""}` : ""}
              </li>
            </ul>
          ),
        },
        {
          title: "The rule that applies",
          rule: true,
          body: pack && subject ? (
            <ul>
              <li>
                <strong>Reject if:</strong> {subject.rejectIf}
              </li>
              <li>Approving attests for these trades ({pack.label}): {pack.examples.join(", ")}.</li>
              <li>Alt text on the site: {photo.altText}</li>
              <li>
                Library floor (at least 2400 px wide, width over height 1.3 to 2.0): {floors ? "met" : "not met, so it cannot be approved"}.
              </li>
              <li>Open it at full size before you approve it.</li>
            </ul>
          ) : (
            <p>Off the allowlist: never approvable. The act route and the CLI refuse it.</p>
          ),
        },
      ]}
      decide={<StockDecision photo={photo} pack={pack?.id ?? null} write={write} />}
    />
  );
}

function StockDecision({ photo, pack, write }: { photo: StockPhotoRow; pack: PackId | null; write: (AccessSession & { readonly csrf: string }) | null }) {
  if (!write) {
    return (
      <p className="ops-note" style={{ margin: 0 }}>
        View only. Sign in as a named operator to approve, reject or withdraw.
      </p>
    );
  }
  if (photo.status === "pending" && pack !== null) {
    return (
      <>
        <form action="/ops/stock/act" method="post" className="ops-act">
          <input type="hidden" name="action" value="approve" />
          <input type="hidden" name="id" value={photo.id} />
          <input type="hidden" name="csrf" value={write.csrf} />
          <label>
            <input type="checkbox" name="attest" value="1" required />
            <span>{stockAttestation(pack, write.operator.displayName, photo.altText)}</span>
          </label>
          <button type="submit">Approve</button>
        </form>
        <div className="media-decide-row">
          <a className="media-danger" href={`/ops/stock/confirm?action=reject&id=${photo.id}`}>
            Reject
          </a>
        </div>
      </>
    );
  }
  if (photo.status === "approved") {
    return (
      <>
        <p className="ops-note" style={{ margin: "0 0 4px" }}>
          Withdraw takes it off every site that uses it and asks you for a reason first.
        </p>
        <div className="media-decide-row">
          <a className="media-danger" href={`/ops/stock/confirm?action=withdraw&id=${photo.id}`}>
            Withdraw
          </a>
        </div>
      </>
    );
  }
  return null;
}
