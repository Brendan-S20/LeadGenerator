
/**
 * What the signed-in operator can do on this page (issue #168, item 3). A
 * page says "view only" only when its actions cannot write for this session,
 * and never says it when they can. Two inputs: the write session, or null
 * for the shared passphrase, and whether the page draws any action at all.
 */
/** The write session as the pages read it (`currentWriteSession`), narrowed to the one field the line uses. */
export type AccessSession = { readonly operator: { readonly displayName: string } };

export function accessLine(write: AccessSession | null, pageHasActions: boolean): string {
  const who = write ? `Signed in as ${write.operator.displayName}.` : "Signed in with the shared passphrase.";
  if (!pageHasActions) return `${who} This page shows records and changes nothing.`;
  return write
    ? `${who} The actions on this page change records.`
    : `${who} View only: the actions on this page are hidden until a named operator signs in.`;
}

export function AccessNote({ write, pageHasActions }: { write: AccessSession | null; pageHasActions: boolean }) {
  return (
    <span className="ops-note ops-access" style={{ margin: 0 }} data-access={write ? (pageHasActions ? "write" : "view") : "read"}>
      {accessLine(write, pageHasActions)}
    </span>
  );
}
