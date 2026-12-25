/**
 * Text as a Postgres `text` column will take it: no NUL, and no surrogate
 * without its pair (it has no UTF-8 form). Everything else is stored as given.
 */
export const storableText = (value: string): string => value.replace(/\u0000|\p{Surrogate}/gu, "");
