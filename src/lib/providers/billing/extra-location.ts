/**
 * Issue #62: the "Extra location" quantity on a subscription. Only the fake
 * implements it (`FakeBillingProvider.extraLocations`); there is no Stripe
 * call yet, and no app code reaches this.
 */

export interface SetExtraLocationQuantityArgs {
  /** The tenant's `activeSessionId`. */
  readonly sessionId: string;
  /** The whole quantity, not a change, so a repeat changes nothing. */
  readonly quantity: number;
  /** The moment the change counts from: Stripe's proration date, in whole seconds. */
  readonly at: Date;
}

export interface ExtraLocationBilling {
  /**
   * Sets the quantity. All or nothing: an increase whose charge fails throws
   * `payment_failed` and leaves the old quantity, with nothing pending that
   * could apply it later. A live adapter must hold to that too (Stripe's
   * `pending_if_incomplete` keeps a pending update until its invoice is
   * voided or expires).
   */
  setExtraLocationQuantity(args: SetExtraLocationQuantityArgs): Promise<void>;
}
