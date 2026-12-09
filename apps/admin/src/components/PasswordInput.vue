<script setup lang="ts">
/**
 * 密码输入框：右侧眼睛按钮切换明文 / 密文。
 *
 * - type 由组件内部控制，调用方不需要再传；
 * - 按钮是 type="button"，放在表单里不会误触提交；
 * - 支持 v-model 双向绑定。
 */
import { ref } from 'vue';

const visible = ref(false);
const model = defineModel<string>({ default: '' });

defineProps<{
  id: string;
  autocomplete?: string;
  maxlength?: string;
  required?: boolean;
  disabled?: boolean;
}>();
</script>

<template>
  <div class="pw-field">
    <input
      :id="id"
      v-model="model"
      :type="visible ? 'text' : 'password'"
      :autocomplete="autocomplete"
      :maxlength="maxlength"
      :required="required"
      :disabled="disabled"
    />
    <button
      type="button"
      class="pw-toggle"
      :disabled="disabled"
      :aria-label="visible ? '隐藏密码' : '显示密码'"
      :aria-pressed="visible"
      @click="visible = !visible"
    >
      <svg
        v-if="!visible"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
      <svg
        v-else
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 7 10 7a17.6 17.6 0 0 1-2.55 3.45" />
        <path d="M6.6 6.6A17.4 17.4 0 0 0 2 11s3.5 7 10 7a9 9 0 0 0 4.1-.95" />
        <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
        <path d="m2 2 20 20" />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.pw-field {
  position: relative;
  display: flex;
  align-items: center;
}

.pw-field input {
  padding-right: 34px;
}

.pw-toggle {
  position: absolute;
  right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.pw-toggle:hover:not(:disabled) {
  color: var(--text);
}

.pw-toggle:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--primary) 30%, transparent);
}

.pw-toggle:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
