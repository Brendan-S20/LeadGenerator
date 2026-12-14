# Removing our Google Manager access by hand

Issue #64. For ops, when a removal was asked for, the invitation had in fact been accepted at
Google, and the app cannot take our manager account off the Business Profile itself.

The Google screens below come from Google's help page. Nobody on this project has run these steps
against a live profile. Lines marked **Unverified** have not been checked at all.

## When to do this

Either of these:

- The `gbp_removal_pending` ops alert arrives. It starts 5 business days after the request and
  repeats daily. The deadline is 7 business days (INV-5).
- `/ops/gbp` shows a location with a removal due date and it has not moved to Removed.

First check that we really are a manager there: sign in to Google as CustomerReady's manager
account (the address set as `GBP_MANAGER_EMAIL`) and look for `<location name>` among the
profiles it manages. If it is not there, do not remove anything; go to "If it is not listed".

Be sure it is the right profile. Two locations can share a name, so match the address too. Removing
the wrong one takes away another client's service.

**Unverified:** that the manager account can be signed in to in a browser and lists its profiles
there. The code only uses it through Google's API.

## Remove ourselves

Signed in as CustomerReady's manager account:

1. Open the Business Profile for `<location name>`.
2. Select **More**, then **Business Profile settings**, then **People and access**.
3. Select our own entry in the list.
4. Select **Stop managing**, then **Confirm**.

Source: [Manage your Business Profile owners and managers](https://support.google.com/business/answer/3403100).
A manager can remove themself; only an owner can remove somebody else.

**Unverified:** Google says new owners and managers wait 7 days before some features, and that a
new user who leaves in that time is removed. Check the screen says what you expect before confirming.

## If we cannot sign in

Ask the profile's owner to do it: the same menu, then select our entry and **Remove person**.
Any message to the owner needs its wording approved before it is sent.

## Check it is done

1. The profile no longer appears for the manager account.
2. The next day, look at `/ops/gbp`. The app's job runs daily at 07:37 UTC.

What the job does with the record, from the code:

| Record on `/ops/gbp` | What closes it |
|---|---|
| Pending (the accept landed but was never recorded) | A run at least 24 hours after the request, **and** every location our manager account still manages belongs to a live connection or an accepted record. Then it reads Removed. |
| Accepted, or Declined with "Remove failed" | The job asks Google who manages the location. If Google answers and we are not on the list, it is recorded as removed. If Google refuses (403 or 404), the job reads the list of locations our manager account manages, and records it as removed only if it read the whole list and the location is not on it. |

It may stay open after a correct manual removal:

- Pending: our account manages some other location the app cannot account for. That keeps every
  such record open until the other location is sorted out.
- Accepted or Declined: the location is still on our list, the whole list could not be read, or
  Google answered with another error. The job records "Remove failed" and tries again the next day.
  **Unverified:** what Google really answers about a location we no longer manage.

In either case, do not edit database rows. Note the date, `<location name>` and what you saw, and
raise it with engineering. The alert keeps arriving until the record closes.

Until the record closes, the owner cannot send a new invitation for that location.

## If it is not listed

We may already be off the profile, or the accept never landed. Remove nothing. Leave the record to
the daily job and use the table above; if it is still open a day later, raise it with engineering.
