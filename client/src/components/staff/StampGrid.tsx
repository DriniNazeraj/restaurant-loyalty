import { CheckIcon } from "lucide-react";

/** One circle per stamp, rows of 5 (DESIGN.md §11.3). Decorative: the text count carries the meaning. */
export function StampGrid({ filled, total }: { filled: number; total: number }) {
  return (
    <div className="grid w-fit grid-cols-5 gap-2" aria-hidden>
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
