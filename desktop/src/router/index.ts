import { defineRouter } from '#q-app';
import {
  createRouter,
  createWebHashHistory,
} from 'vue-router';

export default defineRouter(() => {
  return createRouter({
    history: createWebHashHistory(),
    routes: [
      {
        path: '/',
        component: {
          render: () => null,
        },
      },
    ],
  });
});