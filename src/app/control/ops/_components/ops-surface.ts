/**
 * The back house's own thin layer over the product surface.
 *
 * The palette, type scale and focus ring come free from
 * `src/app/control/_components/product-surface.ts` through the control
 * layout; this adds only what an operator console needs and the customer
 * surfaces do not: dense tables, tabular figures, a monospace column for ids
 * and slugs, and a status dot.
 *
 * Deliberately plain. This is plumbing for one operator, not a product
 * surface, and anything spent making it pretty is spent twice, because Phase 2
 * replaces the file stores it reads.
 */

export const OPS_CSS = `
.ops{padding:20px 20px 80px;max-width:1360px;margin:0 auto}
.ops-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:12px;margin-bottom:6px}
.ops-head h1{font-size:22px;margin:0;font-weight:800}
.ops-bar{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:6px;margin:12px 0 20px}
.ops-nav{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none}
.ops-signout{margin:0}
.ops-signout button{display:inline-flex;align-items:center;min-height:36px;padding:0 12px;border:1px solid var(--np-line);
  border-radius:var(--np-radius-s);background:transparent;color:var(--np-ink-muted);font:inherit;font-size:13px;font-weight:700;cursor:pointer}
.ops-signout button:active{transform:translateY(1px)}
.ops-nav a{display:inline-flex;align-items:center;min-height:36px;padding:0 12px;border:1px solid var(--np-line);
  border-radius:var(--np-radius-s);background:var(--np-surface);font-size:13px;font-weight:700;text-decoration:none}
.ops-note{margin:0 0 20px;font-size:13px;line-height:1.5;color:var(--np-ink-muted);max-width:74ch}
.ops-empty{margin:0;padding:16px;border:1px dashed var(--np-line);border-radius:var(--np-radius-s);
  font-size:14px;color:var(--np-ink-muted)}

/* Sign in, the one ops page outside the layout (enter/sign-in-form.ts) */
.ops-enter{max-width:440px;padding-top:56px}
.ops-enter-error{margin:0 0 16px}

/* Counts */
.ops-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin:0 0 24px;padding:0;list-style:none}
.ops-card{border:1px solid var(--np-line);border-radius:var(--np-radius-m);padding:14px;background:var(--np-surface)}
.ops-card dt{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted)}
.ops-card dd{margin:4px 0 0;font-size:28px;font-weight:800;font-variant-numeric:tabular-nums;line-height:1.1}
.ops-card .ops-sub{display:block;margin-top:4px;font-size:12px;font-weight:600;color:var(--np-ink-muted)}

/* Tables */
.ops-scroll{overflow-x:auto;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.ops-table{border-collapse:collapse;width:100%;font-size:13px}
.ops-table th,.ops-table td{padding:8px 12px;text-align:left;vertical-align:top;border-bottom:1px solid var(--np-line);white-space:nowrap}
.ops-table th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted);
  background:var(--np-surface-alt);position:sticky;top:0}
.ops-table tbody tr:last-child td{border-bottom:none}
.ops-num{font-variant-numeric:tabular-nums;text-align:right}
.ops-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
.ops-wrap,.ops-table td.ops-wrap{white-space:normal;max-width:52ch}

/* A full-width follow-on row under a table row, for text the operator must read
   whole before acting (the stock bound-3 attestation, the owner photo approve
   confirm on /ops/uploads). A cell in a scrolling
   table is as wide as the table, so its body is capped to the viewport and held
   at the scroll box's left edge: readable at 390 and 1280 with no sideways
   scroll, wherever the table itself has been scrolled to. */
.ops-table tr.ops-lead td{border-bottom:none}
.ops-table td.ops-follow{white-space:normal;padding-top:0;padding-bottom:14px}
.ops-follow-body{position:sticky;left:12px;max-width:min(72ch,calc(100vw - 80px))}

/* Status */
.ops-state{display:inline-flex;align-items:center;gap:6px;font-weight:700}
.ops-dot{width:8px;height:8px;border-radius:999px;background:var(--np-ink-muted);flex:0 0 auto}
.ops-dot.ok{background:var(--np-accent)}
.ops-dot.bad{background:var(--np-danger)}
.ops-test{font-weight:800;font-size:11px;letter-spacing:.06em;color:var(--np-danger)}
.ops-none{color:var(--np-ink-muted)}
.ops-err{color:var(--np-danger);font-weight:600}

/* Collapsed bodies, which need no client JavaScript */
.ops-body summary{cursor:pointer;font-weight:700;font-size:13px;padding:2px 0}
.ops-body pre{margin:8px 0 0;padding:12px;background:var(--np-surface-alt);border-radius:var(--np-radius-s);
  overflow-x:auto;font-size:12px;line-height:1.45;white-space:pre-wrap;word-break:break-all}
`;
