import { ImageResponse } from "next/og";
import { presentationColor, resolvePresentation } from "@/lib/design/variation";
import { SHARE_CARD_SIZE, type ShareCard } from "@/lib/render/share-card";
import type { StoredSiteInputs } from "@/app/_lib/sites/inputs";

/**
 * The share card's pixels (issue #485, part 1): the name and the trade as
 * plain text on the site's own accent, in the accent ink the design suite
 * already holds to AA on it. The text is drawn by the image renderer, never
 * parsed as markup, and comes only from the stored record.
 */
export async function shareCardPng(card: ShareCard, inputs: Pick<StoredSiteInputs, "plan" | "presentation">): Promise<ArrayBuffer> {
  const color = presentationColor(resolvePresentation(inputs.plan.theme, inputs.presentation));
  const nameSize = card.name.length <= 24 ? 104 : card.name.length <= 48 ? 82 : 64;
  const image = new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "0 90px",
          textAlign: "center",
          background: color.accent,
          color: color.accentInk,
        }}
      >
        <div style={{ display: "flex", justifyContent: "center", fontSize: nameSize, lineHeight: 1.15, wordBreak: "break-word" }}>{card.name}</div>
        {card.trade === null ? null : <div style={{ display: "flex", marginTop: 40, fontSize: 44 }}>{card.trade}</div>}
      </div>
    ),
    SHARE_CARD_SIZE,
  );
  return image.arrayBuffer();
}
