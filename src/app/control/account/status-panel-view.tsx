import type { StatusPanel } from "./status-panel";

/**
 * The "Your site" panel's markup, a pure render of `statusPanel(...)`: one
 * short label and one plain value per row, then the one next step. The next
 * step is a link to a section already on the page, never an action of its own.
 */
export function StatusPanelSection({ panel }: { panel: StatusPanel }) {
  return (
    <section className="site-panel np-card" aria-labelledby="site-panel-h">
      <style>{STATUS_PANEL_CSS}</style>
      <h2 className="np-h2" id="site-panel-h">
        Your site
      </h2>
      <dl className="site-panel-rows">
        {panel.rows.map((r) => (
          <div className="site-panel-row" key={r.key} data-row={r.key}>
            <dt>{r.label}</dt>
            <dd>
              {r.value}
              {r.detail ? <span className="site-panel-detail np-small">{r.detail}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
      <div className="site-panel-next" data-next={panel.next.key}>
        <p className="site-panel-next-label">Next step</p>
        {panel.next.href ? (
          <a className="np-btn np-btn-primary site-panel-next-btn" href={panel.next.href}>
            {panel.next.label}
          </a>
        ) : (
          <p className="np-body site-panel-none">{panel.next.label}</p>
        )}
      </div>
    </section>
  );
}

export const STATUS_PANEL_CSS = `
.site-panel{margin:0 0 24px}
.site-panel .np-h2{margin:0 0 12px}
.site-panel-rows{margin:0;display:grid}
.site-panel-row{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:12px;padding:10px 0;border-bottom:1px solid var(--np-line)}
.site-panel-row dt{margin:0;font-size:14px;color:var(--np-ink-muted)}
.site-panel-row dd{margin:0;font-weight:700;overflow-wrap:anywhere;min-width:0}
.site-panel-detail{display:block;margin-top:4px;font-weight:400}
.site-panel-next{margin-top:14px}
.site-panel-next-label{margin:0 0 8px;font-size:14px;font-weight:800}
.site-panel-next-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;max-width:100%;box-sizing:border-box;text-decoration:none;text-align:center}
.site-panel-none{margin:0}
@media (max-width:640px){
  .site-panel-next-btn{display:flex;width:100%}
}
`;
