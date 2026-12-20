/**
 * The back house's own thin layer over the product surface.
 *
 * The palette, type scale and focus ring come free from
 * `src/app/control/_components/product-surface.ts` through the control
 * layout; this adds what an operator console needs and the customer
 * surfaces do not: the shell (one header, six destinations, sign out), the
 * sub-page tabs under a destination, the page head (heading, one-line
 * purpose, primary action), dense tables, tabular figures, a monospace
 * column for ids and slugs, status badges, the action list and pipeline
 * tiles on Home, an empty state that says what to do next, and a collapsed
 * diagnostics block (issue #169).
 *
 * Every colour is a product-surface token, so every text and background pair
 * drawn here is one the product surface already checked at AA: the nav's
 * active pill is accent-ink on accent (6.75:1), a tab's muted label is
 * ink-muted on surface (6.1:1), an "ok" badge is accent on accent-tint
 * (5.56:1), a "bad" badge is danger-ink on danger (7.3:1), a muted badge is
 * ink-muted on surface-alt (5.5:1). Focus rings are the surface's own
 * (`.np :focus-visible`). No new colour, no per-page decision.
 */

// Notes on the rules below, kept out of the string (it is sent to the browser as page HTML), in order:
// The shell: one header for every page, the six destinations under the wordmark, sign out at the right. At 390 the lockup shrinks and the six wrap into two rows of three; nothing scrolls sideways.
// Sub-page tabs under a destination, then the page head: a heading, a one-line purpose and the primary action beside it.
// Buttons for an operator console: the surface's own primary and ghost, at 40px.
// Status badges: one tone per meaning, every pair AA on the product surface.
// Home: the action list. A grid at 1280; at 640 and under each row stacks, with its labels shown, so the action button is reached with no sideways scroll at 390.
// Home: the pipeline, six compact tiles.
// Sections on Home, and anywhere a heading sits over a block.
// An empty state says what to do next.
// Diagnostics: raw counts, source notes and technical explanations, collapsed.
// Sign in, the one ops page outside the layout (enter/sign-in-form.ts)
// Counts
// Tables
// A full-width follow-on row under a table row, for text the operator must read whole before acting (the stock bound-3 attestation, the owner photo approve confirm on /ops/uploads). A cell in a scrolling table is as wide as the table, so its body is capped to the viewport and held at the scroll box's left edge: readable at 390 and 1280 with no sideways scroll, wherever the table itself has been scrolled to.
// Status
// Collapsed bodies, which need no client JavaScript
export const OPS_CSS = `
.ops{padding:20px 20px 80px;max-width:1360px;margin:0 auto}
.ops-page{margin-top:20px}

.ops-top{border-bottom:1px solid var(--np-line);padding:0 0 12px}
.ops-top-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:48px}
.ops-brand{display:inline-flex;align-items:center;gap:10px;text-decoration:none;color:inherit}
.ops-brand img{height:24px;width:auto;display:block}
.ops-brand-tag{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--np-ink-muted);
  padding-left:10px;border-left:1px solid var(--np-edge);line-height:1}
.ops-signout{margin:0}
.ops-signout button{display:inline-flex;align-items:center;min-height:44px;padding:0 12px;white-space:nowrap;border:1px solid var(--np-edge);
  border-radius:var(--np-radius-s);background:transparent;color:var(--np-ink);font:inherit;font-size:13px;font-weight:700;cursor:pointer}
.ops-signout button:hover{background:var(--np-accent-tint)}
.ops-signout button:active{transform:translateY(1px)}
.ops-nav{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 0;padding:0;list-style:none}
.ops-nav a{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border-radius:var(--np-radius-pill);
  font-size:14px;font-weight:700;text-decoration:none;color:var(--np-ink);border:1px solid transparent}
.ops-nav a:hover{background:var(--np-accent-tint)}
.ops-nav a[aria-current="page"]{background:var(--np-accent);color:var(--np-accent-ink)}
@media (max-width:480px){.ops-brand img{height:20px}.ops-brand-tag{display:none}.ops-nav a{padding:0 12px;font-size:13px}}

.ops-tabs{display:flex;flex-wrap:wrap;gap:2px 18px;margin:0 0 18px;padding:0;list-style:none;border-bottom:1px solid var(--np-line)}
.ops-tabs a{display:inline-flex;align-items:center;min-height:40px;padding:0 2px;font-size:14px;font-weight:700;text-decoration:none;
  color:var(--np-ink-muted);border-bottom:3px solid transparent;margin-bottom:-1px}
.ops-tabs a:hover{color:var(--np-ink)}
.ops-tabs a[aria-current="page"]{color:var(--np-ink);border-bottom-color:var(--np-accent)}
.ops-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:12px 24px;margin-bottom:16px}
.ops-head h1{font-size:var(--np-h2);line-height:1.2;letter-spacing:-.01em;margin:0;font-weight:800}
.ops-head-text{display:flex;flex-direction:column;gap:6px;min-width:0}
.ops-head-side{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px}
.ops-purpose{margin:0;font-size:14px;line-height:1.5;color:var(--np-ink-muted);max-width:70ch}
.ops-head .ops-note{margin:0}

.ops-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;padding:0 16px;border-radius:var(--np-radius-s);
  font-size:14px;font-weight:700;line-height:1.2;border:1.5px solid var(--np-edge);background:transparent;color:var(--np-ink);
  text-decoration:none;cursor:pointer;font-family:inherit;white-space:nowrap}
.ops-btn:hover{background:var(--np-accent-tint)}
.ops-btn:active{transform:translateY(1px)}
.np .ops-btn-primary{background:var(--np-accent);color:var(--np-accent-ink);border-color:var(--np-accent)}
.np .ops-btn-primary:hover{background:var(--np-accent-strong);border-color:var(--np-accent-strong)}
.ops-btn-s{min-height:34px;padding:0 12px;font-size:13px}

.ops-badge{display:inline-flex;align-items:center;gap:6px;min-height:24px;padding:0 9px;border-radius:var(--np-radius-pill);
  font-size:12px;font-weight:700;letter-spacing:.02em;white-space:nowrap;background:var(--np-surface-alt);color:var(--np-ink-muted)}
.ops-badge.ok{background:var(--np-accent-tint);color:var(--np-accent)}
.ops-badge.bad{background:var(--np-danger);color:var(--np-danger-ink)}
.ops-badge.ink{background:var(--np-ink);color:var(--np-surface)}

.ops-actions{margin:0 0 8px;padding:0;list-style:none;border:1px solid var(--np-line);border-radius:var(--np-radius-m);overflow:hidden;background:var(--np-surface)}
.ops-actions li{display:grid;grid-template-columns:200px minmax(0,1fr) 72px 168px 90px 160px;gap:8px 14px;align-items:center;
  padding:12px 14px;border-bottom:1px solid var(--np-line);font-size:13px;line-height:1.45}
.ops-actions li:last-child{border-bottom:none}
.ops-actions li.overdue{box-shadow:inset 4px 0 0 var(--np-danger)}
.ops-actions .ops-cell-label{display:none}
.ops-actions .ops-business{font-weight:800}
.ops-actions .ops-business a{text-decoration:none}
.ops-actions .ops-business a:hover{text-decoration:underline}
.ops-actions .ops-task{min-width:0}
.ops-actions .ops-task-detail{display:block;color:var(--np-ink-muted);font-size:12px;margin-top:2px;overflow-wrap:anywhere}
.ops-actions .ops-due{font-variant-numeric:tabular-nums}
.ops-actions .ops-due.late{color:var(--np-danger);font-weight:700}
.ops-actions .ops-act{justify-self:end}
.ops-actions .ops-cli{font-size:12px}
@media (max-width:860px){
  .ops-actions li{grid-template-columns:1fr auto;grid-template-areas:"business act" "task task" "meta meta"}
  .ops-actions .ops-business{grid-area:business}
  .ops-actions .ops-act{grid-area:act}
  .ops-actions .ops-task{grid-area:task}
  .ops-actions .ops-meta{grid-area:meta;display:flex;flex-wrap:wrap;gap:6px 14px}
  .ops-actions .ops-cell-label{display:inline;color:var(--np-ink-muted);font-weight:600}
}
@media (min-width:861px){.ops-actions .ops-meta{display:contents}}
.ops-problems{margin:0 0 12px;padding:0;list-style:none;display:grid;gap:8px}
.ops-problems li{padding:10px 12px;border-left:4px solid var(--np-danger);background:var(--np-surface-alt);border-radius:0 var(--np-radius-s) var(--np-radius-s) 0;font-weight:700;line-height:1.45;font-size:13px}

.ops-pipe{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;margin:0 0 8px;padding:0;list-style:none}
.ops-pipe li{border:1px solid var(--np-line);border-radius:var(--np-radius-m);padding:12px 14px;background:var(--np-surface);min-width:0}
.ops-pipe .ops-pipe-label{display:block;font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--np-ink-muted);line-height:1.3}
.ops-pipe .ops-pipe-count{display:block;margin-top:4px;font-size:26px;font-weight:800;font-variant-numeric:tabular-nums;line-height:1.1}
.ops-pipe .ops-pipe-count.ops-na{font-size:16px;color:var(--np-ink-muted);font-weight:700}
.ops-pipe a{font-size:12px;font-weight:700}
@media (max-width:1000px){.ops-pipe{grid-template-columns:repeat(3,1fr)}}
@media (max-width:480px){.ops-pipe{grid-template-columns:repeat(2,1fr)}}

.ops-section{margin:0 0 28px}
.ops-section-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px 16px;margin:0 0 10px}
.ops-section-head h2{margin:0}
.ops-section-head .ops-note{margin:0}
.ops-count-pill{font-weight:800;font-variant-numeric:tabular-nums}
.ops-count-pill.zero{color:var(--np-ink-muted)}
.ops-count-pill.hot{color:var(--np-danger)}

.ops-empty-state{margin:0;padding:20px;border:1px dashed var(--np-edge);border-radius:var(--np-radius-m);background:var(--np-surface)}
.ops-empty-state strong{display:block;font-size:15px;margin-bottom:4px}
.ops-empty-state p{margin:0;font-size:14px;color:var(--np-ink-muted);line-height:1.5;max-width:60ch}
.ops-empty-state .ops-btn{margin-top:12px}

.ops-diag{margin:8px 0 0;border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface-alt)}
.ops-diag>summary{cursor:pointer;font-weight:800;font-size:14px;padding:12px 14px;list-style-position:inside}
.ops-diag>div{padding:4px 14px 14px;border-top:1px solid var(--np-line);background:var(--np-surface);border-radius:0 0 var(--np-radius-m) var(--np-radius-m)}
.ops-diag h3{font-size:14px;margin:18px 0 8px}

.ops-note{margin:0 0 20px;font-size:13px;line-height:1.5;color:var(--np-ink-muted);max-width:74ch}
.ops-empty{margin:0;padding:16px;border:1px dashed var(--np-line);border-radius:var(--np-radius-s);
  font-size:14px;color:var(--np-ink-muted)}

.ops-enter{max-width:440px;padding-top:56px}
.ops-enter-error{margin:0 0 16px}

.ops-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin:0 0 24px;padding:0;list-style:none}
.ops-card{border:1px solid var(--np-line);border-radius:var(--np-radius-m);padding:14px;background:var(--np-surface)}
.ops-card dt{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted)}
.ops-card dd{margin:4px 0 0;font-size:28px;font-weight:800;font-variant-numeric:tabular-nums;line-height:1.1}
.ops-card .ops-sub{display:block;margin-top:4px;font-size:12px;font-weight:600;color:var(--np-ink-muted)}

.ops-scroll{overflow-x:auto;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.ops-table{border-collapse:collapse;width:100%;font-size:13px}
.ops-table th,.ops-table td{padding:8px 12px;text-align:left;vertical-align:top;border-bottom:1px solid var(--np-line);white-space:nowrap}
.ops-table th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted);
  background:var(--np-surface-alt);position:sticky;top:0}
.ops-table tbody tr:last-child td{border-bottom:none}
.ops-num{font-variant-numeric:tabular-nums;text-align:right}
.ops-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
.ops-wrap,.ops-table td.ops-wrap{white-space:normal;max-width:52ch}

.ops-table tr.ops-lead td{border-bottom:none}
.ops-table td.ops-follow{white-space:normal;padding-top:0;padding-bottom:14px}
.ops-follow-body{position:sticky;left:12px;max-width:min(72ch,calc(100vw - 80px))}

.ops-state{display:inline-flex;align-items:center;gap:6px;font-weight:700}
.ops-dot{width:8px;height:8px;border-radius:999px;background:var(--np-ink-muted);flex:0 0 auto}
.ops-dot.ok{background:var(--np-accent)}
.ops-dot.bad{background:var(--np-danger)}
.ops-test{font-weight:800;font-size:11px;letter-spacing:.06em;color:var(--np-danger)}
.ops-none{color:var(--np-ink-muted)}
.ops-err{color:var(--np-danger);font-weight:600}

.ops-body summary{cursor:pointer;font-weight:700;font-size:13px;padding:2px 0}
.ops-body pre{margin:8px 0 0;padding:12px;background:var(--np-surface-alt);border-radius:var(--np-radius-s);
  overflow-x:auto;font-size:12px;line-height:1.45;white-space:pre-wrap;word-break:break-all}
`;
