import { BlocksIcon } from "lucide-react";

import { AssetsNav } from "./assets-nav";

export function AssetsHeader({ description }: { description: string }) {
  return (
    <header className="mb-5 sm:mb-6">
      <div className="flex items-center gap-3 sm:gap-3.5">
        <span
          aria-hidden
          className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary ring-1 ring-primary/15 ring-inset sm:size-13"
        >
          <BlocksIcon className="size-6 sm:size-7" strokeWidth={1.8} />
        </span>
        <div className="min-w-0">
          <h1 className="font-serif text-2xl leading-tight font-semibold tracking-tight sm:text-3xl">
            资产
          </h1>
          <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted-foreground sm:text-sm">
            {description}
          </p>
        </div>
      </div>
      <AssetsNav />
    </header>
  );
}
