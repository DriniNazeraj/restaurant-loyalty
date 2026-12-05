import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { AlertCircleIcon, ScanLineIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { FoundCard, NotFoundCard, UndoStrip, type FoundView } from "@/components/staff/StampCards";
import { PageHeader } from "@/components/staff/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api } from "@/lib/api";
import type { StampCustomerState } from "@/lib/api-types";
import { getStaffToken, isOwner, useStaffSession } from "@/lib/auth";
import { setDocumentMeta } from "@/lib/document-meta";
import { stampApi } from "@/lib/stamp-api";
import { cooldownDeadline, cooldownFromError } from "@/lib/stamp-cooldown";
import { formatE164, hasInvalidChars, isAutoSearchReady, isSubmittable, phoneKey } from "@/lib/stamp-phone";

// Camera + QR decoder: loaded only when staff tap "Scan card" (never part of the landing route).
const ScanDialog = lazy(() => import("@/components/staff/ScanDialog"));

const RESET_MS = 8000; // §11.4: clear the screen for the next customer
const UNDO_MS = 60_000; // §11.4: Undo strip lifetime
const SEARCH_DEBOUNCE_MS = 300;
const RATE_LIMIT_PAUSE_MS = 60_000;
const UNDO_FORBIDDEN = "Only the person who added it, or an owner, can undo this.";

type View =
  | { kind: "idle" }
  | { kind: "loading" }
  | ({ kind: "found" } & FoundView)
  | { kind: "notFound"; rawPhone: string; label: string; pending: boolean; error: string | null }
  | { kind: "unknownCard" }
  | { kind: "error"; message: string; retry: boolean; scan?: boolean };

type UndoInfo = { contactId: string; name: string; count: number; total: number; until: number };

function foundFrom(data: StampCustomerState, extra: Partial<FoundView> = {}): View {
  return {
    kind: "found",
    data,
    stamped: false,
    pending: null,
    rewardGiven: false,
    addedBy: null,
    cooldownUntil: cooldownDeadline(data),
    error: null,
    ...extra,
  };
}

export default function StampsPage() {
  const session = useStaffSession();
  const owner = isOwner(session);
  const myId = session?.staff.id ?? null;
  const myName = session?.staff.name ?? "you";

  const [phone, setPhone] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: "idle" });
  const [resetAt, setResetAt] = useState<number | null>(null);
  const [undo, setUndo] = useState<UndoInfo | null>(null);
  const [undoPending, setUndoPending] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const canScan = typeof window !== "undefined" && (!window.isSecureContext || Boolean(navigator.mediaDevices?.getUserMedia));

  const inputRef = useRef<HTMLInputElement>(null);
  const lastKey = useRef("");
  const controller = useRef<AbortController | null>(null);
  const pausedUntil = useRef(0);

  useEffect(() => {
    setDocumentMeta({ title: "Add a stamp" });
    inputRef.current?.focus();
  }, []);

  const patchFound = useCallback((patch: Partial<FoundView>) => {
    setView((v) => (v.kind === "found" ? { ...v, ...patch } : v));
  }, []);

  const reset = useCallback(() => {
    controller.current?.abort();
    lastKey.current = "";
    setPhone("");
    setFieldError(null);
    setView({ kind: "idle" });
    setResetAt(null);
    setAnnounce("");
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }, []);

  // 8 s after a stamp / reward: clear for the next customer. Typing or tapping the card cancels (setResetAt(null)).
  useEffect(() => {
    if (resetAt === null) return;
    const id = window.setTimeout(reset, Math.max(0, resetAt - Date.now()));
    return () => window.clearTimeout(id);
  }, [resetAt, reset]);

  // Undo strip lives for 60 s.
  useEffect(() => {
    if (!undo) return;
    const id = window.setTimeout(() => setUndo(null), Math.max(0, undo.until - Date.now()));
    return () => window.clearTimeout(id);
  }, [undo]);

  const show = useCallback((next: View) => {
    setView(next);
    if (next.kind === "found") {
      const { card, contact } = next.data;
      setAnnounce(`${contact.name}, ${card.stampCount} of ${card.stampsRequired} stamps`);
    } else if (next.kind === "notFound") {
      setAnnounce(`No customer with ${next.label}`);
    }
  }, []);

  /** Look up one exact number. Never lists customers; 404 = not found. */
  const lookup = useCallback(
    async (raw: string, opts: { force?: boolean; keepAfterError?: boolean } = {}) => {
      const token = getStaffToken();
      const key = phoneKey(raw);
      if (!token) return;
      if (!opts.force && key === lastKey.current) return;
      if (Date.now() < pausedUntil.current) {
        setFieldError("Too many searches, wait a minute.");
        return;
      }
      controller.current?.abort();
      const ctl = new AbortController();
      controller.current = ctl;
      lastKey.current = key;
      setFieldError(null);
      setResetAt(null);
      setView({ kind: "loading" });
      try {
        const data = await stampApi.lookupByPhone(token, raw.trim(), ctl.signal);
        if (ctl.signal.aborted) return;
        show(foundFrom(data));
      } catch (error) {
        if (ctl.signal.aborted || (error as Error).name === "AbortError") return;
        if (error instanceof ApiError && error.code === "NOT_FOUND") {
          const e164 = /\+\d{6,}/.exec(error.message)?.[0];
          show({ kind: "notFound", rawPhone: raw.trim(), label: e164 ? formatE164(e164) : raw.trim(), pending: false, error: null });
          return;
        }
        lastKey.current = "";
        if (error instanceof ApiError && error.code === "VALIDATION_ERROR") {
          setView({ kind: "idle" });
          setFieldError("That doesn't look like a phone number");
        } else if (error instanceof ApiError && error.code === "RATE_LIMITED") {
          pausedUntil.current = Date.now() + RATE_LIMIT_PAUSE_MS;
          setView({ kind: "idle" });
          setFieldError("Too many searches, wait a minute.");
        } else {
          setView({
            kind: "error",
            message: error instanceof ApiError ? error.message : "Couldn't search. Try again.",
            retry: true,
          });
        }
      }
    },
    [show],
  );

  /** A pass QR was read: same result card as a phone lookup (DESIGN.md §12.4). */
  const lookupPass = useCallback(
    async (code: string) => {
      const token = getStaffToken();
      if (!token) return;
      controller.current?.abort();
      const ctl = new AbortController();
      controller.current = ctl;
      lastKey.current = "";
      setPhone("");
      setFieldError(null);
      setResetAt(null);
      setView({ kind: "loading" });
      try {
        const data = await stampApi.lookupByPass(token, code, ctl.signal);
        if (ctl.signal.aborted) return;
        show(foundFrom(data));
      } catch (error) {
        if (ctl.signal.aborted || (error as Error).name === "AbortError") return;
        if (error instanceof ApiError && (error.code === "NOT_FOUND" || error.code === "VALIDATION_ERROR")) {
          setView({ kind: "unknownCard" });
          setAnnounce("That card isn't one of ours.");
        } else if (error instanceof ApiError && error.code === "RATE_LIMITED") {
          pausedUntil.current = Date.now() + RATE_LIMIT_PAUSE_MS;
          setView({ kind: "error", message: "Too many scans, wait a minute.", retry: false });
        } else {
          setView({
            kind: "error",
            message: error instanceof ApiError ? error.message : "Couldn't look up the card. Try again.",
            retry: true,
            scan: true,
          });
        }
      }
    },
    [show],
  );

  function openScanner() {
    if (Date.now() < pausedUntil.current) {
      setFieldError("Too many searches, wait a minute.");
      return;
    }
    setResetAt(null);
    setScanOpen(true);
  }

  function typePhoneInstead() {
    setScanOpen(false);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }

  // Auto-search 300 ms after the last keystroke, only on a full number.
  useEffect(() => {
    if (!isAutoSearchReady(phone)) return;
    const id = window.setTimeout(() => void lookup(phone), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(id);
  }, [phone, lookup]);

  function onPhoneChange(value: string) {
    setPhone(value);
    setResetAt(null);
    setFieldError(null);
    if (phoneKey(value) !== lastKey.current) {
      // A different number: drop the old result (no stale customer under a new number).
      if (view.kind !== "idle" && view.kind !== "loading") setView({ kind: "idle" });
      if (!isAutoSearchReady(value)) {
        controller.current?.abort();
        lastKey.current = "";
        if (view.kind === "loading") setView({ kind: "idle" });
      }
    }
  }

  function onPhoneSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (hasInvalidChars(phone)) return setFieldError("That doesn't look like a phone number");
    if (!isSubmittable(phone)) return setFieldError("Check the number");
    void lookup(phone, { force: view.kind === "error" });
  }

  const refresh = useCallback(
    async (data: StampCustomerState, extra: Partial<FoundView> = {}) => {
      const token = getStaffToken();
      if (!token) return;
      try {
        const fresh = await stampApi.lookupByPhone(token, data.contact.phoneE164);
        show(foundFrom(fresh, extra));
      } catch {
        patchFound({ pending: null, error: "Couldn't refresh this customer. Search the number again." });
      }
    },
    [patchFound, show],
  );

  async function addStamp() {
    if (view.kind !== "found" || view.pending) return;
    const token = getStaffToken();
    if (!token) return;
    const before = view.data;
    setResetAt(null);
    patchFound({ pending: "stamp", error: null });
    try {
      const data = await stampApi.addStamp(token, before.contact.id);
      const full = data.card.rewardReady || data.card.stampCount >= data.card.stampsRequired;
      show(foundFrom(data, { stamped: true, addedBy: myName, cooldownUntil: cooldownDeadline(data) ?? Date.now() + 60_000 }));
      if (!full) setResetAt(Date.now() + RESET_MS);
      setUndo({ contactId: data.contact.id, name: data.contact.name, count: data.card.stampCount, total: data.card.stampsRequired, until: Date.now() + UNDO_MS });
      navigator.vibrate?.(30);
    } catch (error) {
      const until = cooldownFromError(error);
      if (until !== null) {
        // Blocked for 60 s (e.g. another phone stamped first): a normal state, not an error.
        patchFound({ pending: null, stamped: false, cooldownUntil: until, error: null });
        void refresh(before); // pulls "stamped by {staff}" and the exact deadline
      } else if (error instanceof ApiError && error.code === "CARD_FULL") {
        void refresh(before);
      } else if (error instanceof ApiError && error.code === "NOT_FOUND") {
        toast.error("That customer is no longer there.");
        reset();
      } else if (error instanceof ApiError && error.code === "RATE_LIMITED") {
        patchFound({ pending: null, error: "Too many taps, wait a moment and try again." });
      } else {
        patchFound({ pending: null, error: "Couldn't add the stamp. Check the connection and try again." });
      }
    }
  }

  async function giveReward() {
    if (view.kind !== "found" || view.pending) return;
    const token = getStaffToken();
    if (!token) return;
    const before = view.data;
    setResetAt(null);
    patchFound({ pending: "reward", error: null });
    try {
      const data = await stampApi.giveReward(token, before.contact.id);
      show(foundFrom(data, { rewardGiven: true, cooldownUntil: null }));
      setUndo(null);
      setResetAt(Date.now() + RESET_MS);
    } catch (error) {
      if (error instanceof ApiError && error.code === "CARD_NOT_FULL") {
        // Someone already gave it (or a stamp was undone): show the real state.
        toast.message("This card was already updated.");
        void refresh(before);
      } else {
        patchFound({ pending: null, error: "Couldn't give the reward. Check the connection and try again." });
      }
    }
  }

  async function markWelcomeUsed() {
    if (view.kind !== "found" || view.pending || !view.data.welcomeReward) return;
    const token = getStaffToken();
    if (!token) return;
    const before = view.data;
    setResetAt(null);
    patchFound({ pending: "welcome", error: null });
    try {
      const { reward } = await api.redeemReward(token, before.welcomeReward!.code);
      setView((v) =>
        v.kind === "found" && v.data.contact.id === before.contact.id
          ? { ...v, pending: null, data: { ...v.data, welcomeReward: { ...v.data.welcomeReward!, status: reward.status, redeemedAt: reward.redeemedAt } } }
          : v,
      );
      toast.success("Welcome reward marked as used");
    } catch (error) {
      if (error instanceof ApiError && (error.code === "ALREADY_REDEEMED" || error.code === "REWARD_EXPIRED")) {
        void refresh(before);
      } else {
        patchFound({ pending: null, error: "Couldn't mark it as used. Try again." });
      }
    }
  }

  async function undoStamp(contactId: string, fromStrip: boolean) {
    const token = getStaffToken();
    if (!token) return;
    if (fromStrip) setUndoPending(true);
    else patchFound({ pending: "undo", error: null });
    try {
      const data = await stampApi.undoStamp(token, contactId);
      toast.success(`Stamp undone · ${data.contact.name} ${data.card.stampCount} of ${data.card.stampsRequired}`);
      setUndo((u) => (u?.contactId === contactId ? null : u));
      setView((v) => {
        if (v.kind !== "found" || v.data.contact.id !== contactId) return v;
        return foundFrom(data);
      });
      setResetAt(null);
    } catch (error) {
      const message =
        error instanceof ApiError && error.code === "FORBIDDEN"
          ? UNDO_FORBIDDEN
          : error instanceof ApiError && error.code === "NO_STAMP_TO_UNDO"
            ? "There's no stamp left to undo."
            : "Couldn't undo. Try again.";
      toast.error(message);
      if (error instanceof ApiError && (error.code === "FORBIDDEN" || error.code === "NO_STAMP_TO_UNDO")) {
        setUndo((u) => (u?.contactId === contactId ? null : u));
      }
      if (!fromStrip) patchFound({ pending: null });
    } finally {
      setUndoPending(false);
    }
  }

  async function createCustomer(name: string) {
    if (view.kind !== "notFound") return;
    const token = getStaffToken();
    if (!token) return;
    const { rawPhone, label } = view;
    setView({ ...view, pending: true, error: null });
    try {
      const data = await stampApi.createContact(token, { name, phone: rawPhone, addStamp: true });
      show(foundFrom(data, { stamped: true, addedBy: myName, cooldownUntil: cooldownDeadline(data) ?? Date.now() + 60_000 }));
      setResetAt(Date.now() + RESET_MS);
      setUndo({ contactId: data.contact.id, name: data.contact.name, count: data.card.stampCount, total: data.card.stampsRequired, until: Date.now() + UNDO_MS });
    } catch (error) {
      if (error instanceof ApiError && error.code === "CONTACT_EXISTS") {
        void lookup(rawPhone, { force: true });
      } else {
        const message =
          error instanceof ApiError && error.code === "VALIDATION_ERROR"
            ? error.fields.name ?? error.fields.phone ?? "Check the name and number."
            : "Couldn't add the customer. Check the connection and try again.";
        setView({ kind: "notFound", rawPhone, label, pending: false, error: message });
      }
    }
  }

  const stripHere = undo !== null && view.kind === "found" && view.data.contact.id === undo.contactId;

  const showPrefix = !/^\s*(\+|00)/.test(phone);
  const hint = !phone.trim() && !fieldError;

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <PageHeader title="Add a stamp" description="Type the customer's phone number." />

      <form onSubmit={onPhoneSubmit} noValidate className="flex flex-col gap-1.5">
        <Label htmlFor="stamp-phone" className="sr-only">
          Customer phone number
        </Label>
        <div className="flex items-start gap-2">
        <div className="relative min-w-0 flex-1">
          {showPrefix ? (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-2xl text-ink-muted tabular-nums"
            >
              +355
            </span>
          ) : null}
          <input
            id="stamp-phone"
            data-testid="stamp-phone"
            ref={inputRef}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            enterKeyHint="search"
            autoFocus
            maxLength={32}
            value={phone}
            placeholder={showPrefix ? "69 123 4567" : undefined}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby="stamp-phone-help"
            onChange={(e) => onPhoneChange(e.target.value)}
            onBlur={() => {
              if (phone.trim() && !isSubmittable(phone) && !hasInvalidChars(phone)) setFieldError("Check the number");
            }}
            className={`h-16 w-full rounded-xl border-2 border-input bg-card pr-14 text-2xl text-ink tabular-nums outline-none placeholder:text-ink-muted/70 focus-visible:border-ring focus-visible:ring-4 focus-visible:ring-ring/30 aria-invalid:border-danger ${
              showPrefix ? "pl-[5.25rem]" : "pl-4"
            }`}
          />
          {phone ? (
            <button
              type="button"
              aria-label="Clear phone number"
              onClick={reset}
              className="absolute top-1/2 right-2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-ink-muted hover:bg-muted"
            >
              <XIcon className="size-5" aria-hidden />
            </button>
          ) : null}
        </div>
        {canScan ? (
          <Button
            type="button"
            variant="outline"
            data-testid="stamp-scan"
            aria-label="Scan Google Wallet card"
            className="size-16 shrink-0 rounded-xl border-2 border-input bg-card"
            onClick={openScanner}
          >
            <ScanLineIcon className="size-7" aria-hidden />
          </Button>
        ) : null}
        </div>
        <p
          id="stamp-phone-help"
          role={fieldError ? "alert" : undefined}
          className={`flex min-h-5 items-center gap-1.5 text-sm ${fieldError ? "text-danger" : "text-ink-muted"}`}
        >
          {fieldError ? <AlertCircleIcon className="size-4 shrink-0" aria-hidden /> : null}
          {fieldError ??
            (hint ? "Type the number the customer says. Works with or without the 0 at the start." : "\u00A0")}
        </p>
      </form>

      {undo ? (
        <UndoStrip
          name={undo.name}
          count={undo.count}
          total={undo.total}
          pending={undoPending}
          onUndo={() => void undoStamp(undo.contactId, true)}
        />
      ) : null}

      <div onPointerDownCapture={() => setResetAt(null)} onFocusCapture={() => setResetAt(null)}>
        {view.kind === "loading" ? (
          <Skeleton className="h-48 rounded-2xl" aria-busy="true" role="status" aria-label="Searching" />
        ) : view.kind === "found" ? (
          <FoundCard
            view={view}
            owner={owner}
            myId={myId}
            stripHere={stripHere}
            onAddStamp={() => void addStamp()}
            onGiveReward={() => void giveReward()}
            onUseWelcome={() => void markWelcomeUsed()}
            onUndo={() => void undoStamp(view.data.contact.id, false)}
          />
        ) : view.kind === "notFound" ? (
          <NotFoundCard
            key={view.label}
            phoneLabel={view.label}
            pending={view.pending}
            error={view.error}
            onSubmit={(name) => void createCustomer(name)}
            onChangeNumber={() => {
              inputRef.current?.focus();
              inputRef.current?.select();
            }}
          />
        ) : view.kind === "unknownCard" ? (
          <div
            data-testid="stamp-scan-unknown"
            role="status"
            className="rounded-2xl border-2 border-dashed border-border bg-card p-4"
          >
            <h2 className="font-heading text-xl font-bold text-ink">That card isn't one of ours.</h2>
            <p className="mt-1 text-ink-muted">Scan again, or type the customer's phone number.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" className="h-12 rounded-xl" onClick={openScanner}>
                Scan again
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-12 rounded-xl"
                onClick={() => {
                  setView({ kind: "idle" });
                  inputRef.current?.focus();
                }}
              >
                Type phone instead
              </Button>
            </div>
          </div>
        ) : view.kind === "error" ? (
          <Alert variant="destructive">
            <AlertCircleIcon aria-hidden />
            <AlertDescription>
              <p>{view.message}</p>
{view.retry ? (
              <Button type="button" variant="outline" className="mt-2 h-11 rounded-xl" onClick={() => (view.scan ? openScanner() : void lookup(phone, { force: true }))}>
                {view.scan ? "Scan again" : "Try again"}
              </Button>
) : null}
            </AlertDescription>
          </Alert>
        ) : null}
      </div>

      {scanOpen ? (
        <Suspense fallback={null}>
          <ScanDialog
            onCode={(code) => {
              setScanOpen(false);
              void lookupPass(code);
            }}
            onCancel={() => {
              setScanOpen(false);
              window.setTimeout(() => inputRef.current?.focus(), 0);
            }}
            onTypePhone={typePhoneInstead}
          />
        </Suspense>
      ) : null}

      <div role="status" aria-live="polite" className="sr-only" data-testid="stamp-status">
        {announce}
      </div>
    </div>
  );
}
