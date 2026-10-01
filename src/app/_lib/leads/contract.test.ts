import { describe, expect, it } from "vitest";
import * as lead from "@/lib/schemas/lead";
import * as contract from "./contract";

/** The platform serves under the pipeline's contract, the same objects, not copies. */
describe("lead contract re-exports @/lib/schemas/lead", () => {
  it("each shared constant is the pipeline's own value", () => {
    expect(contract.LEAD_PATH).toBe(lead.LEAD_PATH);
    expect(contract.LEAD_TOKEN_FIELD).toBe(lead.LEAD_TOKEN_FIELD);
    expect(contract.LEAD_HONEYPOT_FIELD).toBe(lead.LEAD_HONEYPOT_FIELD);
    expect(contract.LEAD_FIELD_KEYS).toBe(lead.LEAD_FIELD_KEYS);
    expect(contract.LEAD_FORM_INERT_OPEN).toBe(lead.LEAD_FORM_INERT_OPEN);
    expect(contract.LEAD_TOKEN_SHAPE).toBe(lead.LEAD_TOKEN_SHAPE);
    expect(contract.liveLeadFormOpen).toBe(lead.liveLeadFormOpen);
    expect(contract.REQUIRED_LEAD_FIELDS).toBe(lead.LEAD_REQUIRED_FIELDS);
    expect(contract.EXTRA_LEAD_FIELDS).toBe(lead.LEAD_EXTRA_FIELDS);
  });
});
