import { Fragment } from "react";
import type { SourceLine } from "./source";

/** Renders a `SourceLine` inline, paths and table names in the monospace face. */
export function SourceText({ line }: { line: SourceLine }) {
  return (
    <>
      {line.map((segment, i) =>
        typeof segment === "string" ? (
          <Fragment key={i}>{segment}</Fragment>
        ) : (
          <span key={i} className="ops-mono">
            {segment.mono}
          </span>
        ),
      )}
    </>
  );
}
