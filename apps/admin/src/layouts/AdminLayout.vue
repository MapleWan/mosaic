<script setup lang="ts">
import { RouterView } from 'vue-router';
import { authState, logout } from '../state/auth';

const NAV_ITEMS = [
  { name: 'dashboard', label: '概览' },
  { name: 'users', label: '用户管理' },
  { name: 'invitations', label: '邀请管理' },
  { name: 'content', label: '内容管理' },
  { name: 'settings', label: '站点设置' },
  { name: 'about', label: 'About 页' },
  { name: 'account', label: '管理员账号' },
] as const;

async function onLogout(): Promise<void> {
  await logout();
  window.location.href = '/login';
}
</script>

<template>
  <div class="layout">
    <aside class="sidebar">
      <div class="brand">
        <img class="brand-mark" src="/favicon.svg" alt="" width="26" height="26" />
        <span>Mosaic 管理后台</span>
      </div>
      <nav>
        <RouterLink
          v-for="item in NAV_ITEMS"
          :key="item.name"
          :to="{ name: item.name }"
          class="nav-item"
          active-class="active"
        >
          {{ item.label }}
        </RouterLink>
      </nav>
      <div class="sidebar-footer">
        <span class="admin-name">{{ authState.viewer?.admin?.username ?? '—' }}</span>
        <button class="link-btn" type="button" @click="onLogout">退出登录</button>
      </div>
    </aside>
    <main class="content">
      <div v-if="authState.error" class="alert alert-error">无法连接管理 API：{{ authState.error }}</div>
      <RouterView />
    </main>
  </div>
</template>

<style scoped>
.layout {
  display: flex;
  min-height: 100vh;
}

.sidebar {
  width: 200px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--sidebar-bg);
  color: var(--sidebar-text);
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 20px 18px 14px;
  font-size: 15px;
  font-weight: 600;
  color: var(--sidebar-active);
}

.brand-mark {
  width: 26px;
  height: 26px;
  flex-shrink: 0;
}

.sidebar nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  flex: 1;
}

.nav-item {
  padding: 8px 10px;
  border-radius: 6px;
  color: var(--sidebar-text);
}

.nav-item:hover {
  color: var(--sidebar-active);
  background: rgba(255, 255, 255, 0.06);
}

.nav-item.active {
  color: var(--sidebar-active);
  background: rgba(255, 255, 255, 0.12);
}

.sidebar-footer {
  padding: 14px 18px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
}

.admin-name {
  color: var(--sidebar-active);
}

.link-btn {
  align-self: flex-start;
  background: none;
  border: none;
  padding: 0;
  color: var(--sidebar-text);
  font: inherit;
  cursor: pointer;
}

.link-btn:hover {
  color: var(--sidebar-active);
}

.content {
  flex: 1;
  padding: 24px 28px;
  min-width: 0;
}
</style>
