<script setup lang="ts">
/**
 * 站点设置（自主站迁移而来）：站点标题、简介、社交链接。
 * About 正文在「About 页」单独维护；头像图片需要图片库选择器，暂不在后台提供。
 */
import { onMounted, reactive, ref } from 'vue';
import {
  UpdateSiteSettingsInputSchema,
  type SiteSettingsDto,
  type SocialLinkIcon,
  SOCIAL_LINK_ICONS,
} from '@maple/shared';
import { settingsApi } from '../api/client';

interface SocialRow {
  url: string;
  icon: SocialLinkIcon;
}

const loading = ref(true);
const saving = ref(false);
const error = ref<string | null>(null);
const done = ref<string | null>(null);
const current = ref<SiteSettingsDto | null>(null);

const form = reactive({
  siteTitle: '',
  siteDescription: '',
  socials: [] as SocialRow[],
});

function fillFrom(dto: SiteSettingsDto): void {
  form.siteTitle = dto.siteTitle;
  form.siteDescription = dto.siteDescription;
  form.socials = dto.socialLinks.map((l) => ({ url: l.url, icon: (l.icon ?? 'auto') as SocialLinkIcon }));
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
  const parsed = UpdateSiteSettingsInputSchema.safeParse({
    siteTitle: form.siteTitle.trim(),
    siteDescription: form.siteDescription.trim(),
    socialLinks: form.socials
      .filter((s) => s.url.trim() !== '')
      .map((s) => ({ url: s.url.trim(), icon: s.icon === 'auto' ? undefined : s.icon })),
  });
  if (!parsed.success) {
    error.value = parsed.error.issues[0]?.message ?? '输入不合法';
    return;
  }
  saving.value = true;
  try {
    current.value = await settingsApi.update(parsed.data);
    fillFrom(current.value);
    done.value = '已保存，主站将随缓存刷新逐步生效';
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
</style>
