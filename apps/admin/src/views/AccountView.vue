<script setup lang="ts">
/**
 * 管理员账号：改密（PATCH /admin/auth/password）。
 * 服务端只吊销其它设备的会话，当前会话保持登录。
 */
import { ref } from 'vue';
import { AdminChangePasswordInputSchema } from '@maple/shared';
import { authApi } from '../api/client';
import PasswordInput from '../components/PasswordInput.vue';
import { authState } from '../state/auth';

const currentPassword = ref('');
const newPassword = ref('');
const confirmPassword = ref('');
const submitting = ref(false);
const error = ref<string | null>(null);
const done = ref<string | null>(null);

async function onSubmit(): Promise<void> {
  error.value = null;
  done.value = null;
  if (newPassword.value !== confirmPassword.value) {
    error.value = '两次输入的新密码不一致';
    return;
  }
  const parsed = AdminChangePasswordInputSchema.safeParse({
    currentPassword: currentPassword.value,
    newPassword: newPassword.value,
  });
  if (!parsed.success) {
    error.value = parsed.error.issues[0]?.message ?? '输入不合法';
    return;
  }
  submitting.value = true;
  try {
    await authApi.changePassword(parsed.data);
    done.value = '密码已修改，其它设备的登录态已全部失效';
    currentPassword.value = '';
    newPassword.value = '';
    confirmPassword.value = '';
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '修改失败';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <section>
    <h2>管理员账号</h2>
    <p class="muted">当前登录：{{ authState.viewer?.admin?.username ?? '—' }}</p>

    <form class="card account-card" @submit.prevent="onSubmit">
      <h3>修改密码</h3>
      <div v-if="error" class="alert alert-error">{{ error }}</div>
      <div v-if="done" class="alert alert-success">{{ done }}</div>

      <div class="field">
        <label for="cur-pw">当前密码</label>
        <PasswordInput
          id="cur-pw"
          v-model="currentPassword"
          autocomplete="current-password"
          maxlength="200"
          required
        />
      </div>
      <div class="field">
        <label for="new-pw">新密码（至少 8 位）</label>
        <PasswordInput
          id="new-pw"
          v-model="newPassword"
          autocomplete="new-password"
          maxlength="200"
          required
        />
      </div>
      <div class="field">
        <label for="confirm-pw">确认新密码</label>
        <PasswordInput
          id="confirm-pw"
          v-model="confirmPassword"
          autocomplete="new-password"
          maxlength="200"
          required
        />
      </div>

      <button class="btn" type="submit" :disabled="submitting || done !== null">
        {{ submitting ? '提交中…' : '修改密码' }}
      </button>
    </form>
  </section>
</template>

<style scoped>
.account-card {
  max-width: 420px;
  margin-top: 16px;
}
</style>
