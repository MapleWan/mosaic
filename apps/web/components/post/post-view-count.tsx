"use client";

import { useEffect, useRef, useState } from "react";
import { EyeIcon } from "lucide-react";
import { POST_VIEW_VISITOR_COOKIE, type PostViewResultDto } from "@maple/shared";

import { api } from "@/lib/api/client";
import { formatNumber } from "@/lib/format";

/** 访客标识 Cookie 有效期：一年（续读同一浏览器当日去重靠它） */
const VISITOR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

function readVisitorId(): string | null {
  const prefix = `${POST_VIEW_VISITOR_COOKIE}=`;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(prefix)) continue;
    const value = decodeURIComponent(trimmed.slice(prefix.length));
    if (value) return value;
  }
  return null;
}

function ensureVisitorId(): void {
  if (readVisitorId()) return;
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${POST_VIEW_VISITOR_COOKIE}=${encodeURIComponent(id)}; Max-Age=${VISITOR_COOKIE_MAX_AGE}; Path=/; SameSite=Lax${secure}`;
}

type PostViewCountProps = {
  spaceSlug: string;
  postSlug: string;
  initialCount: number;
  /** owner 自己访问不计数：跳过上报，只做展示 */
  skip?: boolean;
};

/**
 * 文章阅读量展示 + 阅读上报。
 *
 * 上报放在客户端挂载后显式 POST，而不是详情 GET：服务端渲染与 Next.js Link
 * 预取都会打到详情页，写副作用会让列表页没点开的文章也涨阅读量。
 * 匿名访客用浏览器级 Cookie 标识去重（跨设备 / 换网络会得到新标识并正常计数），
 * 与 API 侧的日级去重口径配合。
 */
export function PostViewCount({
  spaceSlug,
  postSlug,
  initialCount,
  skip = false,
}: PostViewCountProps) {
  const [count, setCount] = useState(initialCount);
  const reportedKey = useRef<string | null>(null);

  useEffect(() => {
    setCount(initialCount);
  }, [initialCount]);

  useEffect(() => {
    if (skip) return;
    const key = `${spaceSlug}/${postSlug}`;
    if (reportedKey.current === key) return;
    reportedKey.current = key;
    ensureVisitorId();

    void api
      .post<PostViewResultDto>(
        `/spaces/${encodeURIComponent(spaceSlug)}/posts/${encodeURIComponent(postSlug)}/view`,
      )
      .then((data) => {
        if (typeof data?.viewCount === "number") setCount(data.viewCount);
      })
      .catch(() => {
        // 上报失败不影响阅读，保持服务端返回的初始值
      });
  }, [postSlug, skip, spaceSlug]);

  return (
    <span
      className="inline-flex items-center gap-1"
      title="同一访客当日只计一次，作者本人访问不计数"
    >
      <EyeIcon className="size-3.5" aria-hidden />
      {formatNumber(count)} 阅读
    </span>
  );
}
