"use client";

import { startTransition, useState, type FormEvent, type ReactNode } from "react";
import { EvidencePhotoPicker } from "@/components/evidence-photo-picker";
import { prepareAdminInspectionEvidence } from "@/app/(dashboard)/admin/checkouts/actions";
import { prepareCheckoutEvidence } from "@/app/(dashboard)/staff/checkouts/actions";
import { createClient } from "@/lib/supabase/client";
import { validateEvidenceFiles } from "@/lib/photo-limits";
import { CHECKOUT_PHOTO_UPLOAD_CONCURRENCY, mapCheckoutPhotos } from "@/lib/checkout-photo-uploads";
import { prepareOperationalEvidencePhotos } from "@/lib/operational-evidence-compression";

type CompletionProps = { roomId: string; kind: "inspection" | "completion" | "cleaning"; action: (data: FormData) => Promise<void>; children: ReactNode; buttonLabel: string };
type SelectedPhoto = { file: File; uploadedPath?: string };

export function CheckoutCompletionForm(props: CompletionProps) {
  return <CompletionForm key={`${props.roomId}/${props.kind}`} {...props}/>;
}

function CompletionForm({ roomId, kind, action, children, buttonLabel }: CompletionProps) {
  const [selection, setSelection] = useState<SelectedPhoto[]>([]);
  const photos = selection.map(entry => entry.file);
  function selectPhotos(files: File[]) {
    const previous = [...selection];
    setSelection(files.map(file => {
      const index = previous.findIndex(entry => entry.file === file);
      return index < 0 ? { file } : previous.splice(index, 1)[0];
    }));
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    // An upload error must keep the form values available for a retry.
    event.preventDefault();
    if (busy) return;
    const invalid = kind === "inspection" && !photos.length ? null : validateEvidenceFiles(photos);
    if (invalid) {
      setError(invalid);
      return;
    }
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setProgress(photos.length ? "Preparing photos…" : "Saving inspection…");
    const attempt = selection.map(entry => ({ ...entry }));
    try {
      data.delete("photoPaths");
      const missing = attempt.flatMap((entry, index) => entry.uploadedPath ? [] : [index]);
      if (missing.length || !attempt.length) {
        const files = await prepareOperationalEvidencePhotos(missing.map(index => attempt[index].file));
        if (files.length) setProgress("Preparing photo uploads…");
        const descriptors = files.map(file => ({ type: file.type, size: file.size }));
        const prepared = kind === "inspection"
          ? await prepareAdminInspectionEvidence(roomId, descriptors)
          : await prepareCheckoutEvidence(roomId, kind, descriptors);
        if ("error" in prepared) throw new Error(prepared.error);
        const storage = createClient().storage.from("checkout-evidence");
        let uploaded = attempt.length - missing.length;
        if (files.length) setProgress(`Uploaded ${uploaded} of ${attempt.length} photos…`);
        await mapCheckoutPhotos(files, CHECKOUT_PHOTO_UPLOAD_CONCURRENCY, async (photo, index) => {
          const { path, token } = prepared.uploads[index];
          const { error: uploadError } = await storage.uploadToSignedUrl(path, token, photo);
          if (uploadError) throw new Error(`Photo ${missing[index] + 1} could not upload: ${uploadError.message}`);
          attempt[missing[index]].uploadedPath = path;
          uploaded += 1;
          setProgress(`Uploaded ${uploaded} of ${attempt.length} photos…`);
        });
      }
      for (const entry of attempt) {
        if (!entry.uploadedPath) throw new Error("Photo upload is incomplete. Please retry.");
        data.append("photoPaths", entry.uploadedPath);
      }
      // The next submit after saving is a new action, even if the form stays mounted.
      setSelection(photos.map(file => ({ file })));
    } catch (cause) {
      setSelection(attempt);
      setError(cause instanceof Error ? cause.message : "Unable to upload photos. Please try again.");
      setBusy(false);
      setProgress("");
      return;
    }
    setProgress(photos.length ? "Saving all photos…" : "Saving inspection…");
    // Run the server action in a transition so Next handles the result and redirects.
    startTransition(async () => {
      try {
        await action(data);
      } finally {
        setBusy(false);
        setProgress("");
      }
    });
  }
  return (
    <form method="post" onSubmit={submit}>
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        {children}
        <EvidencePhotoPicker
          label={kind === "inspection" ? "Inspection photos (optional)" : "Completion photos *"}
          photos={photos}
          onChange={selectPhotos}
          disabled={busy}
        />
        {error && <p className="error" role="alert">{error}</p>}
        {progress && <p role="status">{progress}</p>}
        <button type="submit" className="button" disabled={busy}>{busy ? "Saving…" : buttonLabel}</button>
      </fieldset>
    </form>
  );
}
