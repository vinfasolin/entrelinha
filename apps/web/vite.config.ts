import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Mesma origem em dev e em produção (nginx): dispensa CORS.
  server: { port: 5173, proxy: { '/api': 'http://localhost:3333' } },
});
