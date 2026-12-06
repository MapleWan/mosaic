<script setup lang="ts">
/**
 * 邀请管理：生成一次性邀请链接（明文 token 只在创建响应出现一次）、
 * 列表（pending / used / revoked / expired）、撤销待使用的邀请。
 */
import { computed, onMounted, ref } from 'vue';
import type { InvitationDto, InvitationStatus } from '@maple/shared';
import { invitationsApi } from '../api/client';
import { formatDateTime } from '../utils/format';
import { copyToClipboard } from '../utils/clipboard';

// 邀请链接必须指向主站（Next.js）的 /invite 页，而非后台自身的 origin；
// window.location.origin 在 5173 上会把受邀者带进后台路由 → 守卫弹回后台登录页。
// 与 AboutView / ContentView 同一取法：构建参数 VITE_SITE_URL，dev 兜底 localhost:3000。
const SITE_URL = (import.meta.env.VITE_SITE_URL as string | undefined) ?? 'http://localhost:3000';

const items = ref<InvitationDto[]>([]);
const days = ref(7);
const loading = ref(false);
const creating = ref(false);
const error = ref<string | null>(null);
/** 刚创建的邀请：展示明文链接 + 复制 */
const freshly = ref<InvitationDto | null>(null);
const copied = ref(false);
const copyError = ref<string | null>(null);
/** 降级方案：写入剪贴板失败时把明文链接选区留给用户手动复制 */
const linkInput = ref<HTMLInputElement | null>(null);

const STATUS_META: Record<InvitationStatus, { label: string; cls: string }> = {
  pending: { label: '待使用', cls: 'badge-success' },
  used: { label: '已使用', cls: 'badge-neutral' },
  revoked: { label: '已撤销', cls: 'badge-warning' },
  expired: { label: '已过期', cls: 'badge-danger' },
};

const inviteUrl = computed(() =>
  freshly.value?.token ? `${SITE_URL}/invite/${freshly.value.token}` : '',
);

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    items.value = await invitationsApi.list();
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '加载失败';
  } finally {
    loading.value = false;
  }
}

async function create(): Promise<void> {
  creating.value = true;
  error.value = null;
  copied.value = false;
  copyError.value = null;
  try {
    freshly.value = await invitationsApi.create(days.value);
    await load();
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '生成失败';
  } finally {
    creating.value = false;
  }
}

async function copyLink(): Promise<void> {
  if (!inviteUrl.value) return;
  copyError.value = null;
  const ok = await copyToClipboard(inviteUrl.value);
  if (ok) {
    copied.value = true;
    window.setTimeout(() => (copied.value = false), 1600);
    return;
  }
  copied.value = false;
  copyError.value = '当前为 http 访问，浏览器不允许直接写入剪贴板：链接已选中，请按 ⌘/Ctrl+C 复制';
  const input = linkInput.value;
  if (input) {
    input.focus();
    input.select();
  }
}

async function revoke(item: InvitationDto): Promise<void> {
  if (!window.confirm('撤销后该邀请链接立即失效，确定撤销？')) return;
  error.value = null;
  try {
    await invitationsApi.revoke(item.id);
    if (freshly.value?.id === item.id) freshly.value = null;
    await load();
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '撤销失败';
  }
}

onMounted(load);
</script>

<template>
  <section>
    <h2>邀请管理</h2>

    <div class="card create-card">
      <div class="toolbar create-row">
        <label class="muted" for="inv-days">有效期</label>
        <select id="inv-days" v-model.number="days" class="days-select">
          <option :value="1">1 天</option>
          <option :value="7">7 天</option>
          <option :value="14">14 天</option>
          <option :value="30">30 天</option>
        </select>
        <button class="btn" type="button" :disabled="creating" @click="create">
          {{ creating ? '生成中…' : '生成邀请链接' }}
        </button>
      </div>
      <p class="muted">受邀用户打开链接设置用户名密码即完成注册，每个链接仅能使用一次。</p>

      <div v-if="freshly" class="fresh">
        <input
          ref="linkInput"
          :value="inviteUrl"
          readonly
          @focus="($event.target as HTMLInputElement).select()"
        />
        <button class="btn btn-secondary" type="button" @click="copyLink">
          {{ copied ? '已复制 ✓' : '复制' }}
        </button>
      </div>
      <p v-if="copyError" class="alert alert-error fresh-hint">{{ copyError }}</p>
    </div>

    <div v-if="error" class="alert alert-error">{{ error }}</div>

    <div v-if="loading" class="empty">加载中…</div>
    <div v-else-if="items.length === 0" class="empty">还没有邀请记录</div>
    <table v-else class="table">
      <thead>
        <tr>
          <th>状态</th>
          <th>创建时间</th>
          <th>到期时间</th>
          <th>使用者</th>
          <th>使用时间</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in items" :key="item.id">
          <td>
            <span class="badge" :class="STATUS_META[item.status].cls">
              {{ STATUS_META[item.status].label }}
            </span>
          </td>
          <td>{{ formatDateTime(item.createdAt) }}</td>
          <td>{{ formatDateTime(item.expiresAt) }}</td>
          <td>{{ item.usedByUsername ?? '—' }}</td>
          <td>{{ formatDateTime(item.usedAt) }}</td>
          <td>
            <button
              v-if="item.status === 'pending'"
              class="btn btn-danger btn-sm"
              type="button"
              @click="revoke(item)"
            >
              撤销
            </button>
            <span v-else class="muted">—</span>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped>
.create-card {
  margin-bottom: 18px;
}

.create-row {
  margin-bottom: 4px;
}

.days-select {
  width: 110px;
}

.fresh {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}

.fresh input {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
}

.fresh-hint {
  margin-top: 8px;
}
</style>
