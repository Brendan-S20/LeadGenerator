import { headers } from "next/headers";
import { slotsFor } from "@/lib/photos/slots";
import type { PackId } from "@/lib/industry/packs";

/**
 * The photo upload page.
 *
 * Opened from a text message, on a phone, standing next to a truck. Every
 * decision here follows from that:
 *   - No login, no password, no account. The token is the credential.
 *   - Native file inputs with `capture`, so the camera roll opens directly.
 *   - It works without JavaScript. A plain multipart form posts and the page
 *     comes back with the next thing to photograph.
 *   - The asks are in the owner's words, with one line of coaching each,
 *     because the difference between a usable photo and a thumb over the lens
 *     is knowing to stand back.
 *
 * Wiring note: this renders from a PhotoStore lookup once Supabase is
 * connected. Until then it renders the ask list for a pack passed as a query
 * parameter so the flow can be designed and reviewed on a real phone.
 */

export default async function UploadPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ pack?: string; business?: string }>;
}) {
  const { token } = await params;
  const q = await searchParams;
  const pack = (q.pack ?? "trades_replacement") as PackId;
  const business = q.business ?? "your business";
  const slots = slotsFor(pack);
  const required = slots.filter((s) => s.required);
  await headers();

  return (
    <main className="up">
      <style>{CSS}</style>
      <header>
        <p className="kicker">Photos for {business}</p>
        <h1>{required.length} photos, about two minutes</h1>
        <p className="lead">
          Straight from your camera roll. They go on your site and nowhere else, and you can swap
          any of them later.
        </p>
      </header>

      <form action={`/api/photos/${encodeURIComponent(token)}`} method="post" encType="multipart/form-data">
        <ol>
          {slots.map((slot) => (
            <li key={slot.id}>
              <label htmlFor={slot.id}>
                <span className="ask">
                  {slot.ask}
                  {slot.required ? "" : <em> optional</em>}
                </span>
                <span className="coach">{slot.coach}</span>
              </label>
              <input id={slot.id} name={slot.id} type="file" accept="image/*" capture="environment" />
            </li>
          ))}
        </ol>
        <button type="submit">Send these photos</button>
        <p className="fine">
          Location data is stripped from every photo before it is stored. Send only photos you took
          or have permission to use.
        </p>
      </form>
    </main>
  );
}

const CSS = `
:root{color-scheme:light dark}
*{box-sizing:border-box}
body{margin:0}
.up{font:17px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  max-width:620px;margin:0 auto;padding:28px 20px 72px;color:#14201b}
.kicker{margin:0 0 6px;font-size:13px;letter-spacing:.09em;text-transform:uppercase;font-weight:700;color:#136a4e}
h1{margin:0 0 10px;font-size:28px;line-height:1.15;letter-spacing:-.02em}
.lead{margin:0 0 26px;color:#576460}
ol{list-style:none;margin:0;padding:0;display:grid;gap:18px}
li{border:1px solid #e2e7e4;border-radius:14px;padding:16px}
label{display:block;margin-bottom:10px}
.ask{display:block;font-weight:700}
.ask em{font-style:normal;font-weight:400;color:#576460;font-size:14px}
.coach{display:block;color:#576460;font-size:15px;margin-top:3px}
input[type=file]{width:100%;font-size:16px}
button{position:sticky;bottom:12px;width:100%;margin-top:22px;padding:17px 20px;border:0;border-radius:12px;
  background:#136a4e;color:#fff;font-size:17px;font-weight:700;min-height:56px}
.fine{margin-top:16px;color:#576460;font-size:13px}
@media (prefers-color-scheme:dark){
  .up{color:#f2f4f3;background:#14201b}
  li{border-color:#2c3a34}
  .lead,.coach,.fine,.ask em{color:#a9b5b0}
}
`;
