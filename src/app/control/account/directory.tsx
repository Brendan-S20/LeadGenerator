import type { ReactElement } from "react";
import type { OwnerDirectoryView } from "@/app/_lib/directory/owner";
import {
  OWNER_AGREE_LABEL,
  OWNER_HEADING,
  OWNER_INTRO,
  OWNER_JOIN_BUTTON,
  OWNER_LISTED_LINE,
  OWNER_MESSAGES,
  OWNER_SAVE_TRADE_BUTTON,
  OWNER_TRADE_LABEL,
  OWNER_WAITING_LINE,
  OWNER_WITHDRAW_BUTTON,
  OWNER_WITHDRAW_NOTE,
  OWNER_WITHDRAWN_LINE,
} from "@/app/_lib/directory/copy";
import { profilePath } from "@/app/_lib/directory/profile";

type Action = (formData: FormData) => Promise<void>;

/** The line for `?directory=`, from fixed copy only. */
export function directoryMessage(value: string | undefined): { readonly tone: "ok" | "error"; readonly line: string } | undefined {
  if (value === undefined || !(value in OWNER_MESSAGES)) return undefined;
  return { tone: value === "listed" || value === "trade" || value === "withdrawn" ? "ok" : "error", line: OWNER_MESSAGES[value]! };
}

export const DIRECTORY_CSS = `
.dir-own{margin:24px 0}
.dir-own .np-h2{margin:0 0 8px}
.dir-note{margin:0 0 12px;font-size:14px;color:var(--np-ink-muted)}
.dir-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.dir-msg p{margin:0}
.dir-msg-ok{border-color:var(--np-accent)}
.dir-msg-error{border-color:var(--np-danger)}
.dir-statement{margin:0 0 12px;padding:12px 14px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.dir-own label{display:block;font-weight:800;margin:0 0 6px}
.dir-own select{min-height:44px;width:100%;max-width:360px;margin:0 0 12px}
.dir-agree{display:grid !important;grid-template-columns:auto 1fr;gap:10px;align-items:center;font-weight:400 !important;min-height:44px}
.dir-agree input{width:20px;height:20px;margin:0}
.dir-own button{min-height:44px}
.dir-status{margin:0 0 12px;font-weight:800}
.dir-own form{margin:0 0 14px}
`;

/**
 * Issue #125: the owner lists the business in the directory, changes its
 * trade, or removes the listing. Plain forms posting to server actions. Not
 * rendered while `DIRECTORY_LIVE` is false.
 */
export function DirectorySection({
  view,
  optInAction,
  withdrawAction,
  message,
}: {
  view: OwnerDirectoryView | null;
  optInAction: Action;
  withdrawAction: Action;
  message?: ReturnType<typeof directoryMessage>;
}): ReactElement | null {
  if (view === null || view.kind === "hidden") return null;
  return (
    <section className="dir-own np-card" id="directory" aria-labelledby="directory-h">
      <style>{DIRECTORY_CSS}</style>
      <h2 className="np-h2" id="directory-h">
        {OWNER_HEADING}
      </h2>
      {message ? (
        <div className={`dir-msg dir-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          <p>{message.line}</p>
        </div>
      ) : null}
      {view.kind === "error" ? (
        <p className="dir-note">We couldn&apos;t load this just now. Try again in a minute.</p>
      ) : (
        <ReadyBody view={view} optInAction={optInAction} withdrawAction={withdrawAction} />
      )}
    </section>
  );
}

function ReadyBody({
  view,
  optInAction,
  withdrawAction,
}: {
  view: Extract<OwnerDirectoryView, { kind: "ready" }>;
  optInAction: Action;
  withdrawAction: Action;
}) {
  const optedIn = view.listing !== null && view.listing.withdrawnAt === null;
  const tradeSelect = (
    <>
      <label htmlFor="directory-trade">{OWNER_TRADE_LABEL}</label>
      <select id="directory-trade" name="trade" required defaultValue={view.selectedTrade ?? ""}>
        <option value="" disabled>
          Choose a trade
        </option>
        {view.trades.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>
    </>
  );
  if (optedIn) {
    return (
      <>
        {view.status?.listed ? (
          <p className="dir-status">
            {OWNER_LISTED_LINE} <a href={profilePath(view.listing!.slug)}>See your listing</a>
          </p>
        ) : (
          <p className="dir-status">{view.status ? (OWNER_WAITING_LINE[view.status.why] ?? OWNER_LISTED_LINE) : OWNER_LISTED_LINE}</p>
        )}
        <form action={optInAction}>
          {tradeSelect}
          <button type="submit" className="np-btn np-btn-secondary">
            {OWNER_SAVE_TRADE_BUTTON}
          </button>
        </form>
        <form action={withdrawAction}>
          <p className="dir-note">{OWNER_WITHDRAW_NOTE}</p>
          <button type="submit" className="np-btn np-btn-secondary">
            {OWNER_WITHDRAW_BUTTON}
          </button>
        </form>
      </>
    );
  }
  return (
    <>
      {view.listing?.withdrawnAt ? <p className="dir-status">{OWNER_WITHDRAWN_LINE}</p> : null}
      <p className="np-body dir-note">{OWNER_INTRO}</p>
      <form action={optInAction}>
        {tradeSelect}
        <p className="dir-statement">{view.statement}</p>
        <label className="dir-agree">
          <input type="checkbox" name="agree" value="yes" required />
          <span>{OWNER_AGREE_LABEL}</span>
        </label>
        <button type="submit" className="np-btn np-btn-primary">
          {OWNER_JOIN_BUTTON}
        </button>
      </form>
    </>
  );
}
