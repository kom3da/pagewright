import { Button, Group, Radio, Textarea } from "@mantine/core";
import type { Editor } from "@tiptap/react";
import { type FormEvent, useState } from "react";
import { Dialog } from "../components/ui/Dialog";
import { Form } from "../components/ui/Form";
import { type EmbedProvider, googleMapEmbed, youTubeEmbed } from "./embed";

type Props = { editor: Editor; open: boolean; onClose: () => void };

export function EmbedDialog({ editor, open, onClose }: Props) {
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="動画・地図を入れる"
      onCloseFocus={() => editor.commands.focus()}
    >
      {open && <EmbedForm editor={editor} onClose={onClose} />}
    </Dialog>
  );
}

const inputs = {
  youtube: {
    label: "動画のURL",
    description:
      "YouTube で動画の「共有」を押すと出る URL を貼り付けます。例：https://youtu.be/xxxxxxxxxxx",
    toEmbed: youTubeEmbed,
  },
  googlemap: {
    label: "住所や場所の名前",
    description:
      "例：東京都千代田区丸の内1-9-1 、東京駅 。Google マップの「共有」の「地図を埋め込む」で表示される HTML を貼り付けることもできます。",
    toEmbed: googleMapEmbed,
  },
} as const;

function EmbedForm({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [provider, setProvider] = useState<EmbedProvider>("youtube");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();
  const input = inputs[provider];

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const result = input.toEmbed(value);
    if (result.error !== undefined) {
      setError(result.error);
      return;
    }
    editor.chain().focus().insertEmbed({ provider, url: result.url }).run();
    onClose();
  };

  return (
    <Form onSubmit={onSubmit} gap="md">
      <Radio.Group
        label="入れるもの"
        value={provider}
        onChange={(v) => {
          setProvider(v as EmbedProvider);
          setError(undefined);
        }}
      >
        <Group gap="lg" mt={4}>
          <Radio value="youtube" label="YouTube の動画" />
          <Radio value="googlemap" label="Google マップ" />
        </Group>
      </Radio.Group>
      <Textarea
        label={input.label}
        description={input.description}
        required
        autosize
        minRows={2}
        value={value}
        onChange={(e) => setValue(e.currentTarget.value)}
        error={error}
      />
      <Group justify="flex-end" gap="sm">
        <Button onClick={onClose}>キャンセル</Button>
        <Button type="submit" variant="filled">
          入れる
        </Button>
      </Group>
    </Form>
  );
}
