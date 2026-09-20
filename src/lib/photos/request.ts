import { randomBytes } from "node:crypto";
import type { PackId } from "@/lib/industry/packs";
import { readiness, slotsFor, type PhotoSlot, type Readiness } from "./slots";

/**
 * The photo request.
 *
 * One link, one phone, one sitting. The owner does not log in, does not create
 * a password, and does not see a dashboard. They tap a link in a text message,
 * see six things to photograph written in their own words, and pick from their
 * camera roll.
 */

export interface PhotoRequest {
  id: string;
  tenantId: string;
  pack: PackId;
  token: string;
  createdAt: Date;
  expiresAt: Date;
  /** Slot ids already supplied. */
  supplied: string[];
  completedAt: Date | null;
}

export interface UploadedPhoto {
  slotId: string;
  storagePath: string;
  /** NOT NULL by design. Provenance is a product rule, not a nicety. INV-14. */
  license: "owner_upload";
  originalName?: string;
  bytes: number;
  /** Location and device data are stripped before storage. See docs/09-imagery.md. */
  exifStripped: boolean;
}

const TOKEN_BYTES = 24;
const TTL_DAYS = 30;

export function newPhotoRequest(tenantId: string, pack: PackId, now = new Date()): PhotoRequest {
  return {
    id: randomBytes(16).toString("hex"),
    tenantId,
    pack,
    token: randomBytes(TOKEN_BYTES).toString("base64url"),
    createdAt: now,
    expiresAt: new Date(now.getTime() + TTL_DAYS * 24 * 60 * 60 * 1000),
    supplied: [],
    completedAt: null,
  };
}

export function isUsable(request: PhotoRequest, now = new Date()): boolean {
  return request.expiresAt > now;
}

export function requestReadiness(request: PhotoRequest): Readiness {
  return readiness(request.pack, new Set(request.supplied));
}

/**
 * What to ask for next.
 *
 * Required slots first, in pack order, then the optional ones. The owner is
 * standing in a driveway; a list of fifteen is a list they close.
 */
export function nextAsks(request: PhotoRequest, limit = 3): PhotoSlot[] {
  const supplied = new Set(request.supplied);
  const slots = slotsFor(request.pack).filter((s) => !supplied.has(s.id));
  const required = slots.filter((s) => s.required);
  const optional = slots.filter((s) => !s.required);
  return [...required, ...optional].slice(0, limit);
}

/**
 * The message that carries the link.
 *
 * Short, in their words, and it says how long it takes, because the reason
 * these requests go unanswered is that they read like homework.
 */
export function requestMessage(businessName: string, url: string, slotCount: number): string {
  return [
    `${businessName}: your site is built and it needs your photos.`,
    `${slotCount} pictures, straight from your phone, about two minutes:`,
    url,
    `Anything you send is used on your site only, and you can swap them any time.`,
  ].join("\n");
}

export interface PhotoStore {
  byToken(token: string): Promise<PhotoRequest | null>;
  attach(requestId: string, photo: UploadedPhoto): Promise<void>;
  complete(requestId: string): Promise<void>;
}
