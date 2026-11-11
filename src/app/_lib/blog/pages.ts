import { jsonForScript } from "@/lib/render/html";
import type { BlogPost } from "@/lib/providers/db/blog-posts";
import { dayLabel, excerptOf } from "@/lib/social/draft-text";
import { BLOG_SITE_BACK, BLOG_SITE_EMPTY, BLOG_SITE_HEADING, BLOG_SITE_READ } from "@/app/_lib/social/post-copy";
import { BLOG_PATH, blogPostPath } from "./blog";

/**
 * The blog's pages on a tenant site (issue #180): the list at /blog and one
 * page per post, built per request inside the home page's chrome, the way
 * the shop and legal pages are. Theme tokens only, no script, so the CSP
 * stays `script-src 'none'` and `form-action 'none'`.
 */

const MAIN_OPEN = '<main id="main">';
const NAV_OPEN = '<nav aria-label="Main">';

export interface BlogPage {
  readonly title: string;
  readonly description: string;
  readonly path: string;
  readonly main: string;
  readonly jsonLd?: Record<string, unknown>;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string);
}

const photoSrc = (mediaId: string, width: 640 | 1280) => `/_media/${mediaId}/${width}.webp`;

function photo(mediaId: string, alt: string, eager: boolean): string {
  return `<img src="${photoSrc(mediaId, 1280)}" srcset="${photoSrc(mediaId, 640)} 640w, ${photoSrc(mediaId, 1280)} 1280w" sizes="(min-width: 800px) 720px, 100vw" alt="${esc(alt)}" width="1280" height="853"${eager ? "" : ' loading="lazy"'} decoding="async">`;
}

const dateLine = (post: BlogPost) => `<time datetime="${esc(post.publishOn)}">${esc(`${dayLabel(post.publishOn)}, ${post.publishOn.slice(0, 4)}`)}</time>`;

export function blogListPage(business: string, posts: readonly BlogPost[]): BlogPage {
  const items = posts
    .map(
      (p) =>
        `<li class="bl-item"><h2><a href="${esc(blogPostPath(p))}">${esc(p.title)}</a></h2><p class="bl-date">${dateLine(p)}</p><p>${esc(excerptOf(p.body))}</p><p><a class="bl-more" href="${esc(blogPostPath(p))}">${esc(BLOG_SITE_READ)}<span class="vh">: ${esc(p.title)}</span></a></p></li>`,
    )
    .join("");
  const main = `<section class="blog"><div class="wrap"><h1>${esc(BLOG_SITE_HEADING)}</h1>${posts.length ? `<ul class="bl-list">${items}</ul>` : `<p>${esc(BLOG_SITE_EMPTY)}</p>`}</div></section>`;
  return { title: `${BLOG_SITE_HEADING} | ${business}`, description: `News and notes from ${business}.`, path: BLOG_PATH, main };
}

export function blogPostPage(business: string, origin: string, post: BlogPost): BlogPage {
  const paragraphs = post.body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
  const figure = post.photoMediaId ? `<figure class="bp-photo">${photo(post.photoMediaId, post.title, true)}</figure>` : "";
  const main = `<article class="blog bp"><div class="wrap"><p class="bp-back"><a href="${BLOG_PATH}">${esc(BLOG_SITE_BACK)}</a></p><h1>${esc(post.title)}</h1><p class="bl-date">${dateLine(post)}</p>${figure}<div class="bp-body">${paragraphs}</div></div></article>`;
  const jsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    datePublished: post.publishOn,
    dateModified: post.updatedAt.toISOString().slice(0, 10) < post.publishOn ? post.publishOn : post.updatedAt.toISOString().slice(0, 10),
    url: `${origin}${blogPostPath(post)}`,
    author: { "@type": "Organization", name: business },
    publisher: { "@type": "Organization", name: business },
    ...(post.photoMediaId ? { image: `${origin}${photoSrc(post.photoMediaId, 1280)}` } : {}),
  };
  return { title: `${post.title} | ${business}`, description: excerptOf(post.body).slice(0, 160), path: blogPostPath(post), main, jsonLd };
}

export const BLOG_CSS =
  ".blog{padding:28px 0 72px;text-align:left}.blog h1{font-size:var(--f-h2);line-height:1.15;margin:8px 0 16px;overflow-wrap:anywhere}" +
  ".bl-list{list-style:none;margin:0;padding:0;display:grid;gap:0}.bl-item{padding:20px 0;border-bottom:1px solid var(--line)}.bl-item:first-child{border-top:1px solid var(--line)}" +
  ".bl-item h2{font-size:var(--f-h3,1.3em);line-height:1.25;margin:0 0 6px;overflow-wrap:anywhere}.bl-item h2 a{color:var(--ink)}.bl-item p{margin:0 0 8px;max-width:62ch;color:var(--ink)}" +
  ".bl-date,.bl-item .bl-date{color:var(--ink-muted);margin:0 0 12px}.bl-more{display:inline-flex;align-items:center;min-height:44px;color:var(--ink);font-weight:600;text-decoration:underline}" +
  ".bp .wrap{max-width:760px}.bp-back{margin:0}.bp-back a{display:inline-flex;align-items:center;min-height:44px;color:var(--ink-muted);text-decoration:underline}" +
  ".bp-photo{margin:0 0 20px}.bp-photo img{width:100%;height:auto;aspect-ratio:3/2;object-fit:cover;border-radius:var(--radius);border:1px solid var(--line);display:block}" +
  ".bp-body{max-width:68ch;color:var(--ink)}.bp-body p{margin:0 0 14px;line-height:1.6}" +
  ".vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}";

/** The Blog link in the site's main menu, marked current on a blog page. */
export function withBlogNavLink(html: string, current: boolean): string {
  const open = html.indexOf(NAV_OPEN);
  if (open === -1) return html;
  const close = html.indexOf("</nav>", open);
  if (close === -1) return html;
  let nav = html.slice(open, close);
  if (nav.includes(`href="${BLOG_PATH}"`)) return html;
  if (current) nav = nav.replace(/ aria-current="page"/g, "");
  return `${html.slice(0, open)}${nav}<a href="${BLOG_PATH}"${current ? ' aria-current="page"' : ""}>${BLOG_SITE_HEADING}</a>${html.slice(close)}`;
}

/** A blog page inside the home page's header, footer and theme. Null when the home page is not one we can wrap. */
export function blogDocument(home: string, page: BlogPage, origin?: string): string | null {
  const open = home.indexOf(MAIN_OPEN);
  const close = home.indexOf("</main>", open);
  if (open === -1 || close === -1 || !home.includes("</head>") || !/<title>[\s\S]*?<\/title>/.test(home)) return null;
  let out = `${home.slice(0, open)}${MAIN_OPEN}\n${page.main}\n</main>${home.slice(close + "</main>".length)}`;
  out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(page.title)}</title>`);
  out = out.replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(page.description)}">`);
  // The canonical is the caller's origin when it decided one (a verified custom domain, #185), else the home page's own.
  out = out.replace(/<link rel="canonical" href="([^"]*)">/, (_w, href: string) => `<link rel="canonical" href="${(origin ? esc(origin) : href).replace(/\/$/, "")}${page.path}">`);
  out = out.replace(/\n?<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "");
  out = out.replace(/\n?<aside class="ownerblock"[\s\S]*?<\/aside>/, "");
  out = withBlogNavLink(out, true);
  const ld = page.jsonLd ? `<script type="application/ld+json">${jsonForScript(page.jsonLd)}</script>\n` : "";
  return out.replace("</head>", `<style>${BLOG_CSS}</style>\n${ld}</head>`);
}
