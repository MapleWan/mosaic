<script setup lang="ts">
/** 概览：平台核心统计（GET /admin/stats） */
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import type { AdminStatsDto } from '@maple/shared';
import { contentApi } from '../api/client';

const router = useRouter();
const stats = ref<AdminStatsDto | null>(null);
const loading = ref(true);
const error = ref<string | null>(null);

const CARDS = [
  { key: 'users', label: '站点用户', to: 'users' },
  { key: 'spaces', label: '空间', to: 'content' },
  { key: 'posts', label: '文章总数', to: 'content' },
  { key: 'publishedPosts', label: '已发布', to: 'content' },
  { key: 'invitationsPending', label: '待使用邀请', to: 'invitations' },
  { key: 'invitationsUsed', label: '已用邀请', to: 'invitations' },
] as const;

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    stats.value = await contentApi.stats();
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '加载失败';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section>
    <div class="head">
      <h2>概览</h2>
      <button class="btn btn-secondary btn-sm" type="button" :disabled="loading" @click="load">
        刷新
      </button>
    </div>

    <div v-if="error" class="alert alert-error">{{ error }}</div>
    <div v-else-if="loading" class="empty">加载中…</div>
    <div v-else-if="stats" class="grid">
      <button
        v-for="card in CARDS"
        :key="card.key"
        class="card stat-card"
        type="button"
        @click="router.push({ name: card.to })"
      >
        <div class="stat-value">{{ stats[card.key] }}</div>
        <div class="stat-label">{{ card.label }}</div>
      </button>
    </div>
  </section>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.head h2 {
  margin: 0;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 14px;
}

.stat-card {
  text-align: left;
  cursor: pointer;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.stat-card:hover {
  border-color: var(--primary);
  box-shadow: 0 2px 8px rgba(37, 99, 235, 0.12);
}

.stat-value {
  font-size: 28px;
  font-weight: 650;
  line-height: 1.2;
}

.stat-label {
  margin-top: 4px;
  font-size: 13px;
  color: var(--text-muted);
}
</style>
