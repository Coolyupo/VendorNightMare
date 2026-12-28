import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { cache } from './api/client';
import { Console } from './routes/Console';
import './style.css';
const root = createRootRoute({
  component: Console
});
const router = createRouter({
  routeTree: root.addChildren(['/', '$'].map(path => createRoute({
    getParentRoute: () => root,
    path
  })))
});
async function start() {
  if (import.meta.env.MODE === 'mock') await (await import('./mocks/browser')).start();
  createRoot(document.getElementById('root')!).render(<QueryClientProvider client={cache}><RouterProvider router={router} /></QueryClientProvider>);
}
void start();
