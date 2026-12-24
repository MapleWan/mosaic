import { BlocksIcon } from "lucide-react";

type AssetsHeaderProps = {
  title: string;
  description: string;
};

/**
 * 资产中枢页头：图标块 + 衬线大标题 + 说明。
 *
 * /assets 已从设置区升为顶级入口，不再复用 SettingsHeader 的
 * 「Settings / …」等宽眉题样式——改用图标块锚定身份，说明文字交代这一页管什么；
 * 标题字体与字号仍与全站页头同一语言（font-serif + tracking-tight），保持视觉一致。
 */
export function AssetsHeader({ title, description }: AssetsHeaderProps) {
  return (
    <header className="mb-6 flex items-start gap-3.5">
      <span
        aria-hidden
        className="mt-1.5 grid size-11 shrink-0 place-items-center rounded-[var(--radius-lg)] bg-primary/12 text-primary"
      >
        <BlocksIcon className="size-5" />
      </span>
      <div className="min-w-0">
        <h1 className="font-serif text-[2rem] leading-tight font-semibold tracking-tight text-balance sm:text-[2.4rem]">
          {title}
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
          {description}
        </p>
      </div>
    </header>
  );
}
