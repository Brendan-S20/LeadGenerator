/**
 * Issue #178 (Shop 5 of 8): the custom order request on an apparel_print
 * site. A buyer asks a print or embroidery shop for a quote: what to make,
 * how many, sizes, colors, the date they need it by, notes, and artwork files.
 *
 * The request is a quote request like any other (ADR-0028): one `site_leads`
 * row with pack `apparel_print`, the notes in `message`, and the order fields
 * below in `extra`. The artwork is stored beside it in `site_lead_files`
 * (migration 0063), deleted with the row. ADR-0059.
 *
 * The keys are a closed list, like `LEAD_FIELD_KEYS`: a new key is an ADR
 * change. No rating, satisfaction or review key may join it (INV-4).
 *
 * Pure constants with no value imports, so the renderer, the endpoint, the
 * stores and the email builder all read one list.
 */

/** The order fields kept in `site_leads.extra`, in the order the form draws them. */
export const CUSTOM_ORDER_FIELD_KEYS = ["garment", "quantity", "sizes", "colors", "due_date"] as const;
export type CustomOrderFieldKey = (typeof CUSTOM_ORDER_FIELD_KEYS)[number];

/** Set by the endpoint, never by the buyer: how many artwork files came with the request. */
export const CUSTOM_ORDER_FILE_COUNT_KEY = "artwork_files";

/** Every key an apparel_print request may carry in `extra`. */
export const CUSTOM_ORDER_EXTRA_KEYS = [...CUSTOM_ORDER_FIELD_KEYS, CUSTOM_ORDER_FILE_COUNT_KEY] as const;
export type CustomOrderExtraKey = (typeof CUSTOM_ORDER_EXTRA_KEYS)[number];

export interface CustomOrderFieldSpec {
  readonly key: CustomOrderFieldKey;
  /** The short label the owner sees in the list, the CSV and the email. */
  readonly ownerLabel: string;
  /** The label the buyer sees on the form. */
  readonly formLabel: string;
  readonly required: boolean;
  readonly control: "text" | "number" | "date";
  readonly maxLength: number;
}

export const CUSTOM_ORDER_FIELD_SPECS: Readonly<Record<CustomOrderFieldKey, CustomOrderFieldSpec>> = {
  garment: { key: "garment", ownerLabel: "Garment", formLabel: "What do you want made?", required: true, control: "text", maxLength: 80 },
  quantity: { key: "quantity", ownerLabel: "Quantity", formLabel: "How many", required: true, control: "number", maxLength: 5 },
  sizes: { key: "sizes", ownerLabel: "Sizes", formLabel: "Sizes and how many of each (optional)", required: false, control: "text", maxLength: 120 },
  colors: { key: "colors", ownerLabel: "Colors", formLabel: "Garment and ink colors (optional)", required: false, control: "text", maxLength: 120 },
  due_date: { key: "due_date", ownerLabel: "Needed by", formLabel: "Date you need them by (optional)", required: false, control: "date", maxLength: 10 },
};

/** The owner-facing label for the file count. */
export const CUSTOM_ORDER_FILE_COUNT_LABEL = "Artwork files";

/** The most a request may ask for. Above this, a shop wants a call, not a form. */
export const CUSTOM_ORDER_MAX_QUANTITY = 10_000;

/**
 * `extra` for an apparel_print request, as UTF-8 JSON, stays under this many
 * bytes. 0025 caps the column at 1 KB (`pg_column_size`); this leaves room for
 * jsonb's own overhead, so the column cap is never the thing that refuses.
 */
export const CUSTOM_ORDER_EXTRA_MAX_BYTES = 900;

// ---------------------------------------------------------------- artwork files

/** The file types a request may carry, by the type the bytes prove, with the extensions each may be named with. */
export const CUSTOM_ORDER_FILE_TYPES = {
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "application/pdf": [".pdf"],
} as const satisfies Record<string, readonly string[]>;
export type CustomOrderFileType = keyof typeof CUSTOM_ORDER_FILE_TYPES;

/** At most this many files on one request. */
export const CUSTOM_ORDER_MAX_FILES = 4;

/** Each file is at most this many bytes. */
export const CUSTOM_ORDER_MAX_FILE_BYTES = 3 * 1024 * 1024;

/**
 * The whole posted body, fields and files together. Vercel refuses a
 * function request body over 4.5 MB before our code runs, so the cap sits
 * under that and the visitor gets our own "not sent" page, never the host's.
 */
export const CUSTOM_ORDER_MAX_BODY_BYTES = 4 * 1024 * 1024;

/**
 * A posted file name longer than this (UTF-16 units) refuses the send. 255 is
 * the longest name common phone and desktop file systems hold, so a picked
 * file is never over it. Shorter than this but over the stored length is cut.
 */
export const CUSTOM_ORDER_POSTED_FILENAME_MAX = 255;

/** A stored file name is at most this many characters. */
export const CUSTOM_ORDER_FILENAME_MAX = 120;

/** The posted field that carries the files. */
export const CUSTOM_ORDER_FILE_FIELD = "artwork";

/** The `accept` attribute the form draws: a hint for the picker, never the check. */
export const CUSTOM_ORDER_ACCEPT = [...Object.keys(CUSTOM_ORDER_FILE_TYPES), ...Object.values(CUSTOM_ORDER_FILE_TYPES).flat()].join(",");

// ------------------------------------------------------------------- the paths

/** The form's page on the tenant site, inside the shop. */
export const CUSTOM_ORDER_PAGE_PATH = "/shop/custom-order";

/**
 * The endpoint the live form posts to. Under `/_lead`, so the middleware's
 * existing rules hold it: refused on the control host, behind the tenant's
 * own gate on a tenant host.
 */
export const CUSTOM_ORDER_POST_PATH = "/_lead/custom-order";
