import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// The mock API lives in the page (MSW service worker); every page load starts from seed data.

async function expectAccessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`),
  ).toEqual([]);
}

test("login screens are accessible and the link logs in only on button press", async ({ page }) => {
  await page.goto("login");
  await expect(page.getByRole("heading", { level: 1, name: "ログイン" })).toBeVisible();
  await expect(page).toHaveTitle("ログイン | Pagewright 管理画面");
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expectAccessible(page);

  await page.goto("login/verify?token=valid-token");
  await expectAccessible(page);
  await page.getByRole("button", { name: "ログイン" }).click();
  await expect(page.getByRole("heading", { name: /ようこそ/ })).toBeVisible();
});

test("on a phone, the menu is a drawer and lists are cards", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("posts");
  await expect(page.getByRole("heading", { level: 1, name: "記事の一覧" })).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.getByRole("list", { name: /記事の一覧/ }).getByRole("listitem")).toHaveCount(3);
  await expectAccessible(page);

  // The drawer opens from the top bar and closes after moving to another screen.
  const menu = page.getByRole("navigation", { name: "メインメニュー" });
  await expect(menu.getByRole("link", { name: "タグ" })).not.toBeInViewport();
  const burger = page.getByRole("button", { name: "メニュー", exact: true });
  await expect(burger).toHaveAttribute("aria-expanded", "false");
  await burger.click();
  await expect(burger).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByRole("link", { name: "タグ" })).toBeInViewport();
  await expectAccessible(page);
  await menu.getByRole("link", { name: "タグ" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "タグ" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "タグ" })).not.toBeInViewport();
});

test("lists and management screens are accessible", async ({ page }) => {
  for (const [path, heading] of [
    ["", /ようこそ/],
    ["posts", "記事の一覧"],
    ["pages", "固定ページの一覧"],
    ["categories", "カテゴリ"],
    ["tags", "タグ"],
    ["media", "画像"],
    ["settings", "サイトの設定"],
    ["inquiries", "お問い合わせ"],
    ["members", "メンバー"],
    ["account", "アカウント"],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expectAccessible(page);
  }
});

test("the sidebar's site and account menus are accessible while open", async ({ page }) => {
  await page.goto("");
  await expect(page.getByRole("heading", { level: 1, name: /ようこそ/ })).toBeVisible();

  await page.getByRole("button", { name: /サイトを切り替える/ }).click();
  await expect(page.getByRole("menuitem", { name: "山田カフェ" })).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();

  // The items inside the labeled group still work with the arrow keys.
  await page.getByRole("button", { name: /アカウントのメニュー/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "ログイン中の端末" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "ログアウト" })).toBeFocused();
  await expect(page.getByRole("group", { name: "taro@example.jp でログイン中" })).toBeVisible();
  await expectAccessible(page);
});

test("home links to filtered lists; the filter follows back and forward", async ({ page }) => {
  await page.goto("");
  await page.getByRole("link", { name: "下書きの記事 1件を見る" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "記事の一覧" })).toBeVisible();
  await expect(page.getByLabel("状態")).toHaveValue("draft");
  await expect(page.getByRole("status").filter({ hasText: "下書きの記事：1件" })).toBeVisible();

  const search = page.getByRole("search", { name: "記事を探す" });
  await search.getByLabel("状態").selectOption({ label: "すべて" });
  await search.getByLabel("タイトルやURLで探す").fill("営業");
  await search.getByLabel("タイトルやURLで探す").press("Enter");
  await expect(page.getByText("「営業」の記事：1件")).toBeVisible();
  await expect(page.getByRole("row")).toHaveCount(2);
  await expectAccessible(page);

  await page.goBack();
  await expect(page.getByRole("row")).toHaveCount(4);
  await page.goBack();
  await expect(page.getByLabel("状態")).toHaveValue("draft");
  await page.goForward();
  await page.goForward();
  await expect(search.getByLabel("タイトルやURLで探す")).toHaveValue("営業");
});

test("categories are added from a dialog", async ({ page }) => {
  await page.goto("categories");
  await page.getByRole("button", { name: "カテゴリを追加" }).click();
  const dialog = page.getByRole("dialog", { name: "カテゴリを追加" });
  await expect(dialog.getByLabel(/カテゴリの名前/)).toBeVisible();
  await expectAccessible(page);
  await dialog.getByLabel(/カテゴリの名前/).fill("新築");
  await dialog.getByLabel(/カテゴリのURL/).fill("new-house");
  await dialog.getByRole("button", { name: "追加する" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("カテゴリ「新築」を追加しました。")).toBeVisible();
  await expect(page.getByRole("cell", { name: "新築", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "カテゴリを追加" })).toBeFocused();
});

test("members: inviting from a dialog and the role change are accessible", async ({ page }) => {
  await page.goto("members");
  await page.getByRole("button", { name: "メンバーを招待" }).click();
  const dialog = page.getByRole("dialog", { name: "メンバーを招待" });
  await expect(dialog.getByLabel(/メールアドレス/)).toBeVisible();
  await expectAccessible(page);
  await dialog.getByLabel(/メールアドレス/).fill("ichiro@example.jp");
  // The role is chosen with the keyboard.
  await dialog.getByRole("radio", { name: /編集者/ }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("radio", { name: /管理者/ })).toBeChecked();
  await dialog.getByRole("button", { name: "招待のメールを送る" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("ichiro@example.jp に招待のメールを送りました。")).toBeVisible();
  await expect(page.getByRole("cell", { name: "ichiro@example.jp", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "「佐藤花子」をサイトから外す" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("alertdialog").getByRole("button", { name: "外す" }).click();
  await expect(page.getByText("「佐藤花子」をこのサイトから外しました。")).toBeVisible();
  await expectAccessible(page);
});

test("the invitation link: log out of another account, then join", async ({ page }) => {
  // The mock is logged in as taro@example.jp; the invitation is for jiro@example.jp.
  await page.goto("invite/accept?token=invite-token");
  await expect(page.getByRole("heading", { level: 1, name: "サイトへの招待" })).toBeVisible();
  await expect(page.getByText(/いまは別のメールアドレス/)).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "ログアウトする" }).click();
  await expect(page.getByLabel("あなたの名前")).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("あなたの名前").fill("山田次郎");
  await page.getByLabel("あなたの名前").press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: "ようこそ、山田次郎 さん" }),
  ).toBeVisible();

  await page.goto("invite/accept?token=expired-token");
  await expect(page.getByRole("alert")).toContainText("有効期限");
  await expectAccessible(page);
});

test("site settings: contrast check, keyboard menu editing and saving", async ({ page }) => {
  await page.goto("settings");
  await expect(page.getByRole("heading", { level: 1, name: "サイトの設定" })).toBeVisible();

  // A light theme color is explained and blocks saving.
  const theme = page.getByRole("group", { name: "テーマカラー" });
  await theme.getByLabel(/色コード/).fill("#7fb3ff");
  await expect(theme.getByText(/明るすぎて/)).toBeVisible();
  await page.getByRole("button", { name: "設定を保存する" }).click();
  await expect(theme.getByLabel(/色コード/)).toBeFocused();
  await theme.getByLabel(/色コード/).fill("#0a4f8f");
  await expect(theme.getByText(/明るすぎて/)).toBeHidden();

  // Add two menu items and reorder them with the keyboard only.
  const menu = page.getByRole("region", { name: "メニュー" });
  for (const title of ["会社概要", "沿革"]) {
    await menu.getByRole("button", { name: "メニューに項目を追加" }).click();
    const dialog = page.getByRole("dialog", { name: "メニューに項目を追加" });
    // Search by title and choose with the keyboard; the result count is announced.
    const picker = dialog.getByRole("combobox", { name: /ページや記事/ });
    await picker.focus();
    await page.keyboard.type(title);
    await expect(page.getByText(`「${title}」に合う固定ページや記事：1件`)).toBeAttached();
    await expect(page.getByRole("option", { name: title })).toBeVisible();
    if (title === "沿革") await expectAccessible(page);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(picker).toHaveValue(title);
    await expect(picker).toHaveAttribute("aria-expanded", "false");
    await dialog.getByRole("button", { name: "追加する" }).click();
    await expect(dialog).toBeHidden();
  }
  await expectAccessible(page);
  await menu.getByRole("button", { name: "「沿革」を上へ移動" }).focus();
  await page.keyboard.press("Enter");
  await expect(menu.getByRole("listitem").first()).toContainText("沿革");
  await expect(menu.getByRole("button", { name: "「沿革」を下へ移動" })).toBeFocused();

  // With the mouse: clicking selects the shown choice, so typing searches afresh.
  const front = page.getByRole("combobox", { name: "トップに載せる固定ページ" });
  await expect(front).toHaveValue("載せない");
  await front.click();
  await page.keyboard.type("会社");
  await expect(page.getByText("「会社」に合う固定ページ：1件")).toBeAttached();
  await page.getByRole("option", { name: "会社概要" }).click();
  await expect(front).toHaveValue("会社概要");

  await page.getByRole("button", { name: "設定を保存する" }).click();
  await expect(page.getByText(/サイトの設定を保存しました/)).toBeVisible();
  await page.getByRole("link", { name: "タグ" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "タグ" })).toBeVisible();
});

test("editor is accessible and keyboard operable", async ({ page }) => {
  await page.goto("posts/3");
  const body = page.getByRole("textbox", { name: "本文" });
  await expect(body).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "お知らせ" })).toBeChecked();
  await expect(page.getByRole("group", { name: "公開日（日本時間）" })).toBeVisible();
  await expectAccessible(page);

  // The toolbar is a single Tab stop; arrow keys move between buttons.
  await page.getByLabel("タイトル").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("combobox", { name: "段落の種類" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("button", { name: "太字" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(body).toBeFocused();

  // The 「その他」 menu works with the keyboard and is accessible while open.
  await page.getByRole("button", { name: "その他" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "公開をやめる" })).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "その他" })).toBeFocused();
});

test("the alt text of an image in the body can be fixed", async ({ page }) => {
  await page.goto("posts/3");
  const body = page.getByRole("textbox", { name: "本文" });
  await body.click();
  await page.getByRole("button", { name: "画像を入れる" }).click();
  const upload = page.getByRole("dialog", { name: "画像を入れる" });
  await upload.getByLabel("画像ファイル").setInputFiles({
    name: "shop.png",
    mimeType: "image/png",
    buffer: Buffer.from("png"),
  });
  await upload.getByLabel("画像の説明（代替テキスト）").fill("店内");
  await upload.getByRole("button", { name: "アップロードして入れる" }).click();
  await expect(upload).toBeHidden();

  // The button appears only while an image is selected (as it is right after inserting).
  const fix = page.getByRole("button", { name: "画像の説明を直す" });
  await expect(fix).toBeVisible();
  await body.locator("p").first().click();
  await expect(fix).toBeHidden();
  await body.getByRole("img", { name: "店内" }).click();
  await fix.click();
  const dialog = page.getByRole("dialog", { name: "画像の説明を直す" });
  await expect(dialog.getByLabel("画像の説明（代替テキスト）")).toHaveValue("店内");
  await expectAccessible(page);
  await dialog.getByLabel("画像の説明（代替テキスト）").fill("店内の様子");
  await dialog.getByRole("button", { name: "変更する" }).click();
  await expect(dialog).toBeHidden();
  await expect(body.getByRole("img", { name: "店内の様子" })).toBeVisible();
});

test("the 動画・地図 dialog is accessible and inserts a map", async ({ page }) => {
  await page.goto("posts/3");
  const body = page.getByRole("textbox", { name: "本文" });
  await body.click();
  await page.getByRole("button", { name: "動画・地図を入れる" }).click();
  const dialog = page.getByRole("dialog", { name: "動画・地図を入れる" });
  await dialog.getByRole("radio", { name: "Google マップ" }).check();
  await dialog.getByRole("button", { name: "入れる" }).click();
  await expect(dialog.getByLabel("住所や場所の名前")).toHaveAccessibleDescription(
    /住所や場所の名前を入力してください/,
  );
  await expectAccessible(page);
  await dialog.getByLabel("住所や場所の名前").fill("東京駅");
  await dialog.getByRole("button", { name: "入れる" }).click();
  await expect(dialog).toBeHidden();
  await expect(body.getByText(/埋め込み（Googleマップ）/)).toBeVisible();
});

test("on a phone, the editor's actions stay in a slim bottom bar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("posts/3");
  const bar = page.getByRole("region", { name: "保存と公開" });
  await expect(bar.getByRole("button", { name: "変更を公開する" })).toBeInViewport();
  const box = await bar.boundingBox();
  expect(box?.height).toBeLessThan(64);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeCloseTo(844, 0);
  await expectAccessible(page);

  // The settings follow the body; 「その他」 jumps there.
  await bar.getByRole("button", { name: "その他" }).click();
  await page.getByRole("menuitem", { name: "公開日・URL・カテゴリなどの設定へ移動" }).click();
  await expect(page.getByRole("heading", { name: "公開", exact: true })).toBeFocused();
  await expect(page.getByRole("group", { name: "公開日（日本時間）" })).toBeInViewport();
  await expect(bar.getByRole("button", { name: "変更を公開する" })).toBeInViewport();

  // Notifications show at the top, not over the bar's buttons.
  await bar.getByRole("button", { name: "保存", exact: true }).click();
  const note = page.getByRole("status").filter({ hasText: "変更はありません。" });
  await expect(note).toBeVisible();
  const noteBox = await note.boundingBox();
  const barBox = await bar.boundingBox();
  expect((noteBox?.y ?? 0) + (noteBox?.height ?? 0)).toBeLessThan(barBox?.y ?? 0);
});

test("Japanese IME composition is not broken by the editor", async ({ page }) => {
  await page.goto("posts/1");
  const body = page.getByRole("textbox", { name: "本文" });
  await body.click();
  await page.keyboard.press("End");

  // Simulate an IME: composing text, then committing the conversion.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", {
    text: "とうきょう",
    selectionStart: 5,
    selectionEnd: 5,
  });
  await expect(body).toContainText("とうきょう");
  await cdp.send("Input.insertText", { text: "東京" });
  await expect(body).toContainText("本文です。東京");
  await expect(body).not.toContainText("とうきょう");

  // Add ruby to the converted word.
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.getByRole("button", { name: "ルビ" }).click();
  const dialog = page.getByRole("dialog", { name: "ルビ（ふりがな）" });
  await dialog.getByLabel(/ふりがな/).fill("とうきょう");
  await dialog.getByRole("button", { name: "ルビをつける" }).click();
  await expect(body.locator("ruby rt")).toHaveText("とうきょう");
  await expect(body.locator("ruby")).toContainText("東京");
});

test("unsaved changes are confirmed before leaving", async ({ page }) => {
  await page.goto("posts/1");
  await page.getByLabel("タイトル").fill("変更したタイトル");
  await page.getByRole("link", { name: "タグ" }).click();
  const dialog = page.getByRole("alertdialog", { name: "保存していない変更があります" });
  await expect(dialog).toBeVisible();
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "このページにとどまる" }).click();
  await page.getByRole("button", { name: "下書き保存" }).click();
  await expect(page.getByText("下書きを保存しました。")).toBeVisible();
  await page.getByRole("link", { name: "タグ" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "タグ" })).toBeVisible();
});

test("scheduling a post is accessible and keyboard operable", async ({ page }) => {
  await page.goto("posts/1");
  await page.getByRole("button", { name: "その他" }).click();
  await page.getByRole("menuitem", { name: "日時を決めて公開する" }).click();
  const dialog = page.getByRole("dialog", { name: "日時を決めて公開する" });
  await expect(dialog.getByLabel("日付")).toBeVisible();
  await expectAccessible(page);

  await dialog.getByLabel("日付").fill("2099-12-01");
  await dialog.getByLabel("時刻").fill("09:00");
  await dialog.getByLabel("時刻").press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "その他" })).toBeFocused();
  await expect(page.getByText("予約：2099年12月1日 9:00に公開")).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("button", { name: "予約を取り消す" }).click();
  await expect(page.getByText("予約を取り消しました。")).toBeVisible();
  await expect(page.getByText(/予約：/)).toBeHidden();
});

test("links and buttons that stand alone are at least 36px tall", async ({ page }) => {
  const tall = async (target: ReturnType<Page["getByRole"]>, min = 36) => {
    const box = await target.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(min);
  };
  await page.goto("posts/3");
  await tall(page.getByRole("link", { name: "記事の一覧" }));
  await tall(page.getByRole("link", { name: /公開中のページを見る/ }));
  await page.getByRole("button", { name: "確認用のリンクを作る" }).click();
  await tall(page.getByRole("dialog").getByRole("button", { name: "閉じる" }), 44);

  await page.goto("inquiries");
  await tall(page.getByRole("button", { name: /さんからのお問い合わせを開く/ }).first(), 44);
});

test("preview links are accessible and keyboard operable", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("posts/1");
  await page.getByLabel("タイトル").fill("プレビューの確認");
  await page.getByRole("button", { name: "確認用のリンクを作る" }).click();
  const dialog = page.getByRole("dialog", { name: "確認用のリンク" });
  await expect(dialog.getByText("有効なリンクはありません。")).toBeVisible();
  await expectAccessible(page);

  // Choose 7 days with the arrow keys, then create (unsaved changes are saved first).
  await dialog.getByRole("radio", { name: "3日" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("radio", { name: "7日" })).toBeChecked();
  await dialog.getByRole("button", { name: "保存してリンクを作る" }).click();
  const url = dialog.getByRole("textbox", { name: "確認用のリンク（URL）" });
  await expect(url).toBeFocused();
  await expect(url).toHaveValue(/\/p\/.+\/$/);
  await expect(page.getByText("保存していない変更があります", { exact: true })).toBeHidden();
  await dialog.getByRole("button", { name: "コピー" }).click();
  await expect(dialog.getByText(/コピーしました。/)).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await url.inputValue());
  await expectAccessible(page);

  await dialog.getByRole("button", { name: /まで有効なリンクを取り消す$/ }).click();
  const confirm = page.getByRole("alertdialog", { name: "このリンクを取り消しますか？" });
  await expect(confirm).toBeVisible();
  await expectAccessible(page);
  await confirm.getByRole("button", { name: "取り消す" }).click();
  await expect(dialog.getByText(/リンクを取り消しました。/)).toBeVisible();
  await expect(dialog.getByText("有効なリンクはありません。")).toBeVisible();
  await expect(url).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "確認用のリンクを作る" })).toBeFocused();
});
