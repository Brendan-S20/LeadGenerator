import { PHOTO_HELD_LINE } from "@/app/_lib/publish/copy";

/**
 * Issue #257: the line on My site and Photos while one of the owner's photos
 * is held behind the plain placeholder. Drawn only when a hold is open; the
 * site stays up, so it is a note, not the held box.
 */
export function PhotoHeldNote({ held }: { held: boolean }) {
  if (!held) return null;
  return (
    <p className="np-body photo-held" role="status">
      {PHOTO_HELD_LINE}
    </p>
  );
}
