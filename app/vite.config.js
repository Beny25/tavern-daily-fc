import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Same Onyx RPC proxy pattern as Tavern Dice Duel: /api/rpc in dev
// (vite middleware) and on Vercel (api/rpc.js), direct RPC as fallback.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [
    react(),
    {
      name: 'rpc-proxy',
      configureServer(server) {
        server.middlewares.use('/api/rpc', (req, res) => {
          let body = '';
          req.on('data', (c) => (body += c));
          req.on('end', async () => {
            try {
              const upstream = await fetch('https://rpc.onyx.testnets.gno.land:443', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body,
              });
              res.statusCode = upstream.status;
              res.setHeader('Content-Type', 'application/json');
              res.end(await upstream.text());
            } catch (e) {
              res.statusCode = 502;
              res.end(JSON.stringify({ error: String(e) }));
            }
          });
        });
      },
    },
  ],
});
