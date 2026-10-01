/**
 * The ADR-0029 email contract over the app's in-memory reference
 * (`inMemoryOpsAccounts`), the "fake" side of the parity pair. The postgres
 * side is `ops-email.pg.test.ts`; a case that passes here and fails there is
 * an adapter bug.
 */

import { describe } from "vitest";
import { inMemoryOpsAccounts, OpsAccountConflictError } from "@/app/_lib/ops/accounts-db";
import { opsEmailContract } from "./ops-email-contract";

describe("ADR-0029 email accounts on the in-memory reference", () => {
  opsEmailContract({
    accounts: () => inMemoryOpsAccounts(),
    refused: (error) => error instanceof OpsAccountConflictError,
  });
});
