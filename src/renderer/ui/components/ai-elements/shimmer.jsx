import { cn } from "@/lib/utils";
import { memo } from "react";

/* Light passing over a word that stands for something still going.

   Two transforms and nothing else, so the compositor moves it and the page
   does no work while it runs. The strip of light slides along the word, and
   the bright copy of the word inside the strip slides back by as much, so the
   letters stay where they are. The copy is drawn from an attribute, so the
   word is in the document once. See .conn-shimmer in index.css. */
export const Shimmer = memo(({ children, as: Component = "p", className }) => {
  const words = Array.isArray(children) ? children.join("") : children;
  return (
    <Component className={cn("conn-shimmer", className)}>
      {children}
      {typeof words === "string" && (
        <span aria-hidden="true" className="conn-shimmer-light">
          <span data-words={words} />
        </span>
      )}
    </Component>
  );
});
Shimmer.displayName = "Shimmer";
