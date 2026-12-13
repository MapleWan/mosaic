<script setup lang="ts">
/**
 * 站点设置（自主站迁移而来）：站点标题、简介、社交链接、智能体总开关与预算/闸门。
 * About 正文在「About 页」单独维护；头像图片需要图片库选择器，暂不在后台提供。
 */
import { onMounted, reactive, ref } from 'vue';
import {
  AdminUpdateSiteSettingsInputSchema,
  type AdminSiteSettingsDto,
  type SocialLinkIcon,
  SOCIAL_LINK_ICONS,
} from '@maple/shared';
import { settingsApi } from '../api/client';

interface SocialRow {
  url: string;
  icon: SocialLinkIcon;
}

/** 预算/闸门输入：空串 = 未自定义（null，回落 env/默认） */
interface AgentLimitsForm {
  maxSteps: string;
  wallClockMs: string;
  userConcurrency: string;
  globalConcurrency: string;
  busyRetryAfterSeconds: string;
  tokenBudgetCap: string;
  dailyTokenLimitCap: string;
}

/**
 * 提交时的转换：空串→null（清除自定义），其余转数字交给 zod 校验区间。
 * 入参兼容 number：旧构建里 fillFrom 曾把 DTO 原样（number）填进表单，
 * 直接 .trim() 会抛 TypeError 导致保存按钮「点了没反应」。
 */
function toNullableNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isInteger(value) ? value : Number.NaN;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) ? parsed : Number.NaN;
}

const loading = ref(true);
const saving = ref(false);
const error = ref<string | null>(null);
const done = ref<string | null>(null);
const current = ref<AdminSiteSettingsDto | null>(null);

const form = reactive({
  siteTitle: '',
  siteDescription: '',
  socials: [] as SocialRow[],
  agentsEnabled: false,
  limits: {
    maxSteps: '',
    wallClockMs: '',
    userConcurrency: '',
    globalConcurrency: '',
    busyRetryAfterSeconds: '',
    tokenBudgetCap: '',
    dailyTokenLimitCap: '',
  } as AgentLimitsForm,
});

function fillFrom(dto: AdminSiteSettingsDto): void {
  form.siteTitle = dto.siteTitle;
  form.siteDescription = dto.siteDescription;
  form.socials = dto.socialLinks.map((l) => ({ url: l.url, icon: (l.icon ?? 'auto') as SocialLinkIcon }));
  form.agentsEnabled = dto.agentsEnabled;
  form.limits.maxSteps = dto.agentLimits.maxSteps?.toString() ?? '';
  form.limits.wallClockMs = dto.agentLimits.wallClockMs?.toString() ?? '';
  form.limits.userConcurrency = dto.agentLimits.userConcurrency?.toString() ?? '';
  form.limits.globalConcurrency = dto.agentLimits.globalConcurrency?.toString() ?? '';
  form.limits.busyRetryAfterSeconds = dto.agentLimits.busyRetryAfterSeconds?.toString() ?? '';
  form.limits.tokenBudgetCap = dto.agentLimits.tokenBudgetCap?.toString() ?? '';
  form.limits.dailyTokenLimitCap = dto.agentLimits.dailyTokenLimitCap?.toString() ?? '';
}

/** placeholder 展示当前生效默认，管理员能分辨「留空会发生什么」 */
function defaults(key: keyof AgentLimitsForm): string {
  return String(current.value?.agentDefaults[key as keyof AdminSiteSettingsDto['agentDefaults']] ?? '');
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    current.value = await settingsApi.get();
    fillFrom(current.value);
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '加载失败';
  } finally {
    loading.value = false;
  }
}

function addSocial(): void {
  form.socials.push({ url: '', icon: 'auto' });
}

function removeSocial(index: number): void {
  form.socials.splice(index, 1);
}

async function onSave(): Promise<void> {
  error.value = null;
  done.value = null;
  const agentLimits = {
    maxSteps: toNullableNumber(form.limits.maxSteps),
    wallClockMs: toNullableNumber(form.limits.wallClockMs),
    userConcurrency: toNullableNumber(form.limits.userConcurrency),
    globalConcurrency: toNullableNumber(form.limits.globalConcurrency),
    busyRetryAfterSeconds: toNullableNumber(form.limits.busyRetryAfterSeconds),
    tokenBudgetCap: toNullableNumber(form.limits.tokenBudgetCap),
    dailyTokenLimitCap: toNullableNumber(form.limits.dailyTokenLimitCap),
  };
  if (Object.values(agentLimits).some((v) => Number.isNaN(v))) {
    error.value = '智能体预算/闸门必须是整数；留空表示跟随默认';
    return;
  }
  const parsed = AdminUpdateSiteSettingsInputSchema.safeParse({
    siteTitle: form.siteTitle.trim(),
    siteDescription: form.siteDescription.trim(),
    socialLinks: form.socials
      .filter((s) => s.url.trim() !== '')
      .map((s) => ({ url: s.url.trim(), icon: s.icon === 'auto' ? undefined : s.icon })),
    agentsEnabled: form.agentsEnabled,
    agentLimits,
  });
  if (!parsed.success) {
    error.value = parsed.error.issues[0]?.message ?? '输入不合法';
    return;
  }
  saving.value = true;
  try {
    current.value = await settingsApi.update(parsed.data);
    fillFrom(current.value);
    done.value = '已保存；预算与闸门在下一次智能体 run 开始时生效，无需重启';
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '保存失败';
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section>
    <h2>站点设置</h2>

    <div v-if="loading" class="empty">加载中…</div>
    <form v-else class="card settings-card" @submit.prevent="onSave">
      <div v-if="error" class="alert alert-error">{{ error }}</div>
      <div v-if="done" class="alert alert-success">{{ done }}</div>

      <div class="field">
        <label for="site-title">站点标题</label>
        <input id="site-title" v-model="form.siteTitle" maxlength="100" required />
      </div>
      <div class="field">
        <label for="site-desc">站点简介</label>
        <textarea id="site-desc" v-model="form.siteDescription" maxlength="300" rows="3" />
      </div>

      <div class="field">
        <label>社交链接（展示于 About / 个人页，最多 20 条）</label>
        <div v-for="(social, index) in form.socials" :key="index" class="social-row">
          <input v-model="social.url" placeholder="https://github.com/…" maxlength="500" />
          <select v-model="social.icon" class="icon-select">
            <option v-for="icon in SOCIAL_LINK_ICONS" :key="icon" :value="icon">{{ icon }}</option>
          </select>
          <button class="btn btn-secondary btn-sm" type="button" @click="removeSocial(index)">
            删除
          </button>
        </div>
        <button
          class="btn btn-secondary btn-sm add-social"
          type="button"
          :disabled="form.socials.length >= 20"
          @click="addSocial"
        >
          ＋ 添加链接
        </button>
      </div>

      <div class="field">
        <label for="agents-enabled">智能体</label>
        <div class="switch-row">
          <input id="agents-enabled" v-model="form.agentsEnabled" type="checkbox" />
          <label for="agents-enabled">开启智能体</label>
        </div>
        <p class="hint">
          开启后，已登录用户在主站顶栏看到「智能体」入口，并可在 /agents 里让主智能体读取自己的每日记录。
          关闭时相关接口一律返回 404，入口与右下角浮层同时消失；模型配置仍由各用户在自己的设置里维护。
        </p>
      </div>

      <div v-if="form.agentsEnabled" class="field">
        <label>智能体预算与闸门（站点级）</label>
        <p class="hint">
          留空 = 跟随 AGENT_* 环境变量或内置默认（见各输入框 placeholder）。
          token 两项作为“站点默认”：用户未在「设置 → AI」里自定义时生效；用户自定义任意正整数即可，不再受本值抦截（BYO Key、费用自担）。
          保存后下一次 run 开始即生效，无需重启；checkpoint 连接池仍由 AGENT_CHECKPOINT_POOL_MAX 环境变量控制。
        </p>
        <div class="limits-grid">
          <label class="limit-item">
            <span>单次步数上限</span>
            <input v-model="form.limits.maxSteps" type="number" :placeholder="defaults('maxSteps')" min="2" max="64" />
          </label>
          <label class="limit-item">
            <span>单次墙钟上限（ms）</span>
            <input v-model="form.limits.wallClockMs" type="number" :placeholder="defaults('wallClockMs')" min="5000" max="600000" />
          </label>
          <label class="limit-item">
            <span>单次 token 默认</span>
            <input v-model="form.limits.tokenBudgetCap" type="number" :placeholder="defaults('tokenBudgetCap')" min="1" />
          </label>
          <label class="limit-item">
            <span>每日 token 默认</span>
            <input v-model="form.limits.dailyTokenLimitCap" type="number" :placeholder="defaults('dailyTokenLimitCap')" min="1" />
          </label>
          <label class="limit-item">
            <span>每用户并发</span>
            <input v-model="form.limits.userConcurrency" type="number" :placeholder="defaults('userConcurrency')" min="1" max="16" />
          </label>
          <label class="limit-item">
            <span>全进程并发</span>
            <input v-model="form.limits.globalConcurrency" type="number" :placeholder="defaults('globalConcurrency')" min="1" max="64" />
          </label>
          <label class="limit-item">
            <span>撞闸重试提示（秒）</span>
            <input v-model="form.limits.busyRetryAfterSeconds" type="number" :placeholder="defaults('busyRetryAfterSeconds')" min="1" max="300" />
          </label>
        </div>
      </div>

      <button class="btn" type="submit" :disabled="saving">
        {{ saving ? '保存中…' : '保存设置' }}
      </button>
    </form>
  </section>
</template>

<style scoped>
.settings-card {
  max-width: 640px;
}

.social-row {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}

.social-row input {
  flex: 1;
}

.icon-select {
  width: 120px;
  flex-shrink: 0;
}

.add-social {
  align-self: flex-start;
}

.switch-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 全局 input 规则会给所有输入框加 padding/border，勾选框需要回到原生尺寸 */
.switch-row input[type='checkbox'] {
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  accent-color: var(--primary);
}

.switch-row label {
  font-size: 14px;
  color: var(--text);
}

.limits-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 10px 14px;
  margin-top: 8px;
}

.limit-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
}

.limit-item span {
  color: var(--text-muted);
}

.hint {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-muted);
}
</style>
