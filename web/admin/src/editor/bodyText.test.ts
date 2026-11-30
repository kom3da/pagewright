import { describe, expect, it } from "vitest";
import { bodyLines } from "./bodyText";

describe("bodyLines", () => {
  it("gives one line per block", () => {
    const t = (text: string) => ({ type: "text", text });
    expect(
      bodyLines({
        type: "doc",
        content: [
          { type: "heading", attrs: { level: 2 }, content: [t("営業時間")] },
          { type: "paragraph", content: [t("平日"), { type: "hardBreak" }, t("9時から")] },
          { type: "paragraph" },
          {
            type: "bulletList",
            content: [
              { type: "listItem", content: [{ type: "paragraph", content: [t("土日休み")] }] },
            ],
          },
          { type: "image", attrs: { alt: "店の外観", src: "/m.png" } },
          {
            type: "table",
            content: [
              {
                type: "tableRow",
                content: [
                  { type: "tableHeader", content: [{ type: "paragraph", content: [t("曜日")] }] },
                  { type: "tableHeader", content: [{ type: "paragraph", content: [t("時間")] }] },
                ],
              },
            ],
          },
          { type: "contactForm" },
        ],
      }),
    ).toEqual([
      "■ 営業時間",
      "平日 9時から",
      "土日休み",
      "［画像：店の外観］",
      "曜日 | 時間",
      "［お問い合わせフォーム］",
    ]);
  });
});
