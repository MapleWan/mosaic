import type { ReactNode } from "react";

/**
 * 设置区统一外壳：容器宽度与上下留白只在这里定义一次。
 * 四个 tab 页各自写一遍时很容易漂移（曾经 /settings/import 独用 max-w-5xl，
 * 切换页签就横向跳 128px），所以页面内部只负责页头与内容。
 */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-12">{children}</div>;
}
