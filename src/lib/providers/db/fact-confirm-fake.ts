/**
 * `factAttestations` and `factCorrections` on the fake (migration 0021,
 * L10-kk2). Same input rules as the postgres adapter (`./fact-confirm`), same
 * orders, same error kinds, same tenant keys. `fact-confirm-contract.ts` runs
 * one set of cases over both.
 *
 * Append-only here too: nothing below removes or rewrites an attestation,
 * and a correction changes once, from open to resolved.
 */

import { randomUUID } from "node:crypto";
import { DbError } from "./errors";
import {
  byAttestationOrder,
  byCorrectionOrder,
  byOwnerEnteredOrder,
  LOWER_UUID,
  refuseSourceOffArea,
  sameResolveAct,
  validConfirmation,
  validCorrection,
  validOwnerEntered,
  validResolveAct,
} from "./fact-confirm";
import type {
  FactAttestationRow,
  FactAttestationsTable,
  FactCorrectionRow,
  FactCorrectionsTable,
  OwnerEnteredFactRow,
  OwnerEnteredFactsTable,
  TenantRow,
} from "./types";

export interface FakeFactConfirmContext {
  /** The tenant for a slug, or `not_found` under `op`. */
  tenantOrThrow(op: string, slug: string): TenantRow;
  tenantBySlug(slug: string): TenantRow | undefined;
}

export interface FakeFactConfirmTables {
  readonly factAttestations: FactAttestationsTable;
  readonly factCorrections: FactCorrectionsTable;
  /** Issue #227: owner-typed `fact_attestations` rows, in the same table as far as purge and counts go. */
  readonly ownerEnteredFacts: OwnerEnteredFactsTable;
  counts(): { factAttestations: number; factCorrections: number };
  /** 0019's `fact_attestations` purge blocker for one tenant (a correction is not one: 0021's restrict FK refuses the delete instead). */
  purgeBlockersOf(tenantId: string): string[];
  /** How many attestations one tenant holds, for 0038's settle exception count. */
  attestationCountOf(tenantId: string): number;
}

type AttestationRecord = FactAttestationRow & { readonly tenantId: string };
type CorrectionRecord = FactCorrectionRow & { readonly tenantId: string };
type OwnerEnteredRecord = OwnerEnteredFactRow & { readonly tenantId: string };

const clone = <T>(value: T): T => structuredClone(value);

function attestationRow({ tenantId: _tenant, ...row }: AttestationRecord): FactAttestationRow {
  return clone(row);
}

function correctionRow({ tenantId: _tenant, ...row }: CorrectionRecord): FactCorrectionRow {
  return clone(row);
}

export function fakeFactConfirmTables(ctx: FakeFactConfirmContext): FakeFactConfirmTables {
  const attestations: AttestationRecord[] = [];
  const corrections = new Map<string, CorrectionRecord>();
  // Issue #227: rows of the same `fact_attestations` table, kept apart only so
  // `factAttestations.listBySlug` never sees them (it reads versioned rows only).
  const ownerEntered: OwnerEnteredRecord[] = [];

  return {
    counts: () => ({ factAttestations: attestations.length + ownerEntered.length, factCorrections: corrections.size }),

    purgeBlockersOf: (tenantId) =>
      attestations.some((a) => a.tenantId === tenantId) || ownerEntered.some((a) => a.tenantId === tenantId) ? ["fact_attestations"] : [],

    attestationCountOf: (tenantId) =>
      attestations.filter((a) => a.tenantId === tenantId).length + ownerEntered.filter((a) => a.tenantId === tenantId).length,

    ownerEnteredFacts: {
      async insert(slug, input) {
        const op = "ownerEnteredFacts.insert";
        const rows = validOwnerEntered(op, input);
        const tenant = ctx.tenantOrThrow(op, slug);
        ownerEntered.push(...rows.map((row) => ({ ...row, id: randomUUID(), tenantId: tenant.id })));
      },

      async listBySlug(slug) {
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return [];
        return ownerEntered
          .filter((a) => a.tenantId === tenant.id)
          .map(({ tenantId: _tenant, ...row }) => clone(row))
          .sort(byOwnerEnteredOrder);
      },
    },

    factAttestations: {
      async insertConfirmation(slug, input) {
        const op = "factAttestations.insertConfirmation";
        const confirmation = validConfirmation(op, input);
        const tenant = ctx.tenantOrThrow(op, slug);
        // Built whole, then appended in one push: all or none.
        const records = confirmation.map((row) => ({ ...row, id: randomUUID(), tenantId: tenant.id }));
        attestations.push(...records);
      },

      async listBySlug(slug) {
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return [];
        return attestations
          .filter((a) => a.tenantId === tenant.id)
          .map(attestationRow)
          .sort(byAttestationOrder);
      },
    },

    factCorrections: {
      async insert(slug, input) {
        const op = "factCorrections.insert";
        const correction = validCorrection(op, input);
        const tenant = ctx.tenantOrThrow(op, slug);
        const record: CorrectionRecord = {
          ...correction,
          fields: [...correction.fields],
          id: randomUUID(),
          tenantId: tenant.id,
          resolvedAt: null,
          resolvedBy: null,
          resolution: null,
        };
        corrections.set(record.id, record);
        return correctionRow(record);
      },

      async listBySlug(slug) {
        const tenant = ctx.tenantBySlug(slug);
        if (!tenant) return [];
        return [...corrections.values()]
          .filter((c) => c.tenantId === tenant.id)
          .map(correctionRow)
          .sort(byCorrectionOrder);
      },

      async resolve(slug, id, input) {
        const op = "factCorrections.resolve";
        const act = validResolveAct(op, input);
        if (typeof id !== "string" || !LOWER_UUID.test(id)) throw new DbError("not_found", op, {}, "No such correction for this tenant.");
        const tenant = ctx.tenantOrThrow(op, slug);
        const current = corrections.get(id);
        if (!current || current.tenantId !== tenant.id) throw new DbError("not_found", op, {}, "No such correction for this tenant.");
        refuseSourceOffArea(op, correctionRow(current), act);
        if (current.resolvedAt !== null) {
          if (sameResolveAct(correctionRow(current), act)) return correctionRow(current);
          throw new DbError("conflict", op, {}, "This correction is already resolved.");
        }
        // The source lands in the resolving write and in no other (0023's trigger).
        const resolved: CorrectionRecord = {
          ...current,
          resolvedAt: act.resolvedAt,
          resolvedBy: act.resolvedBy,
          resolution: act.resolution,
          ...(act.verifiedSource === undefined ? {} : { verifiedSource: act.verifiedSource }),
        };
        corrections.set(id, resolved);
        return correctionRow(resolved);
      },
    },
  };
}
