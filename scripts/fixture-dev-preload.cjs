/**
 * LOCAL SCREENSHOTS ONLY (issue #41). Preloaded into `next dev` with
 * NODE_OPTIONS=--require, never imported by the app.
 *
 * `next dev` compiles route handlers and pages into separate module
 * instances, so in files mode the TEST plan and change requests that
 * /account/fixture-sign-in creates are invisible to /account: its billing
 * read fails (`unknown_session`) and the publish step is hidden. This makes
 * the in-memory fake billing sessions and change requests one per process.
 * It edits only the compiled server code in memory. If a line it expects is
 * gone, screenshot-account.tsx fails on the missing "Confirm and publish".
 */
const Module = require("node:module");

// `next dev` writes each module as one line that ends with its own sourceURL, so a
// replacement applies only to the line naming its file: other stores have the same text.
const SHARED = [
  { file: "/src/lib/providers/billing/fake.ts", find: "const sessions = new Map();", put: "const sessions = (globalThis.__fixtureSessions ??= new Map());" },
  { file: "/src/app/_lib/change-requests/memory.ts", find: "return installed ?? table;", put: "return installed ?? (globalThis.__fixtureChanges ??= table);" },
];

const compile = Module.prototype._compile;
Module.prototype._compile = function (content, filename) {
  let code = content;
  if (filename.includes(".next")) {
    code = code
      .split("\n")
      .map((line) => {
        for (const { file, find, put } of SHARED) {
          if (!line.includes(file) || !line.includes(find)) continue;
          console.log(`fixture preload: shared ${file}`);
          return line.split(find).join(put);
        }
        return line;
      })
      .join("\n");
  }
  return compile.call(this, code, filename);
};
