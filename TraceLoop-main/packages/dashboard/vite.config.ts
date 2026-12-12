import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// base './' so the build works under any GitHub Pages path or as plain files.
export default defineConfig({ base: './', plugins: [react()], build: { outDir: 'dist', emptyOutDir: true } });
