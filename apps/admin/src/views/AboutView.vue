<script setup lang="ts">
/**
 * About 页维护（PATCH /admin/about）：整段替换站点「关于」Markdown。
 * 主站 /about 只读展示这里的内容。
 */
import { onMounted, ref } from 'vue';
import { AdminUpdateAboutInputSchema } from '@maple/shared';
import { settingsApi } from '../api/client';

/** 主站地址：dev 下 admin 与 web 不同端口，预览链接需要指向 web */
const SITE_URL = (import.meta.env.VITE_SITE_URL as string | undefined) ?? 'http://localhost:3000';

const MAX_LEN = 100_000;

const loading = ref(true);
const saving = ref(false);
const error = ref<string | null>(null);
const done = ref<string | null>(null);
const aboutMd = ref('');
/** 已保存基线，用于脏检测 */
const baseline = ref('');

const dirty = () => aboutMd.value !== baseline.value;

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    const dto = await settingsApi.getAbout();
    aboutMd.value = dto.aboutMd;
    baseline.value = dto.aboutMd;
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '加载失败';
  } finally {
    loading.value = false;
  }
}

async function onSave(): Promise<void> {
  const parsed = AdminUpdateAboutInputSchema.safeParse({ aboutMd: aboutMd.value });
  if (!parsed.success) {
    error.value = parsed.error.issues[0]?.message ?? '内容不合法';
    return;
  }
  if (!dirty()) {
    done.value = '没有需要保存的修改';
    return;
  }
  error.value = null;
  done.value = null;
  saving.value = true;
  try {
    const dto = await settingsApi.updateAbout(parsed.data.aboutMd);
    aboutMd.value = dto.aboutMd;
    baseline.value = dto.aboutMd;
    done.value = '已保存';
  } catch (err) {
    error.value = (err as { message?: string }).message ?? '保存失败';
  } finally {
    saving.value = false;
  }
}

function reset(): void {
  aboutMd.value = baseline.value;
}

onMounted(load);
</script>

<template>
  <section>
    <h2>About 页</h2>
    <p class="muted">
      Markdown 正文，展示于主站
      <a :href="`${SITE_URL}/about`" target="_blank" rel="noopener">/about</a>
      页面。
    </p>

    <div v-if="loading" class="empty">加载中…</div>
    <form v-else class="card about-card" @submit.prevent="onSave">
      <div v-if="error" class="alert alert-error">{{ error }}</div>
      <div v-if="done" class="alert alert-success">{{ done }}</div>

      <textarea
        v-model="aboutMd"
        class="about-editor"
        rows="24"
        :maxlength="MAX_LEN"
        placeholder="&#128;&#65039; 关于我们 …"
      />
      <p class="muted count">{{ aboutMd.length }} / {{ MAX_LEN }} 字符</p>

      <div class="actions">
        <button class="btn" type="submit" :disabled="saving || !dirty()">
          {{ saving ? '保存中…' : '保存' }}
        </button>
        <button class="btn btn-secondary" type="button" :disabled="!dirty()" @click="reset">
          撤销修改
        </button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.about-card {
  max-width: 860px;
}

.about-editor {
  min-height: 420px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  line-height: 1.7;
}

.count {
  text-align: right;
  margin: 6px 0 12px;
}

.actions {
  display: flex;
  gap: 10px;
}
</style>
