import { CheckIcon } from "lucide-react";
import { TacoStamp } from "@/components/stamps/TacoStamp";
import { stampRows } from "@/lib/stamp-style-registry";
import { useActiveStampStyle } from "@/lib/stamp-style";

/** One circle per stamp, rows of 5 (DESIGN.md §11.3). Decorative: the text count carries the meaning. */
export function StampGrid({ filled, total }: { filled: number; total: number }) {
  const style = useActiveStampStyle();
  if (style === "B-taco") return <TacoStampGrid filled={filled} total={total} />;
  return (
    <div className="grid w-fit grid-cols-5 gap-2" aria-hidden data-testid="stamp-grid">
      {Array.from({ length: total }, (_, i) => {
        const isFilled = i < filled;
        const isNext = i === filled;
        return (
          <span
            key={i}
            data-filled={isFilled}
            className={
              isFilled
                ? "flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground animate-in zoom-in-50 duration-150"
                : `size-12 rounded-full border-2 border-dashed border-input ${
                    isNext ? "ring-2 ring-ring ring-offset-2 ring-offset-card motion-safe:animate-pulse" : ""
                  }`
            }
          >
            {isFilled ? <CheckIcon className="size-6" strokeWidth={3} /> : null}
          </span>
        );
      })}
    </div>
  );
}

/** Serendiville B-taco (DESIGN.md §13.2): loaded taco = stamped, empty shell = to go. 3+2 for a 5-stamp card. */
function TacoStampGrid({ filled, total }: { filled: number; total: number }) {
  const rows = stampRows(total);
  const widest = Math.max(0, ...rows);
  const size = widest <= 3 ? 64 : widest === 4 ? 60 : 52;
  const starts = rows.map((_, r) => rows.slice(0, r).reduce((a, b) => a + b, 0));
  return (
    <div
      role="img"
      aria-label={`${filled} of ${total} stamps collected`}
      data-testid="stamp-grid"
      data-stamp-style="B-taco"
      className="flex flex-col items-center gap-1"
    >
      {rows.map((count, r) => (
        <div key={r} className="flex justify-center gap-2" data-testid="stamp-row">
          {Array.from({ length: count }, (_, c) => {
            const i = starts[r] + c;
            const isFilled = i < filled;
            return (
              <span
                key={i}
                data-testid="taco-stamp"
                data-index={i}
                data-filled={isFilled}
                data-next={i === filled}
                className={
                  isFilled
                    ? "block animate-in zoom-in-50 duration-150"
                    : i === filled
                      ? "block motion-safe:animate-pulse"
                      : "block"
                }
                style={{ width: size, height: size }}
              >
                <TacoStamp filled={isFilled} size={size} />
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}
