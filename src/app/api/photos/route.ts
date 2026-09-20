import { NextResponse } from "next/server";

/**
 * Photo upload endpoint. See src/lib/photos/ and docs/09-imagery.md.
 *
 * Not yet wired to storage. What it will do, in order, and why each step is not
 * optional:
 *   1. Look the token up. Expired or unknown means a plain message, never a
 *      stack trace, because the person reading it is standing in a driveway.
 *   2. Reject anything that is not an image, and cap the byte size.
 *   3. Strip EXIF. A job photo carries the customer's home in its GPS tags, and
 *      that is not ours to publish.
 *   4. Store with `license: "owner_upload"`. Provenance is NOT NULL in the
 *      schema on purpose. INV-14.
 *   5. Record the slot, so the renderer knows which photo is the before and
 *      which is the after.
 */
export async function POST(): Promise<NextResponse> {
  return NextResponse.json(
    { error: "Photo storage is not connected yet. See docs/09-imagery.md." },
    { status: 501 },
  );
}
