import { Badge, Box, Button, Group, Radio, Stack, Text, Title } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { errorMessage } from "../api/client";
import { revisionQuery, revisionsQuery } from "../api/queries";
import type { ContentDetail, Revision } from "../api/types";
import { Dialog } from "../components/ui/Dialog";
import { ErrorMessage, Loading } from "../components/ui/feedback";
import { bodyLines } from "../editor/bodyText";
import { formatJapanDateTime } from "../lib/datetime";
import { diffLines } from "../lib/diff";
import classes from "./RevisionsDialog.module.css";

type Props = {
  content: ContentDetail;
  /** Unsaved edits, which going back discards. */
  dirty: boolean;
  open: boolean;
  onClose: () => void;
  /** Restores the revision; the dialog closes when it resolves to true. */
  onRestore: (revisionId: number, createdAt: string) => Promise<boolean>;
  onCloseFocus: () => void;
};

/** 保存の履歴: the saved revisions, how one differs from now, and going back to it. */
export function RevisionsDialog({ content, dirty, open, onClose, onRestore, onCloseFocus }: Props) {
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="保存の履歴"
      description="前に保存した内容を見て、その内容に戻せます。戻るのはタイトルと本文で、URL・カテゴリなどの設定は戻りません。"
      wide
      onCloseFocus={onCloseFocus}
    >
      {open && <History content={content} dirty={dirty} onClose={onClose} onRestore={onRestore} />}
    </Dialog>
  );
}

function History({ content, dirty, onClose, onRestore }: Omit<Props, "open" | "onCloseFocus">) {
  const { data, isPending, error } = useQuery(revisionsQuery(content.id));
  const [selected, setSelected] = useState<number | null>(null);
  const [restoring, setRestoring] = useState(false);

  if (isPending) return <Loading />;
  if (error) return <ErrorMessage>{errorMessage(error)}</ErrorMessage>;

  const chosen = data.find((r) => r.id === selected);
  const restore = async () => {
    if (!chosen) return;
    setRestoring(true);
    const done = await onRestore(chosen.id, chosen.createdAt).finally(() => setRestoring(false));
    if (done) onClose();
  };

  return (
    <Stack gap="lg">
      <Radio.Group
        label="保存した日時（新しい順）"
        description="30日より前のものは、新しいものから50個まで残っています。"
        value={selected === null ? null : String(selected)}
        onChange={(v) => setSelected(Number(v))}
      >
        <Stack gap="xs" mt="xs" className={classes.list}>
          {data.map((r) => (
            <Radio
              key={r.id}
              value={String(r.id)}
              label={
                <Group gap="xs" component="span">
                  <span>
                    {formatJapanDateTime(r.createdAt)}
                    {r.author && `　${r.author}`}
                  </span>
                  {r.id === content.revision.id && (
                    <Badge component="span" variant="light">
                      いまの内容
                    </Badge>
                  )}
                  {r.id === content.publishedRevisionId && (
                    <Badge component="span" variant="light" color="green">
                      公開中
                    </Badge>
                  )}
                </Group>
              }
              description={r.title || "（タイトルなし）"}
            />
          ))}
        </Stack>
      </Radio.Group>
      {chosen && (
        <Changes contentId={content.id} revisionId={chosen.id} current={content.revision} />
      )}
      {dirty && chosen && chosen.id !== content.revision.id && (
        <Text fw={700}>
          保存していない変更があります。この内容に戻すと、保存していない変更は失われます。
        </Text>
      )}
      <Group justify="flex-end" gap="sm">
        <Button onClick={onClose}>閉じる</Button>
        <Button
          variant="filled"
          disabled={!chosen || chosen.id === content.revision.id}
          loading={restoring}
          onClick={restore}
        >
          この内容に戻す
        </Button>
      </Group>
    </Stack>
  );
}

/** What going back to the revision would change in the saved title and body. */
function Changes({
  contentId,
  revisionId,
  current,
}: {
  contentId: number;
  revisionId: number;
  current: Revision;
}) {
  const { data, isPending, error } = useQuery(revisionQuery(contentId, revisionId));
  return (
    <Box component="section" aria-labelledby="pw-revision-changes">
      <Title order={3} size="h5" id="pw-revision-changes" mb="xs">
        この内容に戻すと変わるところ
      </Title>
      {isPending ? (
        <Loading />
      ) : error ? (
        <ErrorMessage>{errorMessage(error)}</ErrorMessage>
      ) : (
        <ChangeList current={current} revision={data} />
      )}
    </Box>
  );
}

function ChangeList({ current, revision }: { current: Revision; revision: Revision }) {
  if (revision.id === current.id) return <Text>いまの内容です。</Text>;
  const lines = diffLines(bodyLines(current.body), bodyLines(revision.body)).filter(
    (l) => l.kind !== "same",
  );
  const titleChanged = current.title !== revision.title;
  if (!titleChanged && lines.length === 0) {
    return <Text>タイトルと本文は、いまの内容と同じです。</Text>;
  }
  return (
    <Stack gap="xs">
      {titleChanged && (
        <Text>
          タイトル：「{current.title || "（なし）"}」→「{revision.title || "（なし）"}」
        </Text>
      )}
      {lines.length > 0 && (
        <Box component="ul" className={classes.changes}>
          {lines.map((l, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: lines may repeat; the list is static.
            <li key={i} className={l.kind === "added" ? classes.added : classes.removed}>
              <span className={classes.mark}>{l.kind === "added" ? "増える" : "消える"}</span>
              {l.text}
            </li>
          ))}
        </Box>
      )}
    </Stack>
  );
}
