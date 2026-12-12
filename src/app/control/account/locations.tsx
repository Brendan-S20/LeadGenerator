import type { OwnerLocationItem, OwnerLocationsView } from "@/app/_lib/locations/owner";

/**
 * Issue #71: the owner's locations in /account. Command only, behind
 * LOCATIONS_LIVE (false: the page passes null and nothing renders). Location 1
 * is the business facts; only its Google profile id is set here. Location 2
 * is the owner's own entry. No street is asked for or shown.
 */

type Action = (formData: FormData) => Promise<void>;

export const LOCATIONS_CSS = `
.locations-own{margin:24px 0}
.locations-own .np-eyebrow{margin:0 0 4px;color:var(--np-accent)}
.locations-own .np-h2{margin:0 0 8px}
.lc-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-line)}
.lc-msg p{margin:0}
.lc-msg-ok{border-color:var(--np-accent)}
.lc-msg-error{border-color:var(--np-danger)}
.lc-list{list-style:none;margin:0 0 16px;padding:0;display:grid;gap:12px}
.lc-item{border:1px solid var(--np-line);border-radius:var(--np-radius-s);padding:12px;display:grid;gap:6px;min-width:0;overflow-wrap:anywhere}
.lc-form{display:grid;gap:10px;min-width:0}
.lc-form button{justify-self:start;min-height:44px}
`;

function Row({ item }: { item: OwnerLocationItem }) {
  return (
    <li className="lc-item" data-position={item.position}>
      <strong>
        Location {item.position}: {item.displayName}, {item.city}, {item.region}
      </strong>
      <span>Phone: {item.phone}</span>
      <span>Google profile: {item.gbpLocationId ?? "Not set"}</span>
    </li>
  );
}

function Field({ id, name, label, value, required, placeholder }: { id: string; name: string; label: string; value?: string; required?: boolean; placeholder?: string }) {
  return (
    <div className="np-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} name={name} className="np-input" defaultValue={value ?? ""} required={required} placeholder={placeholder} />
    </div>
  );
}

export function LocationsSection({
  view,
  saveSecondAction,
  saveMainProfileAction,
  message,
}: {
  view: OwnerLocationsView | null;
  saveSecondAction: Action;
  saveMainProfileAction: Action;
  message?: { tone: "ok" | "error"; line: string };
}) {
  if (!view || view.kind === "hidden") return null;
  const head = (
    <>
      <p className="np-eyebrow">Locations</p>
      <h2 className="np-h2" id="locations-title">Your locations</h2>
    </>
  );
  if (view.kind === "single") {
    return (
      <section id="locations" className="locations-own" aria-labelledby="locations-title">
        {head}
        <p className="np-body">{view.line}</p>
      </section>
    );
  }
  if (view.kind === "unavailable") {
    return (
      <section id="locations" className="locations-own">
        {head}
        <p className="np-body">Your locations can't be shown right now. Try again in a minute.</p>
      </section>
    );
  }
  const [main, second] = view.locations;
  return (
    <section id="locations" className="locations-own">
      {head}
      <p className="np-body">Command covers up to 3 locations. Each has its own phone and its own Google Business Profile.</p>
      {message ? (
        <div className={`lc-msg lc-msg-${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>
          <p>{message.line}</p>
        </div>
      ) : null}
      <ul className="lc-list">{view.locations.map((l) => <Row key={l.position} item={l} />)}</ul>
      <form className="lc-form" action={saveMainProfileAction}>
        <Field id="lc-main-gbp" name="gbp" label="Location 1 Google profile id (optional)" value={main?.gbpLocationId ?? ""} placeholder="locations/1234567890" />
        <button type="submit" className="np-btn np-btn-ghost">
          Save location 1
        </button>
      </form>
      {view.canAddSecond ? (
        <form className="lc-form" action={saveSecondAction}>
          <h3 className="np-h3">{second ? "Location 2" : "Add a second location"}</h3>
          <Field id="lc-name" name="name" label="Name" value={second?.displayName ?? view.businessName} required />
          <Field id="lc-city" name="city" label="City" value={second?.city} required />
          <Field id="lc-region" name="region" label="State" value={second?.region ?? view.defaultRegion} required />
          <Field id="lc-phone" name="phone" label="Phone for this location" value={second?.phone} required />
          <Field id="lc-gbp" name="gbp" label="Google profile id (optional)" value={second?.gbpLocationId ?? ""} placeholder="locations/1234567890" />
          <button type="submit" className="np-btn np-btn-primary">
            Save location 2
          </button>
        </form>
      ) : null}
    </section>
  );
}
