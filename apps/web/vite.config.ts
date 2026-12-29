import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // Fontes embutidas como data: seriam bloqueadas pela política de segurança (CSP) da loja.
  build: { assetsInlineLimit: 0 },
  plugins: [react()],
  // Mesma origem em dev e em produção (nginx): dispensa CORS.
  server: { port: 5173, proxy: { '/api': 'http://localhost:3333' } },
});
