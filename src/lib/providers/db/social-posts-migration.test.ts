import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { POST_FAILURES, POST_SOURCES, POST_STATUSES } from "@/lib/social/post-state";
import { SOCIAL_CHANNELS } from "@/lib/social/post-rules";
import { POSTING_MODES } from "@/lib/social/posting-mode";

/**
 * Migration 0065 (issue #180) checked as a file, without a database. Not
 * applied; no scratch-cluster run. The enums in the file match the code's,
 * nothing can be approved without an approval, auto-post is only on behind
 * a recorded switch, and every table is service role only. Its two
 * functions (issue #216) are SECURITY DEFINER, service_role execute only,
 * and dropped by the down.
 */

const DIR = join(process.cwd(), "supabase/migrations");
const SQL = readFileSync(join(DIR, "0065_social_posts_and_blog.sql"), "utf8");
const CODE = SQL.split("\n")
  .map((line) => line.replace(/--.*$/, ""))
  .join("\n");
const TABLES = ["social_posting_mode_changes", "social_posting_settings", "blog_posts", "social_posts"];
const FUNCTIONS = [
  { name: "social_set_posting_mode", args: "uuid, text, text, text, timestamptz" },
  { name: "social_claim_due_posts", args: "timestamptz, int" },
];
const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const list = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(", ");

describe("0065_social_posts_and_blog.sql", () => {
  it("is the only 0065, numbered after the applied 0062 and 0064 and 0063's slot, says it is not applied, and carries a down", () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith("0065_"))).toEqual(["0065_social_posts_and_blog.sql"]);
    expect(SQL).toMatch(/^-- 0065: /);
    expect(SQL).toMatch(/NOT APPLIED/);
    expect(SQL).toMatch(/issue #180/);
    expect(CODE).not.toMatch(/\bbegin\s*;|\bcommit\s*;|concurrently/i);
    for (const t of TABLES) expect(SQL).toMatch(new RegExp(`--\\s+drop table if exists public\\.${t};`));
    expect(SQL).toMatch(/--\s+delete from public\.jobs where type = 'social_post';/);
  });

  it("the enums match the code", () => {
    expect(CODE).toContain(`channel           text not null check (channel in (${list(SOCIAL_CHANNELS)}))`);
    expect(CODE).toContain(`source            text not null check (source in (${list(POST_SOURCES)}))`);
    expect(CODE).toContain(`status in (${list(POST_STATUSES)})`);
    expect(CODE).toContain(`failure in (${list(POST_FAILURES)})`);
    expect(CODE).toContain(`mode              text not null default 'approve' check (mode in (${list(POSTING_MODES)}))`);
  });

  it("approve-first by default; auto only behind a recorded switch; every switch records who, which kind, and when", () => {
    expect(CODE).toMatch(/check \(mode = 'approve' or mode_change_id is not null\)/);
    expect(CODE).toMatch(/changed_by\s+text not null/);
    expect(CODE).toMatch(/changed_by_kind\s+text not null check \(changed_by_kind in \('owner', 'operator'\)\)/);
    expect(CODE).toMatch(/changed_at\s+timestamptz not null default now\(\)/);
    expect(CODE).toMatch(/grant select, insert on table social_posting_mode_changes to service_role;/);
    expect(CODE).toMatch(/check \(to_mode = 'approve' or changed_by_kind = 'owner'\)/);
  });

  it("nothing reaches approved, posting or posted without a whole approval; a posted row carries its action_log row", () => {
    expect(CODE).toMatch(/status not in \('approved', 'publishing', 'published'\) or approval_kind is not null/);
    expect(CODE).toMatch(/approval_kind is null and approved_by is null and approved_at is null and approved_hash is null/);
    expect(CODE).toMatch(/status <> 'published' or \(action_log_id is not null and external_id is not null\)/);
    expect(CODE).toMatch(/action_log_id\s+uuid references action_log \(id\)/);
    expect(CODE).toMatch(/publish_key\s+text check/);
    expect(CODE).toMatch(/send_started_at\s+timestamptz/);
    expect(CODE).toMatch(/constraint social_posts_once unique \(tenant_id, channel, source, source_id, source_version\)/);
  });

  it("service role only: RLS on, no policy, no client grant, no token column", () => {
    for (const t of TABLES) expect(CODE).toMatch(new RegExp(`alter table ${t} enable row level security;`));
    expect(CODE).toMatch(/revoke all on table social_posting_mode_changes, social_posting_settings, blog_posts, social_posts from public, anon, authenticated, service_role;/);
    expect(CODE).not.toMatch(/create policy/i);
    expect(CODE).not.toMatch(/grant [^;]* to [^;]*\b(anon|authenticated|public)\b/i);
    expect(CODE).not.toMatch(/token|secret|password/i);
  });

  it("its functions are SECURITY DEFINER with an empty search_path, service_role execute only, and dropped first by the down", () => {
    for (const f of FUNCTIONS) {
      const sig = `public\\.${f.name}\\(${esc(f.args)}\\)`;
      expect(CODE).toMatch(new RegExp(`create or replace function public\\.${f.name}\\(`));
      expect(CODE).toMatch(new RegExp(`revoke all on function ${sig} from public, anon, authenticated;`));
      expect(CODE).toMatch(new RegExp(`grant execute on function ${sig} to service_role;`));
      expect(SQL).toMatch(new RegExp(`--\\s+drop function if exists ${sig};`));
    }
    expect(CODE.match(/security definer/g)).toHaveLength(FUNCTIONS.length);
    expect(CODE.match(/set search_path = ''/g)).toHaveLength(FUNCTIONS.length);
    expect(CODE.match(/grant execute on function/g)).toHaveLength(FUNCTIONS.length);
    // The down drops the functions before the tables they read.
    const down = SQL.slice(SQL.indexOf("-- DOWN (by hand)"));
    expect(down.indexOf("drop function")).toBeLessThan(down.indexOf("drop table"));
  });

  it("the switch locks the settings row; the claim uses SKIP LOCKED and reads the mode under a share lock (ADR-0062 N2)", () => {
    const body = (name: string) => {
      const start = CODE.indexOf(`create or replace function public.${name}(`);
      return CODE.slice(start, CODE.indexOf("end $$;", start));
    };
    const set = body("social_set_posting_mode");
    expect(set).toMatch(/from public\.social_posting_settings s\s+where s\.tenant_id = p_tenant_id\s+for update;/);
    expect(set).toMatch(/insert into public\.social_posting_mode_changes/);
    expect(set).toMatch(/update public\.social_posting_settings s/);
    expect(set).toMatch(/p_mode = 'auto' and p_changed_by_kind <> 'owner'/);
    const claim = body("social_claim_due_posts");
    expect(claim).toMatch(/j\.type = 'social_post'/);
    expect(claim).toMatch(/for update skip locked/);
    expect(claim).toMatch(/for share of s;/);
    expect(claim).toMatch(/posting_mode/);
  });
});
