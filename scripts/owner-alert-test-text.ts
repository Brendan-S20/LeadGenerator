/**
 * Issue #68: a one-off owner-alert TEST text, to the operator's own phone, on
 * CustomerReady's Verified campaign (CM91a7e4, messaging service MGf1423d,
 * From +1 313-922-7721). Operator tooling, run by hand.
 *
 *   npm run owner-alert-test-text                       dry run (the default)
 *   npm run owner-alert-test-text -- --time "2:05 PM"   dry run, fixed time
 *   OWNER_TEST_TO=+1XXXXXXXXXX TWILIO_ACCOUNT_SID=... TWILIO_AUTH_TOKEN=... \
 *     npm run owner-alert-test-text -- --send           ONE real text
 *
 * The dry run prints the exact body, the From number and the masked To, and
 * sends nothing. A real send needs the explicit --send flag AND the Twilio
 * account SID and auth token in the environment at run time AND one valid
 * E.164 number in OWNER_TEST_TO. Nothing is stored here: no credential, no
 * recipient. Exactly one `twilioMessaging(...).sendSms` call, no retry. Only
 * the message SID is printed on success; no credential or full number is ever
 * printed.
 *
 * Deliberately NOT connected to the product: it does not read the growth-sms
 * flag, the alert wiring, any store, tenant or customer data. The body is the
 * real `missedCallAlertText` template filled with labeled SAMPLE values.
 */
import { displayPhone } from "@/app/_lib/call-tracking/log";
import { missedCallAlertText } from "@/app/_lib/growth-sms/copy";
import { alertTime } from "@/app/_lib/growth-sms/alerts";
import { TelephonyError, isE164, twilioMessaging } from "@/lib/providers/telephony";

export const OWNER_TEST_FROM = "+13139227721";
export const SAMPLE_BUSINESS = "Brendan Test Roofing"; // SAMPLE value
export const SAMPLE_CALLER = "+19895550123"; // SAMPLE value, a fictional 555 number
const TIME_ZONE = "America/Detroit";

export interface RunResult {
  readonly code: number;
  readonly out: readonly string[];
}

export type SendSms = (args: { from: string; to: string; body: string }) => Promise<{ sid: string }>;

export interface RunDeps {
  readonly now?: () => Date;
  /** Tests inject this; the CLI builds the real Twilio one from the env. */
  readonly sendSms?: SendSms;
}

export function ownerTestBody(time: string): string {
  return missedCallAlertText({ businessName: SAMPLE_BUSINESS, caller: displayPhone(SAMPLE_CALLER), time });
}

/** "+1********23": enough to recognise the number, not to dial it. */
export function maskTo(e164: string): string {
  return `${e164.slice(0, 2)}${"*".repeat(e164.length - 4)}${e164.slice(-2)}`;
}

type Parsed = { readonly send: boolean; readonly time: string | null } | { readonly error: string };

function parseArgs(argv: readonly string[]): Parsed {
  let send = false;
  let time: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--send") send = true;
    else if (a === "--time") {
      const v = argv[++i];
      if (v === undefined || !/^\d{1,2}:\d{2} [AP]M$/.test(v)) return { error: '--time needs a value like "2:05 PM"' };
      time = v;
    } else return { error: `unknown argument ${JSON.stringify(a).slice(0, 40)}` };
  }
  return { send, time };
}

/** One E.164 number from one env value. Missing, several or malformed: refuse. */
function ownerTo(raw: string | undefined): { to: string } | { error: string } {
  if (raw === undefined || raw.trim() === "") return { error: "OWNER_TEST_TO is not set" };
  const v = raw.trim();
  if (/[,;\s]/.test(v)) return { error: "OWNER_TEST_TO must be exactly one number" };
  if (!isE164(v)) return { error: "OWNER_TEST_TO is not a valid E.164 number (+1XXXXXXXXXX)" };
  if (v === OWNER_TEST_FROM) return { error: "OWNER_TEST_TO must not be the From number" };
  return { to: v };
}

export async function run(argv: readonly string[], env: Readonly<Record<string, string | undefined>>, deps: RunDeps = {}): Promise<RunResult> {
  const args = parseArgs(argv);
  if ("error" in args) return { code: 2, out: [`refused: ${args.error}`] };
  const time = args.time ?? alertTime((deps.now ?? (() => new Date()))(), TIME_ZONE);
  const body = ownerTestBody(time);
  const toRaw = env.OWNER_TEST_TO;
  const to = ownerTo(toRaw);

  if (!args.send) {
    // A malformed To is worth knowing about even in a dry run; an absent one is not an error.
    if ("error" in to && toRaw !== undefined && toRaw.trim() !== "") return { code: 2, out: [`refused: ${to.error}`] };
    return {
      code: 0,
      out: [
        "DRY RUN: nothing was sent.",
        `From: +1 313-922-7721 (${OWNER_TEST_FROM})`,
        `To:   ${"to" in to ? maskTo(to.to) : "(OWNER_TEST_TO not set)"}`,
        `Body (sample values: ${SAMPLE_BUSINESS}, ${displayPhone(SAMPLE_CALLER)}):`,
        body,
      ],
    };
  }

  const sid = env.TWILIO_ACCOUNT_SID;
  const token = env.TWILIO_AUTH_TOKEN;
  if (!sid || !token) return { code: 2, out: ["refused: --send needs TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in the environment. Nothing sent."] };
  if ("error" in to) return { code: 2, out: [`refused: ${to.error}. Nothing sent.`] };

  const send: SendSms =
    deps.sendSms ?? ((m) => twilioMessaging({ live: true, env: { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token } }).sendSms({ account: sid, from: m.from as `+1${string}`, to: m.to as `+1${string}`, body: m.body }));
  try {
    const sent = await send({ from: OWNER_TEST_FROM, to: to.to, body }); // exactly one attempt
    return { code: 0, out: [`sent: ${sent.sid}`] };
  } catch (e) {
    // Never print the error message or anything near a credential: kind and Twilio code only.
    const kind = e instanceof TelephonyError ? e.kind : "unknown";
    return { code: 1, out: [`failed: ${kind}. No retry. Check the Twilio console before trying again.`] };
  }
}

if (process.argv[1]?.endsWith("owner-alert-test-text.ts")) {
  run(process.argv.slice(2), process.env).then(
    (r) => {
      for (const line of r.out) console.log(line);
      process.exit(r.code);
    },
    () => {
      console.error("failed: unexpected error. Nothing further attempted.");
      process.exit(1);
    },
  );
}
