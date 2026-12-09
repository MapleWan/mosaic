<script setup lang="ts">
/**
 * 管理员登录：独立账号体系（AdminUser 表），与站点用户登录互不影响。
 * 登录成功后如带 ?next= 则回跳原页面。
 */
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { AdminLoginInputSchema } from '@maple/shared';
import { authApi } from '../api/client';
import PasswordInput from '../components/PasswordInput.vue';
import { authState } from '../state/auth';

const route = useRoute();
const router = useRouter();

const username = ref('');
const password = ref('');
const submitting = ref(false);
const error = ref<string | null>(null);

async function onSubmit(): Promise<void> {
  const parsed = AdminLoginInputSchema.safeParse({
    username: username.value.trim(),
    password: password.value,
  });
  if (!parsed.success) {
    error.value = parsed.error.issues[0]?.message ?? '输入不合法';
    return;
  }
  error.value = null;
  submitting.value = true;
  try {
    authState.viewer = await authApi.login(parsed.data);
    const next = typeof route.query.next === 'string' ? route.query.next : '/';
    router.replace(next.startsWith('/') ? next : '/');
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '登录失败';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="login-page">
    <form class="card login-card" @submit.prevent="onSubmit">
      <img class="login-mark" src="/favicon.svg" alt="" width="48" height="48" />
      <h1>Mosaic 管理后台</h1>
      <p class="muted">仅管理员账号可登录，站点用户请前往主站。</p>

      <div v-if="error" class="alert alert-error">{{ error }}</div>

      <div class="field">
        <label for="admin-username">管理员账号</label>
        <input
          id="admin-username"
          v-model="username"
          autocomplete="username"
          maxlength="64"
          required
        />
      </div>
      <div class="field">
        <label for="admin-password">密码</label>
        <PasswordInput
          id="admin-password"
          v-model="password"
          autocomplete="current-password"
          maxlength="200"
          required
        />
      </div>

      <button class="btn login-btn" type="submit" :disabled="submitting">
        {{ submitting ? '登录中…' : '登录' }}
      </button>
    </form>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.login-card {
  width: 100%;
  max-width: 380px;
  padding: 32px;
}

.login-card h1 {
  font-size: 20px;
}

.login-mark {
  display: block;
  width: 48px;
  height: 48px;
  margin-bottom: 14px;
}

.login-btn {
  width: 100%;
  justify-content: center;
  margin-top: 6px;
}
</style>
