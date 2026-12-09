<script setup lang="ts">
/**
 * 站点用户管理：分页列表 + 搜索，禁用 / 启用 / 删除 / 重置密码。
 * 删除有内容的用户会被 API 拒绝（409），提示先处理内容。
 */
import { onMounted, ref } from 'vue';
import type { AdminUserListItemDto, Paginated } from '@maple/shared';
import { AdminResetUserPasswordInputSchema } from '@maple/shared';
import { usersApi } from '../api/client';
import { formatDateTime } from '../utils/format';
import { copyToClipboard } from '../utils/clipboard';
import { generateRandomPassword } from '../utils/password';
import Pager from '../components/Pager.vue';
import Modal from '../components/Modal.vue';

const PAGE_SIZE = 20;

const data = ref<Paginated<AdminUserListItemDto> | null>(null);
const keyword = ref('');
const page = ref(1);
const loading = ref(false);
const error = ref<string | null>(null);
const busyId = ref<string | null>(null);

// ---------- 重置密码弹窗 ----------
const resetTarget = ref<AdminUserListItemDto | null>(null);
const newPassword = ref('');
const resetError = ref<string | null>(null);
const resetDone = ref<string | null>(null);
const resetSubmitting = ref(false);
const copied = ref(false);

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    data.value = await usersApi.list({ page: page.value, pageSize: PAGE_SIZE, q: keyword.value.trim() || undefined });
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '加载失败';
  } finally {
    loading.value = false;
  }
}

function search(): void {
  page.value = 1;
  void load();
}

function onPage(next: number): void {
  page.value = next;
  void load();
}

function isDisabled(user: AdminUserListItemDto): boolean {
  return user.disabledAt != null;
}

async function toggleDisable(user: AdminUserListItemDto): Promise<void> {
  busyId.value = user.id;
  error.value = null;
  try {
    if (isDisabled(user)) {
      await usersApi.enable(user.id);
    } else {
      await usersApi.disable(user.id);
    }
    await load();
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '操作失败';
  } finally {
    busyId.value = null;
  }
}

async function remove(user: AdminUserListItemDto): Promise<void> {
  if (
    !window.confirm(
      `确定删除用户「${user.displayName}（${user.username}）」？` +
        `该用户有 ${user.spaceCount} 个空间 / ${user.postCount} 篇文章时无法删除。`,
    )
  ) {
    return;
  }
  busyId.value = user.id;
  error.value = null;
  try {
    await usersApi.remove(user.id);
    await load();
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '删除失败';
  } finally {
    busyId.value = null;
  }
}

function openReset(user: AdminUserListItemDto): void {
  resetTarget.value = user;
  newPassword.value = '';
  resetError.value = null;
  resetDone.value = null;
  copied.value = false;
}

function closeReset(): void {
  resetTarget.value = null;
  newPassword.value = '';
  resetError.value = null;
  resetDone.value = null;
  copied.value = false;
}

function fillRandomPassword(): void {
  try {
    newPassword.value = generateRandomPassword();
    copied.value = false;
  } catch (err) {
    resetError.value = (err as { message?: string }).message ?? '随机密码生成失败，请手动输入';
  }
}

async function copyPassword(): Promise<void> {
  copied.value = await copyToClipboard(newPassword.value);
}

async function submitReset(): Promise<void> {
  const target = resetTarget.value;
  if (!target) return;

  resetError.value = null;
  const parsed = AdminResetUserPasswordInputSchema.safeParse({ newPassword: newPassword.value });
  if (!parsed.success) {
    resetError.value = parsed.error.issues[0]?.message ?? '新密码不合法';
    return;
  }

  resetSubmitting.value = true;
  try {
    await usersApi.resetPassword(target.id, parsed.data.newPassword);
    resetDone.value = '密码已重置，该用户所有设备的登录状态已全部失效；下次登录必须先设置新密码';
  } catch (err) {
    resetError.value = (err as { message?: string }).message ?? '重置失败';
  } finally {
    resetSubmitting.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section>
    <h2>用户管理</h2>

    <div class="toolbar">
      <input
        v-model="keyword"
        placeholder="按用户名 / 昵称搜索"
        maxlength="64"
        @keyup.enter="search"
      />
      <button class="btn btn-secondary" type="button" @click="search">搜索</button>
    </div>

    <div v-if="error" class="alert alert-error">{{ error }}</div>

    <div v-if="loading" class="empty">加载中…</div>
    <template v-else-if="data">
      <div v-if="data.items.length === 0" class="empty">没有匹配的站点用户</div>
      <table v-else class="table">
        <thead>
          <tr>
            <th>用户名</th>
            <th>昵称</th>
            <th>状态</th>
            <th>空间</th>
            <th>文章</th>
            <th>注册时间</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="user in data.items" :key="user.id">
            <td>{{ user.username }}</td>
            <td class="wrap">{{ user.displayName }}</td>
            <td>
              <span v-if="isDisabled(user)" class="badge badge-danger">已禁用</span>
              <span v-else class="badge badge-success">正常</span>
            </td>
            <td>{{ user.spaceCount }}</td>
            <td>{{ user.postCount }}</td>
            <td>{{ formatDateTime(user.createdAt) }}</td>
            <td>
              <button
                class="btn btn-secondary btn-sm"
                type="button"
                :disabled="busyId === user.id"
                @click="toggleDisable(user)"
              >
                {{ isDisabled(user) ? '启用' : '禁用' }}
              </button>
              <button
                class="btn btn-secondary btn-sm action-gap"
                type="button"
                :disabled="busyId === user.id"
                @click="openReset(user)"
              >
                重置密码
              </button>
              <button
                class="btn btn-danger btn-sm action-gap"
                type="button"
                :disabled="busyId === user.id"
                @click="remove(user)"
              >
                删除
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <Pager
        :page="data.page"
        :page-size="data.pageSize"
        :total="data.total"
        :total-pages="data.totalPages"
        @update="onPage"
      />
    </template>

    <Modal
      v-if="resetTarget"
      :title="`重置「${resetTarget.displayName || resetTarget.username}」的密码`"
      @close="closeReset"
    >
      <p class="muted reset-hint">
        新密码立即生效，该用户所有设备的登录状态会全部失效，需用新密码重新登录。<br />
        请把这个密码当作临时密码告知用户：用户登录后会弹出无法关闭的窗口，
        必须自行设置一个只有自己知道的新密码才能继续使用。
      </p>
      <div v-if="resetError" class="alert alert-error">{{ resetError }}</div>
      <div v-if="resetDone" class="alert alert-success">{{ resetDone }}</div>

      <div class="field">
        <label for="reset-pw">新密码（至少 8 位）</label>
        <input
          id="reset-pw"
          v-model="newPassword"
          type="text"
          autocomplete="off"
          maxlength="200"
          :disabled="resetDone !== null"
        />
      </div>

      <div class="toolbar reset-toolbar">
        <button class="btn btn-secondary btn-sm" type="button" @click="fillRandomPassword">
          随机生成
        </button>
        <button
          class="btn btn-secondary btn-sm"
          type="button"
          :disabled="!newPassword"
          @click="copyPassword"
        >
          {{ copied ? '已复制' : '复制密码' }}
        </button>
      </div>

      <template #footer>
        <button class="btn btn-secondary" type="button" @click="closeReset">关闭</button>
        <button
          class="btn"
          type="button"
          :disabled="resetSubmitting || resetDone !== null"
          @click="submitReset"
        >
          {{ resetSubmitting ? '提交中…' : '确认重置' }}
        </button>
      </template>
    </Modal>
  </section>
</template>

<style scoped>
.action-gap {
  margin-left: 6px;
}

.reset-hint {
  margin: 0 0 12px;
}

.reset-toolbar {
  margin-bottom: 0;
}
</style>
