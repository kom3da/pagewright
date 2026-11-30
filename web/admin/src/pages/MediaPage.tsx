import { List, Stack, Text, Title } from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, errorMessage } from "../api/client";
import { mediaQuery, mediaStorageQuery, mediaUsageQuery } from "../api/queries";
import type { Media } from "../api/types";
import { AnchorLink } from "../components/ui/AnchorLink";
import { ErrorMessage, Loading } from "../components/ui/feedback";
import { notify } from "../components/ui/notify";
import { PageHeader } from "../components/ui/PageHeader";
import { MediaPicker, UploadForm } from "../editor/MediaDialog";

/** Bytes in MB, one decimal (as the server's quota message). */
const mb = (n: number) => `${(Math.ceil((n * 10) / 2 ** 20) / 10).toFixed(1)}MB`;

export function MediaPage() {
  const queryClient = useQueryClient();
  // Remounts the upload form after an upload, which clears it.
  const [uploads, setUploads] = useState(0);

  const saveAlt = async (m: Media, alt: string) => {
    try {
      await api.patchMedia(m.id, alt);
    } catch (e) {
      notify(errorMessage(e), "error");
      return;
    }
    void queryClient.invalidateQueries({ queryKey: mediaQuery.queryKey });
    notify(`画像の説明を「${alt}」にしました。`);
  };

  return (
    <>
      <PageHeader
        title="画像"
        description="アップロードした画像の一覧です。記事や固定ページに入れるときは、本文のツールバーの「画像」から選びます。"
      />
      <Stack gap="xl">
        <Storage />
        <UploadForm
          key={uploads}
          submitLabel="アップロードする"
          headingOrder={2}
          onUploaded={(m) => {
            setUploads((n) => n + 1);
            notify(`画像「${m.altText}」をアップロードしました。`);
          }}
        />
        <MediaPicker
          title="アップロードした画像"
          headingOrder={2}
          pickLabel="説明を保存する"
          // The server refuses to delete an image in use and says where to remove it.
          inBody={() => false}
          onPick={saveAlt}
          details={(m) => <Usage key={m.id} media={m} />}
        />
      </Stack>
    </>
  );
}

function Storage() {
  const { data } = useQuery(mediaStorageQuery);
  if (!data) return null;
  return (
    <Text>
      使っている容量：{mb(data.usedBytes)}
      {data.quotaBytes !== null && `（上限 ${mb(data.quotaBytes)}）`}
    </Text>
  );
}

/** Where the selected image is shown, which is why it may not be deletable. */
function Usage({ media }: { media: Media }) {
  const { data, isPending, error } = useQuery(mediaUsageQuery(media.id));
  return (
    <Stack gap="xs" mb="md">
      <Text size="sm">
        ファイル名：{media.filename}（{mb(media.sizeBytes)}）
      </Text>
      <Title order={3} size="sm">
        使っているところ
      </Title>
      {isPending ? (
        <Loading />
      ) : error ? (
        <ErrorMessage>{errorMessage(error)}</ErrorMessage>
      ) : data.contents.length === 0 && !data.logo ? (
        <Text size="sm">どこにも使っていません。</Text>
      ) : (
        <List size="sm">
          {data.contents.map((c) => (
            <List.Item key={c.id}>
              <AnchorLink
                to={c.type === "post" ? "/posts/$id" : "/pages/$id"}
                params={{ id: String(c.id) }}
              >
                {c.type === "post" ? "記事" : "固定ページ"}「{c.title || "（タイトルなし）"}」
              </AnchorLink>
            </List.Item>
          ))}
          {data.logo && <List.Item>サイトのロゴ</List.Item>}
        </List>
      )}
      <Text size="sm" c="dimmed">
        ここで直した説明は、これから本文に入れるときに使われます。すでに本文に入れた画像の説明は変わりません（本文の画像を選んで「画像の説明を直す」で直します）。
      </Text>
    </Stack>
  );
}
