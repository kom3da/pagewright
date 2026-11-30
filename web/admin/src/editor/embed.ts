// What the editor accepts for an embed node. The rules follow internal/render/embed.go,
// which builds the iframe on the public site and drops URLs it does not recognize.

export type EmbedProvider = "youtube" | "googlemap";

type Result = { url: string; error?: undefined } | { url?: undefined; error: string };

/** A web URL turned into https (the body only stores https URLs). */
function webURL(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) return null;
  u.protocol = "https:";
  return u;
}

const youTubeIDRe = /^[A-Za-z0-9_-]{11}$/;

/** The video ID of the usual YouTube URL forms (watch?v=, youtu.be/, embed/, shorts/, live/). */
export function youTubeID(raw: string): string | null {
  const u = webURL(raw);
  if (!u) return null;
  const host = u.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/^m\./, "");
  let id = "";
  if (host === "youtu.be") id = u.pathname.slice(1);
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v") ?? "";
    for (const p of ["/embed/", "/shorts/", "/live/"]) {
      if (u.pathname.startsWith(p)) id = u.pathname.slice(p.length).replace(/\/$/, "");
    }
  }
  return youTubeIDRe.test(id) ? id : null;
}

export function youTubeEmbed(input: string): Result {
  const value = input.trim();
  if (!value) return { error: "動画のURLを入力してください。" };
  if (!youTubeID(value)) {
    return {
      error:
        "YouTube の動画のURLを入力してください。動画の「共有」で表示される URL（https://youtu.be/… など）が使えます。",
    };
  }
  return { url: (webURL(value) as URL).href };
}

const googleHosts = new Set([
  "google.com",
  "www.google.com",
  "maps.google.com",
  "google.co.jp",
  "www.google.co.jp",
  "maps.google.co.jp",
]);

/** Whether a Google Maps URL can be embedded: an "embed a map" URL or a search URL. */
export function isGoogleMapURL(u: URL): boolean {
  if (!googleHosts.has(u.hostname.toLowerCase())) return false;
  const path = u.pathname.replace(/\/$/, "");
  if (path === "/maps/embed") {
    const pb = u.searchParams.get("pb") ?? "";
    return pb !== "" && pb.length <= 4096;
  }
  if (path === "/maps" || path === "") {
    const q = u.searchParams.get("q") ?? "";
    return q.trim() !== "" && q.length <= 1024;
  }
  return false;
}

/**
 * A Google map from what people have at hand: the HTML of Google Maps' 「地図を埋め込む」,
 * a map URL, or an address or place name (shown as a map search).
 */
export function googleMapEmbed(input: string): Result {
  const value = input.trim();
  if (!value) return { error: "住所や場所の名前を入力してください。" };
  const src = /<iframe[^>]*\ssrc=["']([^"']+)["']/i.exec(value)?.[1]?.replaceAll("&amp;", "&");
  if (src || /^https?:\/\//i.test(value)) {
    const u = webURL(src ?? value);
    if (u && isGoogleMapURL(u)) return { url: u.href };
    return {
      error:
        "この URL の地図は入れられません。住所や場所の名前を入力するか、Google マップの「共有」の「地図を埋め込む」で表示される HTML をそのまま貼り付けてください。",
    };
  }
  if (value.length > 200) return { error: "住所や場所の名前は200文字までにしてください。" };
  return { url: `https://www.google.com/maps?q=${encodeURIComponent(value)}` };
}
