// Vercel serverless proxy: forwards JSON-RPC to the Onyx RPC endpoint
// so the browser never hits CORS limits. (Same as Tavern Dice Duel.)
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  try {
    const upstream = await fetch('https://rpc.onyx.testnets.gno.land:443', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body),
    });
    const text = await upstream.text();
    res.status(upstream.status);
    res.setHeader('Content-Type', 'application/json');
    res.send(text);
  } catch (e) {
    res.status(502).json({ error: `RPC proxy failed: ${e.message}` });
  }
}
