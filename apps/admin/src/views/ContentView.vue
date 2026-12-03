<script setup lang="ts">
/**
 * 内容管理：全量浏览所有用户的文章（含私密 / 草稿）与空间。
 * 只做治理动作——下架 / 恢复（切 visibility）、删除；不编辑正文。
 */
import { onMounted, ref } from 'vue';
import type {
  AdminPostDetailDto,
  AdminPostListItemDto,
  AdminSpaceItemDto,
  Paginated,
} from '@maple/shared';
import { contentApi } from '../api/client';
import { formatDateTime } from '../utils/format';
import Pager from '../components/Pager.vue';

const SITE_URL = (import.meta.env.VITE_SITE_URL as string | undefined) ?? 'http://localhost:3000';
const PAGE_SIZE = 20;

type Tab = 'posts' | 'spaces';
const tab = ref<Tab>('posts');

// ---------------------------------------------------------------- 文章列表

const posts = ref<Paginated<AdminPostListItemDto> | null>(null);
const fUsername = ref('');
const fSpace = ref('');
const fStatus = ref('');
const fVisibility = ref('');
const fQ = ref('');
const page = ref(1);
const loading = ref(false);
const error = ref<string | null>(null);
const busyId = ref<string | null>(null);

const spaces = ref<AdminSpaceItemDto[]>([]);
const spacesLoaded = ref(false);
const spaceError = ref<string | null>(null);
const spaceBusyId = ref<string | null>(null);

async function loadSpaces(): Promise<void> {
  loading.value = true;
  spaceError.value = null;
  try {
    spaces.value = await contentApi.spaces();
    spacesLoaded.value = true;
  } catch (err) {
    spaceError.value = (err as { message?: string }).message ?? '加载失败';
  } finally {
    loading.value = false;
  }
}

async function loadPosts(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    posts.value = await contentApi.posts({
      page: page.value,
      pageSize: PAGE_SIZE,
      username: fUsername.value.trim() || undefined,
      spaceSlug: fSpace.value || undefined,
      status: fStatus.value || undefined,
      visibility: fVisibility.value || undefined,
      q: fQ.value.trim() || undefined,
    });
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '加载失败';
  } finally {
    loading.value = false;
  }
}

function applyFilters(): void {
  page.value = 1;
  void loadPosts();
}

function onPage(next: number): void {
  page.value = next;
  void loadPosts();
}

function switchTab(next: Tab): void {
  tab.value = next;
  if (next === 'spaces' && !spacesLoaded.value) void loadSpaces();
}

// ---------------------------------------------------------------- 文章操作

/** 下架（→ private）/ 恢复（→ public）：只切 visibility */
async function toggleVisibility(post: AdminPostListItemDto): Promise<void> {
  const next = post.visibility === 'public' ? 'private' : 'public';
  const verb = next === 'private' ? '下架' : '恢复公开';
  if (!window.confirm(`确定${verb}《${post.title}》？`)) return;
  busyId.value = post.id;
  error.value = null;
  try {
    await contentApi.setVisibility(post.id, next);
    await loadPosts();
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '操作失败';
  } finally {
    busyId.value = null;
  }
}

async function removePost(post: AdminPostListItemDto): Promise<void> {
  if (!window.confirm(`确定删除《${post.title}》？此操作不可恢复。`)) return;
  busyId.value = post.id;
  error.value = null;
  try {
    await contentApi.removePost(post.id);
    await loadPosts();
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '删除失败';
  } finally {
    busyId.value = null;
  }
}

// ---------------------------------------------------------------- 详情弹层

const detail = ref<AdminPostDetailDto | null>(null);
const detailLoading = ref(false);

async function openDetail(post: AdminPostListItemDto): Promise<void> {
  detailLoading.value = true;
  error.value = null;
  try {
    detail.value = await contentApi.post(post.id);
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '加载详情失败';
  } finally {
    detailLoading.value = false;
  }
}

function closeDetail(): void {
  detail.value = null;
}

// ---------------------------------------------------------------- 空间列表

async function removeSpace(space: AdminSpaceItemDto): Promise<void> {
  if (
    !window.confirm(
      `确定删除空间「${space.name}（${space.slug}）」？` +
        `空间内有 ${space.postCount} 篇文章时无法删除。`,
    )
  ) {
    return;
  }
  spaceBusyId.value = space.id;
  spaceError.value = null;
  try {
    await contentApi.removeSpace(space.id);
    await loadSpaces();
  } catch (err) {
    spaceError.value = (err as { message?: string }).message ?? '删除失败';
  } finally {
    spaceBusyId.value = null;
  }
}

onMounted(() => {
  void loadPosts();
  void loadSpaces();
});
</script>

<template>
  <section>
    <h2>内容管理</h2>

    <div class="tabs">
      <button
        class="tab"
        :class="{ active: tab === 'posts' }"
        type="button"
        @click="switchTab('posts')"
      >
        文章
      </button>
      <button
        class="tab"
        :class="{ active: tab === 'spaces' }"
        type="button"
        @click="switchTab('spaces')"
      >
        空间
      </button>
    </div>

    <!-- ---------------------------------------------------------- 文章 -->
    <template v-if="tab === 'posts'">
      <div class="toolbar">
        <input v-model="fUsername" placeholder="用户名" maxlength="64" @keyup.enter="applyFilters" />
        <select v-model="fSpace" @change="applyFilters">
          <option value="">全部空间</option>
          <option v-for="space in spaces" :key="space.id" :value="space.slug">
            {{ space.ownerUsername }}/{{ space.slug }}
          </option>
        </select>
        <select v-model="fStatus" @change="applyFilters">
          <option value="">全部状态</option>
          <option value="draft">草稿</option>
          <option value="published">已发布</option>
        </select>
        <select v-model="fVisibility" @change="applyFilters">
          <option value="">全部可见性</option>
          <option value="public">公开</option>
          <option value="private">私密</option>
        </select>
        <input v-model="fQ" placeholder="标题 / 正文关键词" maxlength="100" @keyup.enter="applyFilters" />
        <button class="btn btn-secondary" type="button" @click="applyFilters">筛选</button>
      </div>

      <div v-if="error" class="alert alert-error">{{ error }}</div>

      <div v-if="loading" class="empty">加载中…</div>
      <template v-else-if="posts">
        <div v-if="posts.items.length === 0" class="empty">没有匹配的文章</div>
        <table v-else class="table">
          <thead>
            <tr>
              <th>标题</th>
              <th>归属</th>
              <th>状态</th>
              <th>可见性</th>
              <th>发布 / 更新时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="post in posts.items" :key="post.id">
              <td class="wrap">
                <a class="title-link" href="#" @click.prevent="openDetail(post)">{{ post.title }}</a>
              </td>
              <td>{{ post.ownerUsername }}/{{ post.spaceSlug }}</td>
              <td>
                <span class="badge" :class="post.status === 'published' ? 'badge-success' : 'badge-neutral'">
                  {{ post.status === 'published' ? '已发布' : '草稿' }}
                </span>
              </td>
              <td>
                <span class="badge" :class="post.visibility === 'public' ? 'badge-success' : 'badge-warning'">
                  {{ post.visibility === 'public' ? '公开' : '私密' }}
                </span>
              </td>
              <td>{{ formatDateTime(post.publishedAt) }} / {{ formatDateTime(post.updatedAt) }}</td>
              <td class="actions-cell">
                <a
                  v-if="post.status === 'published'"
                  class="btn btn-secondary btn-sm"
                  :href="`${SITE_URL}/${post.spaceSlug}/posts/${post.slug}`"
                  target="_blank"
                  rel="noopener"
                >查看</a>
                <button
                  class="btn btn-secondary btn-sm"
                  type="button"
                  :disabled="busyId === post.id"
                  @click="toggleVisibility(post)"
                >
                  {{ post.visibility === 'public' ? '下架' : '恢复公开' }}
                </button>
                <button
                  class="btn btn-danger btn-sm"
                  type="button"
                  :disabled="busyId === post.id"
                  @click="removePost(post)"
                >
                  删除
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <Pager
          :page="posts.page"
          :page-size="posts.pageSize"
          :total="posts.total"
          :total-pages="posts.totalPages"
          @update="onPage"
        />
      </template>
    </template>

    <!-- ---------------------------------------------------------- 空间 -->
    <template v-else>
      <div v-if="spaceError" class="alert alert-error">{{ spaceError }}</div>
      <div v-if="loading" class="empty">加载中…</div>
      <div v-else-if="spaces.length === 0" class="empty">还没有任何空间</div>
      <table v-else class="table">
        <thead>
          <tr>
            <th>空间</th>
            <th>归属</th>
            <th>可见性</th>
            <th>文章数</th>
            <th>创建时间</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="space in spaces" :key="space.id">
            <td class="wrap">{{ space.name }}（{{ space.slug }}）</td>
            <td>{{ space.ownerUsername }}</td>
            <td>
              <span class="badge" :class="space.visibility === 'public' ? 'badge-success' : 'badge-warning'">
                {{ space.visibility === 'public' ? '公开' : '私有' }}
              </span>
            </td>
            <td>{{ space.postCount }}</td>
            <td>{{ formatDateTime(space.createdAt) }}</td>
            <td class="actions-cell">
              <a
                class="btn btn-secondary btn-sm"
                :href="`${SITE_URL}/${space.slug}`"
                target="_blank"
                rel="noopener"
              >访问</a>
              <button
                class="btn btn-danger btn-sm"
                type="button"
                :disabled="spaceBusyId === space.id"
                @click="removeSpace(space)"
              >
                删除
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </template>

    <!-- ---------------------------------------------------------- 详情弹层 -->
    <div v-if="detail || detailLoading" class="overlay" @click.self="closeDetail">
      <div class="dialog card">
        <template v-if="detailLoading">
          <p class="empty">加载详情…</p>
        </template>
        <template v-else-if="detail">
          <div class="dialog-head">
            <h3 class="dialog-title">{{ detail.title }}</h3>
            <button class="btn btn-secondary btn-sm" type="button" @click="closeDetail">关闭</button>
          </div>
          <p class="muted">
            {{ detail.ownerUsername }}/{{ detail.spaceSlug }} · slug: {{ detail.slug }} ·
            {{ detail.status === 'published' ? '已发布' : '草稿' }} ·
            {{ detail.visibility === 'public' ? '公开' : '私密' }} ·
            更新 {{ formatDateTime(detail.updatedAt) }}
          </p>
          <p v-if="detail.summary" class="muted">摘要：{{ detail.summary }}</p>
          <pre class="content-md">{{ detail.contentMd }}</pre>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 16px;
  border-bottom: 1px solid var(--border);
}

.tab {
  padding: 8px 16px;
  border: none;
  background: none;
  font: inherit;
  font-weight: 500;
  color: var(--text-muted);
  cursor: pointer;
  border-bottom: 2px solid transparent;
}

.tab.active {
  color: var(--primary);
  border-bottom-color: var(--primary);
}

.title-link {
  cursor: pointer;
}

.actions-cell {
  display: flex;
  gap: 6px;
  align-items: center;
}

.overlay {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  z-index: 50;
}

.dialog {
  width: 100%;
  max-width: 860px;
  max-height: 84vh;
  overflow: auto;
}

.dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}

.dialog-title {
  margin: 0;
  font-size: 17px;
}

.content-md {
  margin-top: 12px;
  padding: 14px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 56vh;
  overflow: auto;
}
</style>
