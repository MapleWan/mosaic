/**
 * Mermaid 主题适配：把站点 CSS token（OKLCH / 可能带透明度）解析成 sRGB hex，
 * 映射为 Mermaid `base` 主题的 themeVariables。
 *
 * - mermaid 内部使用 khroma 做颜色派生（只支持 hex / rgb 等常见格式），
 *   直接把 oklch() 传进去会解析失败，因此先用 1×1 canvas 取像素转成 hex；
 * - 站点 token 里的 --border 等在暗色下带 alpha（oklch(1 0 0 / 12%)），
 *   这里按「叠在 --card 上」的视觉效果合成出实色；
 * - 既跟随亮暗模式，也跟随色板（六套 palette）切换：调用方在主题变化时重新构建配置。
 */
import type { MermaidConfig } from "mermaid";
import type { ResolvedMode } from "@/lib/theme";

type Rgb = { r: number; g: number; b: number };

let canvasCtx: CanvasRenderingContext2D | null = null;

function getCanvasCtx(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  if (!canvasCtx) {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    canvasCtx = canvas.getContext("2d", { willReadFrequently: true });
  }
  return canvasCtx;
}

/** 用 canvas 解析任意 CSS 颜色，返回 [r, g, b, a(0-1)]；无法解析时返回 null */
function parseCssColor(value: string): [number, number, number, number] | null {
  const ctx = getCanvasCtx();
  if (!ctx || !value) return null;

  // 先写入哨兵值：若赋值无效，fillStyle 会保持哨兵值不变
  const sentinel = "#010203";
  ctx.fillStyle = sentinel;
  ctx.fillStyle = value;
  if (ctx.fillStyle === sentinel && value.trim().toLowerCase() !== sentinel) {
    return null;
  }

  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const data = ctx.getImageData(0, 0, 1, 1).data;
  return [data[0], data[1], data[2], data[3] / 255];
}

function toHex({ r, g, b }: Rgb): string {
  const channel = (n: number) =>
    Math.round(Math.max(0, Math.min(255, n)))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** 按 weightA 的比例混合两种颜色（weightA=1 取 a，0 取 b） */
function mix(a: Rgb, b: Rgb, weightA: number): Rgb {
  const w = Math.max(0, Math.min(1, weightA));
  return {
    r: a.r * w + b.r * (1 - w),
    g: a.g * w + b.g * (1 - w),
    b: a.b * w + b.b * (1 - w),
  };
}

function translucentOver(rgb: Rgb, alpha: number, backdrop: Rgb): Rgb {
  return mix(rgb, backdrop, alpha);
}

/** 兜底色（仅在 canvas 不可用等极端情况下使用），取 violet 色板近似值 */
const FALLBACK_LIGHT = {
  "--background": "#fbf9fd",
  "--card": "#fefdff",
  "--foreground": "#2e2a3b",
  "--muted": "#f3f1f8",
  "--muted-foreground": "#6f6a80",
  "--primary": "#6d3fc4",
  "--primary-foreground": "#fdfbff",
  "--accent": "#e9dff9",
  "--border": "#e0dce8",
  "--destructive": "#b03040",
  "--chart-1": "#6d3fc4",
  "--chart-2": "#a44a8f",
  "--chart-3": "#4f6fc4",
  "--chart-4": "#3f8fa8",
  "--chart-5": "#b68a3a",
};

const FALLBACK_DARK = {
  "--background": "#17141f",
  "--card": "#232030",
  "--foreground": "#f1eef7",
  "--muted": "#2b2738",
  "--muted-foreground": "#b0a9bf",
  "--primary": "#b295f3",
  "--primary-foreground": "#221b33",
  "--accent": "#3a2f52",
  "--border": "#4a4560",
  "--destructive": "#e06a75",
  "--chart-1": "#b295f3",
  "--chart-2": "#c98ab8",
  "--chart-3": "#8a9ee8",
  "--chart-4": "#84bccd",
  "--chart-5": "#d9bd7a",
};

/**
 * 构建当前 DOM 主题对应的 mermaid 初始化配置。
 * 必须在浏览器环境调用（读取 getComputedStyle 与 canvas）。
 */
export function buildMermaidConfig(resolved: ResolvedMode): MermaidConfig {
  const dark = resolved === "dark";
  const rootStyle = getComputedStyle(document.documentElement);
  const fallback = dark ? FALLBACK_DARK : FALLBACK_LIGHT;

  const rawVar = (name: keyof typeof FALLBACK_LIGHT): string => {
    const value = rootStyle.getPropertyValue(name).trim();
    return value || fallback[name];
  };

  const readColor = (name: keyof typeof FALLBACK_LIGHT, backdrop?: Rgb): Rgb => {
    const parsed = parseCssColor(rawVar(name));
    if (!parsed) {
      // 兜底 token 都是 hex，一定可解析
      const fb = parseCssColor(fallback[name]);
      if (!fb) return { r: 128, g: 128, b: 128 };
      const [r, g, b, a] = fb;
      if (backdrop && a < 1) return translucentOver({ r, g, b }, a, backdrop);
      return { r, g, b };
    }
    const [r, g, b, a] = parsed;
    if (backdrop && a < 1) return translucentOver({ r, g, b }, a, backdrop);
    return { r, g, b };
  };

  const card = readColor("--card");
  const foreground = readColor("--foreground");
  const muted = readColor("--muted");
  const mutedForeground = readColor("--muted-foreground");
  const primary = readColor("--primary");
  const primaryForeground = readColor("--primary-foreground");
  const accent = readColor("--accent");
  // --border 在暗色下是半透明白，叠到卡片底色上合成实色
  const border = readColor("--border", card);
  const destructive = readColor("--destructive");
  const charts = (
    ["--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5"] as const
  ).map((name) => readColor(name));

  // 节点：柔和主色底 + 主色描边；连线用偏低对比的次级前景色
  const nodeFill = accent;
  const nodeBorder = mix(primary, card, dark ? 0.5 : 0.42);
  const lineColor = mix(mutedForeground, card, 0.86);
  const softText = mix(foreground, card, 0.82);
  const clusterFill = mix(accent, card, 0.42);
  const edgeLabelBg = card;

  const chartSoft = charts.map((c) => mix(c, card, 0.3));
  const chartStrong = charts.map((c) => mix(c, foreground, 0.8));

  const pieColors = [
    ...charts,
    ...charts.map((c) => mix(c, card, 0.66)),
    ...chartStrong.slice(0, 2),
  ];

  const pieVars = Object.fromEntries(
    pieColors.map((color, index) => [`pie${index + 1}`, toHex(color)]),
  );

  const scaleVars = Object.fromEntries(
    Array.from({ length: 12 }, (_, index) => [
      `cScale${index}`,
      toHex(index % 2 === 0 ? charts[(index / 2) % charts.length] : chartSoft[Math.floor(index / 2) % charts.length]),
    ]),
  );

  const gitVars = Object.fromEntries(
    charts.map((color, index) => [`git${index}`, toHex(color)]),
  );

  const fillTypeVars = Object.fromEntries(
    [accent, chartSoft[1], chartSoft[2], chartSoft[3], chartSoft[4], chartSoft[0], muted, card].map(
      (color, index) => [`fillType${index}`, toHex(color)],
    ),
  );

  const fontFamily =
    (typeof document !== "undefined" && getComputedStyle(document.body).fontFamily) ||
    '"Noto Sans SC", ui-sans-serif, system-ui, sans-serif';

  const themeVariables: Record<string, string | boolean> = {
    darkMode: dark,
    background: toHex(card),
    fontSize: "15px",
    fontFamily,

    // 核心：节点 / 连线 / 文本
    primaryColor: toHex(nodeFill),
    primaryTextColor: toHex(foreground),
    primaryBorderColor: toHex(nodeBorder),
    secondaryColor: toHex(mix(charts[1], card, 0.18)),
    secondaryTextColor: toHex(foreground),
    secondaryBorderColor: toHex(border),
    tertiaryColor: toHex(mix(charts[2], card, 0.16)),
    tertiaryTextColor: toHex(foreground),
    tertiaryBorderColor: toHex(border),
    mainBkg: toHex(nodeFill),
    nodeBorder: toHex(nodeBorder),
    lineColor: toHex(lineColor),
    textColor: toHex(foreground),
    titleColor: toHex(foreground),
    edgeLabelBackground: toHex(edgeLabelBg),

    // 子图 / 聚类
    clusterBkg: toHex(clusterFill),
    clusterBorder: toHex(border),

    // 备注 / 错误
    noteBkgColor: toHex(mix(charts[4], card, 0.2)),
    noteTextColor: toHex(foreground),
    noteBorderColor: toHex(mix(charts[4], card, 0.55)),
    errorBkgColor: toHex(mix(destructive, card, 0.15)),
    errorTextColor: toHex(destructive),

    // 时序图
    actorBkg: toHex(nodeFill),
    actorBorder: toHex(nodeBorder),
    actorTextColor: toHex(foreground),
    actorLineColor: toHex(lineColor),
    signalColor: toHex(lineColor),
    signalTextColor: toHex(foreground),
    labelBoxBkgColor: toHex(nodeFill),
    labelBoxBorderColor: toHex(nodeBorder),
    labelTextColor: toHex(foreground),
    loopTextColor: toHex(foreground),
    activationBkgColor: toHex(mix(primary, card, 0.22)),
    activationBorderColor: toHex(primary),
    sequenceNumberColor: toHex(primaryForeground),

    // 状态 / 类图等
    labelBackgroundColor: toHex(card),
    altBackground: toHex(mix(muted, card, 0.6)),
    classText: toHex(foreground),
    stateBorder: toHex(nodeBorder),
    compositeBackground: toHex(clusterFill),
    compositeTitleBackground: toHex(mix(accent, card, 0.28)),
    innerEndBackground: toHex(lineColor),
    specialStateColor: toHex(primary),

    // 饼图
    ...pieVars,
    pieTitleTextColor: toHex(foreground),
    pieSectionTextColor: toHex(primaryForeground),
    pieLegendTextColor: toHex(foreground),
    pieStrokeColor: toHex(card),
    pieOuterStrokeColor: toHex(border),
    pieOpacity: "1",

    // 甘特图
    sectionBkgColor: toHex(mix(accent, card, 0.28)),
    altSectionBkgColor: toHex(card),
    sectionBkgColor2: toHex(mix(muted, card, 0.6)),
    taskBkgColor: toHex(mix(primary, card, 0.25)),
    taskBorderColor: toHex(nodeBorder),
    taskTextColor: toHex(foreground),
    taskTextDarkColor: toHex(foreground),
    taskTextLightColor: toHex(foreground),
    taskTextOutsideColor: toHex(foreground),
    taskTextClickableColor: toHex(primary),
    activeTaskBkgColor: toHex(primary),
    activeTaskBorderColor: toHex(primary),
    doneTaskBkgColor: toHex(mix(muted, card, 0.75)),
    doneTaskBorderColor: toHex(border),
    critBkgColor: toHex(destructive),
    critBorderColor: toHex(destructive),
    todayLineColor: toHex(primary),
    gridColor: toHex(border),
    excludeBkgColor: toHex(muted),

    // Git 图
    ...gitVars,
    commitLabelColor: toHex(foreground),
    commitLabelBackground: toHex(card),
    tagLabelColor: toHex(foreground),
    tagLabelBackground: toHex(mix(accent, card, 0.5)),
    tagLabelBorder: toHex(border),

    // 时间线
    ...scaleVars,

    // C4 / 架构 / 块图等
    ...fillTypeVars,
    borderColor: toHex(border),
    arrowheadColor: toHex(lineColor),

    // 象限图
    quadrant1Fill: toHex(mix(chartSoft[0], card, 0.55)),
    quadrant2Fill: toHex(mix(chartSoft[1], card, 0.55)),
    quadrant3Fill: toHex(mix(chartSoft[2], card, 0.55)),
    quadrant4Fill: toHex(mix(chartSoft[3], card, 0.55)),
    quadrant1TextFill: toHex(foreground),
    quadrant2TextFill: toHex(foreground),
    quadrant3TextFill: toHex(foreground),
    quadrant4TextFill: toHex(foreground),
    quadrantPointFill: toHex(primary),
    quadrantPointTextFill: toHex(foreground),
    quadrantXAxisTextFill: toHex(mutedForeground),
    quadrantYAxisTextFill: toHex(mutedForeground),
    quadrantTitleFill: toHex(foreground),
    quadrantInternalBorderStrokeFill: toHex(border),
    quadrantExternalBorderStrokeFill: toHex(border),

    // 其它零散 token
    requirementTextColor: toHex(foreground),
    requirementBackground: toHex(nodeFill),
    requirementBorderColor: toHex(nodeBorder),
    requirementBorderSize: "1px",
    requirementContainerBackground: toHex(card),
    requirementContainerBorder: toHex(nodeBorder),
    requirementContainerTextColor: toHex(foreground),
    relationColor: toHex(lineColor),
    relationLabelColor: toHex(foreground),
    relationLabelBackground: toHex(edgeLabelBg),
    requirementEdgeLabelBackground: toHex(edgeLabelBg),
    nodeTextColor: toHex(foreground),
    nodeTextColorDark: toHex(foreground),
    arrowColor: toHex(lineColor),
    strokeColor: toHex(lineColor),
    textDark: toHex(foreground),
    textLight: toHex(foreground),
    border2: toHex(border),
    nodeBorderColor: toHex(nodeBorder),
    personBkg: toHex(nodeFill),
    personBorder: toHex(nodeBorder),
    personTextColor: toHex(foreground),
    externalPersonBkg: toHex(muted),
    externalPersonBorder: toHex(border),
    systemBkg: toHex(mix(primary, card, 0.16)),
    systemBorder: toHex(nodeBorder),
    externalSystemBkg: toHex(muted),
    externalSystemBorder: toHex(border),
    containerBkg: toHex(clusterFill),
    containerBorder: toHex(border),
    softTextColor: toHex(softText),
  };

  return {
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    look: "classic",
    themeVariables,
    flowchart: {
      htmlLabels: true,
      // 默认 120 对中文标签偏窄，稍放宽避免过早换行
      wrappingWidth: 200,
      padding: 12,
      curve: "basis",
      look: "classic",
      useMaxWidth: true,
    },
    sequence: {
      useMaxWidth: true,
      look: "classic",
    },
    gantt: {
      useMaxWidth: true,
      look: "classic",
    },
    class: {
      look: "classic",
    },
    state: {
      look: "classic",
    },
  };
}
