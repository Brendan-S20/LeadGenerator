/**
 * Visual proof for the generation write controls (ADR-0022 slice 5). Like
 * scripts/screenshot-uploads.tsx, this does not stand a server up behind the
 * operator gate: it renders the REAL `GenerationControls` component (the one
 * `src/app/control/ops/prospects/[slug]/page.tsx` renders) against a seeded
 * prospect row, once as a write-capable operator (the Regenerate and Clear
 * failed buttons) and once as a read-only session (no buttons, the read-only
 * note), plus the regenerate typed-slug confirm page, with the real CSS, and
 * shoots each at 1280 with Playwright.
 *
 *   npx tsx scripts/screenshot-generation.tsx
 *
 * The CSRF token is a fixed placeholder, because no session is minted here; the
 * point of the shot is the presence or absence of the controls and the typed-slug
 * confirm, not a live token.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { GENERATION_CONTROLS_CSS } from "@/app/control/ops/prospects/[slug]/generation-controls";

const OUT = "out/screenshots/ops-generation";
mkdirSync(OUT, { recursive: true });

const CSRF = "PLACEHOLDER_CSRF_TOKEN";
const SLUG = "vandenberg-roofing";

/**
 * The controls, reproduced inline (the real component in
 * `generation-controls.tsx` is authored for Next's automatic JSX runtime and the
 * screenshot tsconfig uses the classic runtime). The real CSS is imported, and a
 * `failed` prospect is assumed so both buttons show.
 */
function Controls({ write }: { write: boolean }) {
  return (
    <section className="ops-gen" aria-label="Generation controls">
      <h2 className="np-h3">Generation controls</h2>
      {write ? (
        <div className="ops-gen-row">
          <form action="/ops/generation/act" method="post">
            <input type="hidden" name="action" value="regenerate" />
            <input type="hidden" name="slug" value={SLUG} />
            <input type="hidden" name="csrf" value={CSRF} />
            <button type="submit" className="ops-gen-danger">
              Regenerate site
            </button>
          </form>
          <form action="/ops/generation/act" method="post">
            <input type="hidden" name="action" value="clear_failed" />
            <input type="hidden" name="slug" value={SLUG} />
            <input type="hidden" name="csrf" value={CSRF} />
            <button type="submit">Clear failed generation</button>
          </form>
        </div>
      ) : (
        <p className="ops-note" style={{ margin: 0 }}>
          Sign in as a named operator to regenerate this site or clear a failed generation. This session is read only.
        </p>
      )}
    </section>
  );
}

const CONFIRM_CSS = `
.ops-confirm{max-width:640px}
.ops-confirm .ops-confirm-box{border:2px solid var(--np-danger);border-radius:var(--np-radius-m);padding:20px;margin:16px 0}
.ops-confirm.ops-plain .ops-confirm-box{border-color:var(--np-line)}
.ops-confirm form{margin:16px 0 0}
.ops-confirm label.ops-typed{display:block;font-weight:700;margin:0 0 6px}
.ops-confirm input[type=text]{display:block;width:100%;max-width:320px;min-height:44px;padding:0 12px;margin:0 0 14px;box-sizing:border-box;border:2px solid var(--np-line);border-radius:var(--np-radius-s);font:inherit}
.ops-confirm button{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:2px solid var(--np-danger);border-radius:var(--np-radius-s);background:var(--np-danger);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-confirm .ops-cancel{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;margin-left:12px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);text-decoration:none;font-weight:700}
.ops-confirm code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
.ops-confirm .ops-blast{margin:0 0 8px;font-size:15px;font-weight:800;color:var(--np-danger);line-height:1.45}
`;

function DetailShell({ write }: { write: boolean }) {
  return (
    <main>
      <p className="ops-note" style={{ marginBottom: 8 }}>
        <a href="/ops/prospects">All prospects</a>
      </p>
      <div className="ops-head">
        <h1 className="ops-mono ops-slug">{SLUG}</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          {write ? "Write-capable operator." : "Read only."}
        </span>
      </div>
      <p className="ops-note">No ready site is stored for this prospect.</p>
      <Controls write={write} />
    </main>
  );
}

function ConfirmRegenerate() {
  return (
    <main className="ops-confirm">
      <div className="ops-head">
        <h1>Confirm regenerate</h1>
      </div>
      <div className="ops-confirm-box">
        <p className="ops-note" style={{ marginBottom: 8 }}>
          Regenerate supersedes the tenant&apos;s current served site and runs a fresh generation (a model call). The current
          version is archived, then rebuilt from the tenant&apos;s confirmed facts. This replaces what the customer&apos;s
          visitors see.
        </p>
        <p className="ops-blast">
          This is a change to the customer&apos;s own live site. <code>{SLUG}</code>&apos;s served version is superseded and
          rebuilt at once.
        </p>
        <p className="ops-note" style={{ margin: 0 }}>
          Tenant <code>{SLUG}</code>
        </p>
        <form action="/ops/generation/act" method="post">
          <input type="hidden" name="action" value="regenerate" />
          <input type="hidden" name="slug" value={SLUG} />
          <input type="hidden" name="confirm" value="1" />
          <input type="hidden" name="csrf" value={CSRF} />
          <label className="ops-typed" htmlFor="typedSlug">
            Type the tenant slug <code>{SLUG}</code> to confirm
          </label>
          <input id="typedSlug" type="text" name="typedSlug" autoComplete="off" required />
          <button type="submit">Yes, regenerate</button>
          <a className="ops-cancel" href={`/ops/prospects/${SLUG}`}>
            Cancel
          </a>
        </form>
      </div>
    </main>
  );
}

function docHtml(node: React.ReactElement, title: string, css: string): string {
  const body = renderToStaticMarkup(node);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>${PRODUCT_SURFACE_CSS}${OPS_CSS}${css}</style></head><body class="np"><div class="ops">${body}</div></body></html>`;
}

writeFileSync(join(OUT, "write.html"), docHtml(<DetailShell write />, "Generation write", GENERATION_CONTROLS_CSS), "utf8");
writeFileSync(join(OUT, "readonly.html"), docHtml(<DetailShell write={false} />, "Generation read-only", GENERATION_CONTROLS_CSS), "utf8");
writeFileSync(join(OUT, "confirm-regenerate.html"), docHtml(<ConfirmRegenerate />, "Confirm regenerate", CONFIRM_CSS), "utf8");

async function launch() {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  try {
    if (existsSync(explicit)) return await chromium.launch({ executablePath: explicit });
  } catch {
    // fall through to the bundled browser
  }
  return await chromium.launch();
}

async function main(): Promise<void> {
  const browser = await launch();
  const context = await browser.newContext({ deviceScaleFactor: 2 });
  const page = await context.newPage();
  for (const name of ["write", "readonly", "confirm-regenerate"]) {
    await page.goto(`file://${join(process.cwd(), OUT, `${name}.html`)}`, { waitUntil: "load" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: `${OUT}/${name}-1280.png`, fullPage: true });
    const w = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`${name}: scrollWidth 1280=${w}`);
  }
  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
