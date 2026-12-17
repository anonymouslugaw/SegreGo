import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Camera, Check } from "lucide-react";
import type { ReasonCode } from "../lib/types";
import { db, type OutboxCheck, type RouteStop } from "./db";
import { compressPhoto } from "./photo";
import { bagRule, enabledReasons, readSettings, REASONS } from "./reasons";
import { t } from "./strings";
import { logCheck } from "./sync";

// Bottom sheet for Hindi (ARCHITECTURE.md §8.2 step 2): one tap picks a reason, an optional
// photo is compressed and kept with the refusal, I-save logs it, Kanselahin leaves the stop
// untouched.

interface TakenPhoto {
  blob: Blob;
  url: string;
}

interface ReasonSheetProps {
  stop: RouteStop;
  onLogged: (check: OutboxCheck) => void;
  onClose: () => void;
}

export default function ReasonSheet({ stop, onLogged, onClose }: ReasonSheetProps) {
  // undefined while Dexie loads; null when no settings were cached
  const settings = useLiveQuery(readSettings, []);
  const [picked, setPicked] = useState<ReasonCode | null>(null);
  const [saving, setSaving] = useState(false);
  // A ref, not state: two taps in the same frame would both see saving === false
  const savingRef = useRef(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<TakenPhoto | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [photoError, setPhotoError] = useState(false);

  // Frees the thumbnail's object URL when the photo is retaken or the sheet closes
  useEffect(() => {
    if (!photo) return;
    return () => URL.revokeObjectURL(photo.url);
  }, [photo]);

  async function takePhoto(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // Cleared so picking the same file again (a retake) still fires change
    input.value = "";
    if (!file) return;
    setCompressing(true);
    setPhotoError(false);
    try {
      const blob = await compressPhoto(file);
      setPhoto({ blob, url: URL.createObjectURL(blob) });
    } catch (error) {
      // The crew sees the Filipino message; the detail goes to the Sync log (RULES.md §8.8)
      setPhotoError(true);
      const detail = error instanceof Error ? error.message : String(error);
      await db.syncLog.add({ at: Date.now(), type: "error", message: `photo: ${detail}` });
    } finally {
      setCompressing(false);
    }
  }

  async function save() {
    if (!picked || compressing || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      onLogged(await logCheck(stop, "refused", picked, photo?.blob ?? null));
      onClose();
    } catch (error) {
      // Crew errors are shown in the Sync log (RULES.md §8.8); the sheet stays open to retry
      const detail = error instanceof Error ? error.message : String(error);
      await db.syncLog.add({ at: Date.now(), type: "error", message: `refuse: ${detail}` });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end bg-black/50">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reason-title"
        className="rounded-t-2xl bg-white p-4 pb-6 shadow-lg"
      >
        <h2 id="reason-title" className="mb-1 text-xl font-bold">
          {t("reason.title")}
        </h2>
        <p className="mb-3 text-lg text-slate-600">{stop.label}</p>
        <div className="grid gap-2" role="radiogroup" aria-labelledby="reason-title">
          {settings !== undefined && enabledReasons(settings).map((code) => {
            const { label, icon: Icon, color } = REASONS[code];
            const selected = picked === code;
            return (
              <button
                key={code}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setPicked(code)}
                style={{ backgroundColor: color }}
                className={`flex min-h-14 items-center gap-3 rounded-xl px-4 text-left text-lg font-semibold text-white ${
                  selected ? "ring-4 ring-slate-900 ring-offset-2" : ""
                }`}
              >
                <Icon aria-hidden className="size-7 shrink-0" />
                <span className="flex-1">
                  {label}
                  {code === "KULAY" && settings && (
                    <span className="block text-base font-normal">{bagRule(settings)}</span>
                  )}
                </span>
                {selected && <Check aria-hidden className="size-7 shrink-0" />}
              </button>
            );
          })}
        </div>
        <div className="mt-4">
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(event) => void takePhoto(event)}
            className="hidden"
            data-testid="photo-input"
          />
          <button
            type="button"
            onClick={() => cameraRef.current?.click()}
            disabled={compressing || saving}
            className="flex min-h-14 w-full items-center gap-3 rounded-xl border-2 border-slate-400 px-4 text-left text-lg font-semibold text-slate-800 disabled:opacity-40"
          >
            <Camera aria-hidden className="size-7 shrink-0" />
            <span className="flex-1">{t("reason.photo")}</span>
            {photo && (
              <>
                <img src={photo.url} alt="" className="size-10 rounded object-cover" />
                <Check aria-hidden className="size-7 shrink-0 text-green-700" />
              </>
            )}
          </button>
          <p className="mt-1 text-lg text-slate-600">{t("reason.photoNote")}</p>
          {photoError && (
            <p role="alert" className="mt-1 text-lg font-semibold text-red-700">
              {t("reason.photoError")}
            </p>
          )}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="min-h-14 rounded-xl border-2 border-slate-400 text-lg font-semibold text-slate-800"
          >
            {t("reason.cancel")}
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!picked || saving || compressing}
            className="min-h-14 rounded-xl bg-slate-900 text-lg font-semibold text-white disabled:opacity-40"
          >
            {t("reason.save")}
          </button>
        </div>
      </div>
    </div>
  );
}
