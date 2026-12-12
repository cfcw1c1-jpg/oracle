import { createRouter, createWebHistory } from 'vue-router';

// The signed-in app's pages are chosen by AppShell from :tab, so access rules
// live in one place. Public pages need no session.
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/privacy-policy', component: () => import('./views/public/PrivacyPolicy.vue'), meta: { public: true } },
    { path: '/training-lookup', component: () => import('./views/public/TrainingLookup.vue'), meta: { public: true } },
    { path: '/activity-attendance', component: () => import('./views/public/ActivityAttendance.vue'), meta: { public: true } },
    { path: '/attendance-scanner', component: () => import('./views/public/AttendanceScanner.vue'), meta: { public: true } },
    { path: '/ogd-attendance', component: () => import('./views/public/OgdAttendance.vue'), meta: { public: true } },
    { path: '/member-qr', component: () => import('./views/public/MemberQrGenerator.vue'), meta: { public: true } },
    { path: '/shared-materials', component: () => import('./views/public/SharedMaterials.vue'), meta: { public: true } },
    { path: '/game-display', component: () => import('./views/public/GameDisplay.vue'), meta: { public: true } },
    // The Roulette's display link from before the other games: same screen, same token.
    { path: '/roulette-display', component: () => import('./views/public/GameDisplay.vue'), meta: { public: true } },
    { path: '/play', component: () => import('./views/public/GamePlay.vue'), meta: { public: true } },
    { path: '/clp-registration', component: () => import('./views/public/ClpRegistration.vue'), meta: { public: true } },
    { path: '/:tab?', component: () => import('./layouts/AppShell.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});
