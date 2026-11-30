import type { BodyNode } from "../api/types";

const inlineText = (n: BodyNode): string =>
  n.type === "text"
    ? (n.text ?? "")
    : n.type === "hardBreak"
      ? " "
      : (n.content ?? []).map(inlineText).join("");

/**
 * The body as lines of plain text, one per block, for comparing revisions. Blocks without
 * text (images, embeds…) get a short label so that adding or removing them shows.
 */
export function bodyLines(doc: BodyNode): string[] {
  const lines: string[] = [];
  const walk = (n: BodyNode) => {
    switch (n.type) {
      case "paragraph":
      case "heading": {
        const text = inlineText(n);
        if (text.trim()) lines.push(n.type === "heading" ? `■ ${text}` : text);
        return;
      }
      case "tableRow":
        lines.push((n.content ?? []).map(inlineText).join(" | "));
        return;
      case "image":
        lines.push(`［画像：${String(n.attrs?.alt ?? "")}］`);
        return;
      case "embed":
        lines.push(`［埋め込み：${String(n.attrs?.url ?? "")}］`);
        return;
      case "rawHtml":
        lines.push("［カスタムHTML］");
        return;
      case "contactForm":
        lines.push("［お問い合わせフォーム］");
        return;
      case "horizontalRule":
        lines.push("［区切り線］");
        return;
    }
    for (const c of n.content ?? []) walk(c);
  };
  walk(doc);
  return lines;
}
