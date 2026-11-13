/**
 * Prints the B5 and B6 campaign paste text (issue #12 follow-up 6) into
 * docs/legal/sms-campaign-paste.md from the shipped strings.
 *
 *   npx tsx --require ./scripts/asset-stub.cjs scripts/sms-campaign-paste.ts
 */
import { writeFileSync } from "node:fs";
import { campaignPasteMarkdown } from "@/app/_lib/sms/campaign-paste";

writeFileSync("docs/legal/sms-campaign-paste.md", campaignPasteMarkdown(), "utf8");
console.log("wrote docs/legal/sms-campaign-paste.md");
