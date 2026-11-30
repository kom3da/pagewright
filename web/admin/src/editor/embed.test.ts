import { describe, expect, it } from "vitest";
import { googleMapEmbed, youTubeEmbed, youTubeID } from "./embed";

describe("youTubeID", () => {
  it.each([
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ?si=abc", "dQw4w9WgXcQ"],
    ["https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=10", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/shorts/dQw4w9WgXcQ/", "dQw4w9WgXcQ"],
    ["https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/live/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
  ])("%s", (url, id) => expect(youTubeID(url)).toBe(id));

  it.each([
    "https://www.youtube.com/@channel",
    "https://www.youtube.com/watch?v=short",
    "https://example.com/watch?v=dQw4w9WgXcQ",
    "javascript:alert(1)",
    "dQw4w9WgXcQ",
  ])("rejects %s", (url) => expect(youTubeID(url)).toBeNull());
});

describe("youTubeEmbed", () => {
  it("stores the URL as https", () => {
    expect(youTubeEmbed(" http://youtu.be/dQw4w9WgXcQ ")).toEqual({
      url: "https://youtu.be/dQw4w9WgXcQ",
    });
  });
  it("explains what to paste", () => {
    expect(youTubeEmbed("").error).toBe("動画のURLを入力してください。");
    expect(youTubeEmbed("https://example.com/").error).toMatch(/YouTube の動画のURL/);
  });
});

describe("googleMapEmbed", () => {
  it("searches an address", () => {
    expect(googleMapEmbed("東京都千代田区丸の内1-9-1")).toEqual({
      url: `https://www.google.com/maps?q=${encodeURIComponent("東京都千代田区丸の内1-9-1")}`,
    });
  });

  it("takes the src of the 「地図を埋め込む」 HTML", () => {
    const html =
      '<iframe src="https://www.google.com/maps/embed?pb=!1m18!1m12&amp;x=1" width="600" height="450" style="border:0;" allowfullscreen="" loading="lazy"></iframe>';
    expect(googleMapEmbed(html)).toEqual({
      url: "https://www.google.com/maps/embed?pb=!1m18!1m12&x=1",
    });
  });

  it("takes a map search URL", () => {
    expect(googleMapEmbed("https://www.google.co.jp/maps?q=東京駅").url).toBe(
      `https://www.google.co.jp/maps?q=${encodeURIComponent("東京駅")}`,
    );
  });

  it.each([
    "https://maps.app.goo.gl/abc",
    "https://www.google.com/maps/place/東京駅",
    '<iframe src="https://evil.example/maps/embed?pb=1"></iframe>',
  ])("rejects %s", (input) => expect(googleMapEmbed(input).error).toMatch(/地図は入れられません/));

  it("asks for something", () => {
    expect(googleMapEmbed(" ").error).toBe("住所や場所の名前を入力してください。");
  });
});
