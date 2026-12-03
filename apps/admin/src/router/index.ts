import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { isAdminLoggedIn, loadViewer, authState } from '../state/auth';
import AdminLayout from '../layouts/AdminLayout.vue';
import LoginView from '../views/LoginView.vue';

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: LoginView,
    meta: { public: true },
  },
  {
    path: '/',
    component: AdminLayout,
    children: [
      { path: '', name: 'dashboard', component: () => import('../views/DashboardView.vue') },
      { path: 'users', name: 'users', component: () => import('../views/UsersView.vue') },
      { path: 'invitations', name: 'invitations', component: () => import('../views/InvitationsView.vue') },
      { path: 'content', name: 'content', component: () => import('../views/ContentView.vue') },
      { path: 'settings', name: 'settings', component: () => import('../views/SettingsView.vue') },
      { path: 'about', name: 'about', component: () => import('../views/AboutView.vue') },
      { path: 'account', name: 'account', component: () => import('../views/AccountView.vue') },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});

// 全局守卫：先保证 viewer 已加载，再决定放行 / 跳登录 / 回首页
router.beforeEach(async (to) => {
  if (!authState.loaded) await loadViewer();
  if (to.meta.public) {
    return isAdminLoggedIn() && to.name === 'login' ? { name: 'dashboard' } : true;
  }
  if (!isAdminLoggedIn()) {
    return { name: 'login', query: to.fullPath === '/' ? {} : { next: to.fullPath } };
  }
  return true;
});
