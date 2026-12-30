import type { VectorIcon } from "@maple/shared";
import { BookOpen } from "lucide-react";

export function SpaceIcon({ icon, className = "size-5 shrink-0" }: {
  icon?: VectorIcon | null;
  className?: string;
}) {
  if (!icon) return <BookOpen aria-hidden className={className} />;
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={className}>
      {icon.map(({ fill, d }, index) => <path key={index} fill={fill} d={d} />)}
    </svg>
  );
}
