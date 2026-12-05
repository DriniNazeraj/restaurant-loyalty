import { useEffect, useRef, useState } from "react";
import { CameraOffIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { classifyScan } from "@/lib/pass-code";
import { createQrDecoder } from "@/lib/qr-decoder";

type Problem = { kind: "denied" | "insecure" | "nocamera" | "failed"; message: string };

const SCAN_EVERY_MS = 150;
const TABLE_TOAST = "That's the table QR. Scan the customer's Wallet card.";
const OTHER_TOAST = "That isn't a Wallet card. Scan the QR on the customer's Google Wallet card.";

type Props = {
  /** A pass code (`rlp_…`) was read. The dialog is closed by the parent. */
  onCode: (code: string) => void;
  onCancel: () => void;
  /** "Type phone instead": close and focus the phone field. */
  onTypePhone: () => void;
};

/**
 * DESIGN.md §12.4. Opens the back camera only once mounted (the parent mounts it on tap), decodes frames
 * until a pass QR shows up, and always stops the camera on read, cancel and unmount.
 */
export default function ScanDialog({ onCode, onCancel, onTypePhone }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [starting, setStarting] = useState(true);
  const onCodeRef = useRef(onCode);
  useEffect(() => {
    onCodeRef.current = onCode;
  });

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer = 0;
    let lastHint = { value: "", at: 0 };

    const stop = () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      if (videoRef.current) videoRef.current.srcObject = null;
    };

    async function start() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        const secure = window.isSecureContext;
        setProblem(
          secure
            ? { kind: "nocamera", message: "This browser can't use the camera. Type the phone instead." }
            : { kind: "insecure", message: "The camera only works on a secure (https) link. Open the app from its https address, or type the phone." },
        );
        setStarting(false);
        return;
      }
      try {
        const [decoder, media] = await Promise.all([
          createQrDecoder(),
          navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" } } }),
        ]);
        if (stopped) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        const video = videoRef.current;
        if (!video) return stop();
        video.srcObject = media;
        await video.play().catch(() => undefined);
        setStarting(false);

        const tick = async () => {
          if (stopped) return;
          try {
            if (video.readyState >= 2) {
              const value = await decoder.decode(video);
              if (stopped) return;
              if (value) {
                const kind = classifyScan(value);
                if (kind === "pass") {
                  navigator.vibrate?.(30);
                  stop();
                  onCodeRef.current(value.trim());
                  return;
                }
                // Same wrong QR stays in front of the camera: say it once every 3 s, not every frame.
                const now = Date.now();
                if (value !== lastHint.value || now - lastHint.at > 3000) {
                  lastHint = { value, at: now };
                  toast.message(kind === "table" ? TABLE_TOAST : OTHER_TOAST);
                }
              }
            }
          } catch {
            // one bad frame: keep scanning
          }
          if (!stopped) timer = window.setTimeout(() => void tick(), SCAN_EVERY_MS);
        };
        void tick();
      } catch (error) {
        if (stopped) return;
        const name = (error as DOMException)?.name;
        setStarting(false);
        if (name === "NotAllowedError" || name === "SecurityError") {
          setProblem({ kind: "denied", message: "Camera is blocked. Allow it in the browser settings, or type the phone." });
        } else if (name === "NotFoundError" || name === "OverconstrainedError") {
          setProblem({ kind: "nocamera", message: "No camera found on this device. Type the phone instead." });
        } else if (name === "NotReadableError") {
          setProblem({ kind: "failed", message: "The camera is busy in another app. Close it and try again, or type the phone." });
        } else {
          setProblem({ kind: "failed", message: "Couldn't start the camera. Type the phone instead." });
        }
      }
    }

    void start();
    return stop;
  }, []);

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onCancel())}>
      <DialogContent
        showCloseButton={false}
        data-testid="stamp-scan-dialog"
        aria-describedby="stamp-scan-caption"
        className="top-0 left-0 h-svh w-screen max-w-none translate-x-0 translate-y-0 grid-rows-[1fr_auto] gap-0 rounded-none bg-black p-0 text-white ring-0 sm:max-w-none"
      >
        <DialogTitle className="sr-only">Scan Google Wallet card</DialogTitle>
        <DialogDescription id="stamp-scan-caption" className="sr-only">
          Point the camera at the QR on the customer's Google Wallet card.
        </DialogDescription>

        <div className="relative flex min-h-0 flex-col items-center justify-center overflow-hidden px-6">
          <video
            ref={videoRef}
            data-testid="stamp-scan-video"
            muted
            playsInline
            autoPlay
            className={`absolute inset-0 size-full object-cover ${problem ? "hidden" : ""}`}
          />
          {problem ? (
            <div
              role="alert"
              data-testid={problem.kind === "denied" ? "stamp-scan-denied" : "stamp-scan-problem"}
              data-problem={problem.kind}
              className="relative z-10 flex max-w-sm flex-col items-center gap-4 text-center"
            >
              <CameraOffIcon className="size-10 text-white/70" aria-hidden />
              <p className="text-lg leading-snug">{problem.message}</p>
              <Button type="button" className="h-14 rounded-xl bg-white px-6 text-base text-black hover:bg-white/90" onClick={onTypePhone}>
                Type phone instead
              </Button>
            </div>
          ) : (
            <>
              <div aria-hidden className="relative z-10 size-60 rounded-3xl border-4 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
              <p
                data-testid="stamp-scan-caption"
                className="relative z-10 mt-6 max-w-xs rounded-full bg-black/75 px-4 py-2 text-center text-base font-medium text-white"
              >
                {starting ? "Starting the camera…" : "Point at the QR on the customer's Google Wallet card"}
              </p>
            </>
          )}
        </div>

        <div className="bg-black px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button
            type="button"
            variant="outline"
            data-testid="stamp-scan-cancel"
            className="h-14 w-full rounded-xl border-white/40 bg-transparent text-base text-white hover:bg-white/10 hover:text-white"
            onClick={onCancel}
          >
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
