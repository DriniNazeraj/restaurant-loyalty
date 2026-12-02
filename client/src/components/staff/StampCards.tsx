import { useRef, useState, type ReactNode } from "react";
import { AlertCircleIcon, CheckIcon, GiftIcon, Loader2Icon, UndoIcon, UserPlusIcon } from "lucide-react";
import { StampGrid } from "@/components/staff/StampGrid";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { StampCustomerState } from "@/lib/api-types";
import { formatE164 } from "@/lib/stamp-phone";
import { formatCountdown, useStampCooldown } from "@/lib/stamp-cooldown";
import { formatDate, formatTime } from "@/lib/format";

type Tone = "primary" | "success" | "muted";

/** 64px counter button. Success/muted are aria-disabled (not `disabled`) so they keep full contrast. */
function BigButton({
  tone = "primary",
  inert = false,
  onClick,
  children,
  testId,
}: {
  tone?: Tone;
  inert?: boolean;
  onClick?: () => void;
  children: ReactNode;
  testId: string;
}) {
  // Cooldown uses a 2px muted-foreground border (not border-transparent): fill vs card is ~1.1:1 in every theme.
  const look =
    tone === "success"
      ? "border border-transparent bg-success text-success-foreground"
      : tone === "muted"
        ? "border-2 border-muted-foreground bg-muted text-muted-foreground"
        : "btn-primary border border-transparent bg-primary text-primary-foreground hover:bg-primary/90";
  return (
    <button
      type="button"
      data-testid={testId}
      aria-disabled={inert || undefined}
      onClick={inert ? undefined : onClick}
      className={`flex min-h-16 w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-center text-xl leading-tight font-semibold transition-colors outline-none focus-visible:ring-4 focus-visible:ring-ring/50 ${look} ${
        inert ? "cursor-default" : "active:translate-y-px"
      }`}
    >
      {children}
    </button>
  );
}

export type FoundView = {
  data: StampCustomerState;
  /** A stamp was added on this screen just now (optimistic or confirmed). */
  stamped: boolean;
  /** Stamp request in flight: the next circle is shown filled already. */
  pending: "stamp" | "reward" | "welcome" | "undo" | null;
  /** Reward was just given (card restarted). */
  rewardGiven: boolean;
  addedBy: string | null;
  /** Client-clock deadline of the 60 s block, or null. */
  cooldownUntil: number | null;
  error: string | null;
};

export function FoundCard({
  view,
  owner,
  myId,
  stripHere,
  onAddStamp,
  onGiveReward,
  onUseWelcome,
  onUndo,
}: {
  view: FoundView;
  owner: boolean;
  myId: string | null;
  /** The Undo strip already covers this customer: don't show a second Undo. */
  stripHere: boolean;
  onAddStamp: () => void;
  onGiveReward: () => void;
  onUseWelcome: () => void;
  onUndo: () => void;
}) {
  const { data, stamped, pending, rewardGiven, addedBy, cooldownUntil, error } = view;
  const { contact, card, lastStamp, welcomeReward } = data;
  const cooldown = useStampCooldown(cooldownUntil);
  const optimistic = pending === "stamp";
  const count = Math.min(card.stampsRequired, card.stampCount + (optimistic ? 1 : 0));
  const full = !optimistic && (card.rewardReady || card.stampCount >= card.stampsRequired);
  // Owner: any time. Waiter: only their own stamp inside the 60 s window (server enforces; this hides the dead button).
  const canUndo = owner || (lastStamp?.addedById === myId && cooldown.active);
  const showUndo = canUndo && !stripHere && lastStamp !== null && !optimistic;

  let action: ReactNode;
  if (full) {
    action = (
      <BigButton testId="stamp-give-reward" inert={pending === "reward"} onClick={onGiveReward}>
        {pending === "reward" ? <Loader2Icon className="size-5 animate-spin" aria-hidden /> : <GiftIcon className="size-5" aria-hidden />}
        Give reward &amp; start new card
      </BigButton>
    );
  } else if (optimistic || (cooldown.active && stamped)) {
    action = (
      <BigButton testId="stamp-add" tone="success" inert>
        <CheckIcon className="size-6" aria-hidden />
        Stamp added ✓
      </BigButton>
    );
  } else if (cooldown.active) {
    action = (
      <>
        <BigButton testId="stamp-add" tone="muted" inert>
          Stamped just now ✓
        </BigButton>
        <p data-testid="stamp-cooldown" className="mt-2 text-center text-sm text-ink-muted tabular-nums">
          Next stamp in {formatCountdown(cooldown.seconds)}
          {lastStamp?.addedByName ? ` · stamped by ${lastStamp.addedByName}` : ""}
        </p>
      </>
    );
  } else {
    action = (
      <BigButton testId="stamp-add" inert={pending !== null} onClick={onAddStamp}>
        Add stamp
      </BigButton>
    );
  }

  return (
    <div data-testid="stamp-card" className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <h2 className="font-heading text-3xl font-bold break-words text-ink">{contact.name}</h2>
      <p className="mt-0.5 text-ink-muted tabular-nums">{formatE164(contact.phoneE164)}</p>

      {full ? (
        <div
          data-testid="stamp-full"
          className="mt-4 flex items-center gap-2 rounded-xl bg-ticket px-4 py-3 text-lg font-semibold text-ticket-foreground"
        >
          <GiftIcon className="size-5 shrink-0" aria-hidden />
          <span className="min-w-0 text-balance">
            Card full · {card.rewardTitle} <span className="whitespace-nowrap">on us</span>
          </span>
        </div>
      ) : null}

      {rewardGiven ? (
        <p className="mt-4 flex items-center gap-2 font-semibold text-success">
          <CheckIcon className="size-5" aria-hidden />
          Reward given ✓ · new card started
        </p>
      ) : null}

      <div className="mt-4">
        <StampGrid filled={count} total={card.stampsRequired} />
      </div>
      <p data-testid="stamp-count" className="mt-3 text-lg font-semibold text-ink">
        {count} of {card.stampsRequired} stamps
      </p>
      {stamped && addedBy ? (
        <p className="text-sm text-ink-muted">Added by {addedBy}, just now</p>
      ) : lastStamp ? (
        <p data-testid="stamp-last" className="text-sm text-ink-muted">
          Last stamp {lastStampWhen(lastStamp.addedAt)}
          {lastStamp.addedByName ? ` · ${lastStamp.addedByName}` : ""}
        </p>
      ) : (
        <p className="text-sm text-ink-muted">No stamps on this card yet.</p>
      )}

      {error ? (
        <Alert variant="destructive" className="mt-4">
          <AlertCircleIcon aria-hidden />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <div className="mt-4">{action}</div>

      {showUndo ? (
        <Button
          type="button"
          variant="ghost"
          data-testid="stamp-undo"
          className="mt-2 h-11 w-full rounded-xl"
          disabled={pending !== null}
          onClick={onUndo}
        >
          <UndoIcon className="size-4" aria-hidden />
          Undo last stamp
        </Button>
      ) : null}

      {welcomeReward && welcomeReward.status === "active" ? (
        <div
          data-testid="stamp-welcome"
          className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-3 text-sm"
        >
          <p className="text-ink-muted">
            Welcome reward: <span className="font-medium text-ink">{welcomeReward.title}</span> · not used yet
          </p>
          <Button
            type="button"
            variant="outline"
            className="h-11 shrink-0 rounded-xl px-3"
            disabled={pending !== null}
            onClick={onUseWelcome}
          >
            Mark as used
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function lastStampWhen(iso: string): string {
  const sameDay = formatDate(iso) === formatDate(new Date().toISOString());
  return sameDay ? `at ${formatTime(iso)}` : `on ${formatDate(iso)}`;
}

export function NotFoundCard({
  phoneLabel,
  pending,
  error,
  onSubmit,
  onChangeNumber,
}: {
  phoneLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (name: string) => void;
  onChangeNumber: () => void;
}) {
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const trimmed = name.trim();
  const nameError = touched && !trimmed ? "Enter the customer's name" : null;
  return (
    <form
      data-testid="stamp-not-found"
      noValidate
      className="rounded-2xl border-2 border-dashed border-border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (!trimmed) return nameRef.current?.focus();
        if (!pending) onSubmit(trimmed);
      }}
    >
      <h2 className="font-heading text-xl font-bold text-ink">No customer with {phoneLabel}</h2>
      <p className="mt-1 text-sm text-ink-muted">
        Add them now and give the first stamp.{" "}
        <button type="button" className="min-h-11 font-medium text-brand underline underline-offset-2" onClick={onChangeNumber}>
          Change number
        </button>
      </p>
      <div className="mt-3 flex flex-col gap-1.5">
        <Label htmlFor="stamp-new-name">Name</Label>
        <Input
          id="stamp-new-name"
          data-testid="stamp-new-name"
          ref={nameRef}
          value={name}
          maxLength={60}
          autoComplete="off"
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? "stamp-new-name-err" : undefined}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => setTouched(true)}
          className="h-14 rounded-xl text-xl"
        />
        {nameError ? (
          <p id="stamp-new-name-err" role="alert" className="text-sm text-danger">
            {nameError}
          </p>
        ) : null}
      </div>
      {error ? (
        <Alert variant="destructive" className="mt-3">
          <AlertCircleIcon aria-hidden />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <button
        type="submit"
        data-testid="stamp-add-new"
        aria-disabled={pending || undefined}
        className="btn-primary mt-4 flex min-h-16 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-center text-xl leading-tight font-semibold text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-4 focus-visible:ring-ring/50"
      >
        {pending ? <Loader2Icon className="size-5 animate-spin" aria-hidden /> : <UserPlusIcon className="size-5" aria-hidden />}
        Add customer &amp; first stamp
      </button>
      <p className="mt-2 text-xs text-ink-muted">They can add details later by scanning the QR.</p>
    </form>
  );
}

export function UndoStrip({
  name,
  count,
  total,
  pending,
  onUndo,
}: {
  name: string;
  count: number;
  total: number;
  pending: boolean;
  onUndo: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted px-3 py-1.5 text-sm text-ink">
      <p className="min-w-0 truncate">
        Last stamp: <span className="font-semibold">{name}</span> · {count} of {total}
      </p>
      <Button
        type="button"
        variant="outline"
        data-testid="stamp-undo"
        className="h-11 shrink-0 rounded-xl px-4"
        disabled={pending}
        onClick={onUndo}
      >
        <UndoIcon className="size-4" aria-hidden />
        Undo
      </Button>
    </div>
  );
}
