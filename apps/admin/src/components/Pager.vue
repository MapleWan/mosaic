<script setup lang="ts">
defineProps<{
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}>();
const emit = defineEmits<{ update: [page: number] }>();
</script>

<template>
  <div v-if="total > 0" class="pager">
    <button class="btn btn-secondary btn-sm" type="button" :disabled="page <= 1" @click="emit('update', page - 1)">
      上一页
    </button>
    <span>第 {{ page }} / {{ Math.max(totalPages, 1) }} 页 · 共 {{ total }} 条</span>
    <button class="btn btn-secondary btn-sm" type="button" :disabled="page >= totalPages" @click="emit('update', page + 1)">
      下一页
    </button>
  </div>
</template>
