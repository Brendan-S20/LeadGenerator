"use client";

import { useEffect, useState } from "react";
import { opsEnterHref, safeOpsReturnPath } from "@/app/_lib/ops/return-path";

/**
 * The sign-in screen's link (issue #195): `/ops/enter`, carrying the page that
 * was asked for as `?next=` when it is a safe same-origin `/ops` path.
 *
 * A Client Component since issue #274, so the screen does not read request
 * headers while it renders. A screen that reads `headers()` is part of every
 * `/control` page's tree (the `unauthorized.tsx` boundary), which made `/` and
 * `/start` dynamic and uncacheable. The server HTML carries the plain
 * `/ops/enter`; the browser adds `?next=` from its own address. `safeOpsReturnPath`
 * is the same check the middleware applies, and nothing else is read.
 */
export function OpsSignInLink() {
  const [href, setHref] = useState("/ops/enter");
  useEffect(() => {
    const asked = `${window.location.pathname}${window.location.search}`;
    setHref(opsEnterHref(safeOpsReturnPath(asked) ?? safeOpsReturnPath(window.location.pathname)));
  }, []);
  return (
    <a className="np-btn np-btn-primary np-btn-block" href={href}>
      Sign in
    </a>
  );
}
