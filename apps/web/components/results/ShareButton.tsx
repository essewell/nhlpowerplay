"use client";

import { useEffect, useState } from "react";
import { t } from "../../lib/copy.ts";
import { renderCard, type CardData } from "../../lib/share/card.ts";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Toast } from "../ui/Toast.tsx";

const TOAST_MS = 2400;

const canShareFile = (file: File): boolean =>
  typeof navigator.share === "function" && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });

/**
 * Share: the phone's own share sheet with the picture where the browser has one; otherwise the text is copied and a
 * plate shows the picture with "Save image". `text` gets the site's address. State is local; main thread only.
 */
export function ShareButton({ card, text }: { card: CardData; text: (url: string) => string }) {
  const [open, setOpen] = useState(false);
  const [image, setImage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (toast === null) return;
    const id = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(id);
  }, [toast]);
  useEffect(() => () => {
    if (image !== null) URL.revokeObjectURL(image);
  }, [image]);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text(window.location.origin));
      setToast(t("share.copied"));
    } catch (e) {
      console.warn(`PowerPlay: could not copy the result: ${e instanceof Error ? e.message : String(e)}`);
      setToast(t("share.copyFailed"));
    }
  };

  const share = async (): Promise<void> => {
    setBusy(true);
    const drawn = await renderCard(card);
    setBusy(false);
    if (!drawn.ok) console.warn(`PowerPlay: ${drawn.error}`);
    if (drawn.ok) {
      const file = new File([drawn.value], t("share.filename"), { type: "image/png" });
      if (canShareFile(file)) {
        try {
          await navigator.share({ files: [file], text: text(window.location.origin) });
          return;
        } catch (e) {
          // Closing the share sheet is not a failure; anything else falls through to the plate.
          if (e instanceof DOMException && e.name === "AbortError") return;
          console.warn(`PowerPlay: share sheet: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      setImage(URL.createObjectURL(drawn.value));
    }
    setFailed(!drawn.ok);
    setOpen(true);
    await copy();
  };

  return (
    <>
      <Button onClick={() => void share()} disabled={busy}>{t("share.cta")}</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t("share.dialog.title")}>
        {failed || image === null ? (
          <p className="m-0">{t("share.image.failed")}</p>
        ) : (
          // A blob made on this device: next/image has nothing to optimise.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            alt={t("share.image.alt", { headline: card.headline, result: card.result })}
            width={1200}
            height={630}
            className="block h-auto w-full border-2 border-ink"
          />
        )}
        <div className="mt-4 flex flex-wrap gap-3">
          {image !== null && !failed ? (
            <a href={image} download={t("share.filename")} className="key key-small focus-ring grow">{t("share.save")}</a>
          ) : null}
          <Button variant="secondary" fullWidth={false} className="grow" onClick={() => void copy()}>{t("share.copy")}</Button>
        </div>
        <Toast message={open ? toast : null} />
      </Dialog>
    </>
  );
}
