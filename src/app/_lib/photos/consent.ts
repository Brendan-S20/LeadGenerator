import { z } from "zod";
import { AGREE_BUTTON, consentParagraphs, PHOTO_CONSENT_WORDING_VERSION } from "./copy";
import { PHOTO_LINK_METHOD, type PhotoRequestRow, type SitePhotoGrantRow } from "./tables";

/**
 * The `site_photos` grant's content and the re-consent rule. ADR-0019
 * decision 4; INV-1 amendment 2026-09-25; INV-14 ruling 2026-09-25 (wording
 * version 1, the four re-consent rules, U4 and U5).
 *
 * EVIDENCE. A grant's `evidence` is a JSON document: the wording version, the
 * exact consent text as rendered to this owner (business name filled), and
 * the button he tapped. `granted_by` names the link and the account, which is
 * also how 0012's guard ties a grant to the one link it may be attached to.
 */

export interface ConsentEvidence {
  readonly wordingVersion: number;
  /** The consent paragraphs exactly as rendered, joined by a blank line. */
  readonly text: string;
  readonly button: string;
}

const EvidenceSchema = z.object({
  wordingVersion: z.number().int().positive(),
  text: z.string().min(1),
  button: z.string().min(1),
});

export function renderedConsentText(business: string): string {
  return consentParagraphs(business).join("\n\n");
}

export function consentEvidence(business: string): string {
  const evidence: ConsentEvidence = {
    wordingVersion: PHOTO_CONSENT_WORDING_VERSION,
    text: renderedConsentText(business),
    button: AGREE_BUTTON,
  };
  return JSON.stringify(evidence);
}

export function parseConsentEvidence(evidence: string): ConsentEvidence | null {
  try {
    const parsed = EvidenceSchema.safeParse(JSON.parse(evidence) as unknown);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const GRANTED_BY = /^photo_link:([0-9a-f-]{36}) account:(\S+)$/;

export function grantedByFor(requestId: string, accountId: string): string {
  return `${PHOTO_LINK_METHOD}:${requestId} account:${accountId}`;
}

export function parseGrantedBy(grantedBy: string): { requestId: string; accountId: string } | null {
  const match = GRANTED_BY.exec(grantedBy);
  if (!match?.[1] || !match[2]) return null;
  return { requestId: match[1], accountId: match[2] };
}

/**
 * Re-consent rule 1: a reopened link skips the consent screen only when its
 * grant exists, is not revoked, was given for the same tenant and account as
 * the link, and records the current wording version. Anything else, a
 * missing or unreadable grant included, shows the consent again. Rule 2
 * follows: the business name is not compared, only the version, so a rename
 * alone never asks again.
 */
export function grantCoversLink(link: PhotoRequestRow, grant: SitePhotoGrantRow | null): boolean {
  if (!grant || link.consentGrantId === null || grant.id !== link.consentGrantId) return false;
  if (grant.revokedAt !== null) return false;
  if (grant.tenantId !== link.tenantId) return false;
  const by = parseGrantedBy(grant.grantedBy);
  if (!by || by.accountId !== link.accountId || by.requestId !== link.id) return false;
  const evidence = parseConsentEvidence(grant.evidence);
  return evidence !== null && evidence.wordingVersion === PHOTO_CONSENT_WORDING_VERSION;
}
