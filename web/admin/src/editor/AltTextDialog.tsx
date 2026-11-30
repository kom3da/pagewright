import { Button, Group, Textarea } from "@mantine/core";
import type { Editor } from "@tiptap/react";
import { type FormEvent, useState } from "react";
import { Dialog } from "../components/ui/Dialog";
import { Form } from "../components/ui/Form";
import { altHint } from "./MediaDialog";

type Props = { editor: Editor; open: boolean; onClose: () => void };

/** Edits the alt text of the image selected in the body. */
export function AltTextDialog({ editor, open, onClose }: Props) {
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="画像の説明を直す"
      description="本文のこの場所の画像だけが変わります。"
      onCloseFocus={() => editor.commands.focus()}
    >
      {open && <AltTextForm editor={editor} onClose={onClose} />}
    </Dialog>
  );
}

function AltTextForm({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [alt, setAlt] = useState<string>(editor.getAttributes("image").alt ?? "");
  const [error, setError] = useState<string>();

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const value = alt.trim();
    if (!value) {
      setError("画像の説明（代替テキスト）を入力してください。");
      return;
    }
    editor.chain().focus().updateAttributes("image", { alt: value }).run();
    onClose();
  };

  return (
    <Form onSubmit={onSubmit} gap="md">
      <Textarea
        label="画像の説明（代替テキスト）"
        description={altHint}
        error={error}
        required
        value={alt}
        onChange={(e) => setAlt(e.currentTarget.value)}
      />
      <Group justify="flex-end" gap="sm">
        <Button onClick={onClose}>キャンセル</Button>
        <Button type="submit" variant="filled">
          変更する
        </Button>
      </Group>
    </Form>
  );
}
