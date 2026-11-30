import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { db } from "../mocks/handlers";
import { expectNoAxeViolations, renderApp } from "../test/utils";

const shop = {
  id: 50,
  url: "/media/50/shop.jpg",
  previewUrl: "/api/media/50/file",
  filename: "shop.jpg",
  contentType: "image/jpeg",
  sizeBytes: 3 * 2 ** 20,
  width: 10,
  height: 10,
  altText: "店内の様子",
  createdAt: "2026-11-01T00:00:00Z",
};

describe("media", () => {
  it("shows the storage, where an image is used, and fixes its alt text", async () => {
    db.media.push({ ...shop });
    db.contents
      .find((c) => c.id === 4)
      ?.revision.body.content?.push({
        type: "image",
        attrs: { src: shop.url, alt: "店内", mediaId: 50 },
      });
    db.site.logoMediaId = 50;
    const { user } = renderApp("/media");
    expect(await screen.findByRole("heading", { name: "画像", level: 1 })).toBeInTheDocument();
    expect(await screen.findByText("使っている容量：3.0MB（上限 500.0MB）")).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: "店内の様子" }));
    expect(await screen.findByRole("link", { name: "固定ページ「会社概要」" })).toHaveAttribute(
      "href",
      "/admin/pages/4",
    );
    expect(screen.getByText("サイトのロゴ")).toBeInTheDocument();
    await expectNoAxeViolations();

    const library = within(screen.getByRole("region", { name: "アップロードした画像" }));
    const alt = library.getByLabelText(/画像の説明/);
    await user.clear(alt);
    await user.type(alt, "店内と客席");
    await user.click(library.getByRole("button", { name: "説明を保存する" }));
    expect(await screen.findByText("画像の説明を「店内と客席」にしました。")).toBeInTheDocument();
    expect(db.media[0].altText).toBe("店内と客席");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "店内と客席" })).toBeInTheDocument(),
    );
  });

  it("uploads an image and clears the form", async () => {
    const { user } = renderApp("/media");
    const form = within(await screen.findByRole("region", { name: "新しい画像をアップロード" }));
    await user.upload(
      form.getByLabelText(/画像ファイル/),
      new File(["png"], "logo.png", { type: "image/png" }),
    );
    await user.type(form.getByLabelText(/画像の説明/), "会社のロゴ");
    await user.click(form.getByRole("button", { name: "アップロードする" }));
    expect(
      await screen.findByText("画像「会社のロゴ」をアップロードしました。"),
    ).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "会社のロゴ" })).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "新しい画像をアップロード" })).getByLabelText(
        /画像の説明/,
      ),
    ).toHaveValue("");
  });
});
