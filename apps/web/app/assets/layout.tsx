import type { ReactNode } from "react";

export default function AssetsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="assets-workspace mx-auto w-full max-w-6xl px-4 pt-6 pb-16 sm:px-6 sm:pt-9">
      {children}
    </div>
  );
}
