// Test-only HTTPS front end, like Colab's port viewer: different origin, HTTPS, and it
// holds back event streams (never flushes them) so the polling fallback must work.
import https from 'node:https';
import http from 'node:http';
import fs from 'node:fs';
// Usage: node tests/https-front-end.mjs <listen-port> <target-port> <folder with key.pem and cert.pem>
const [, , listen, target, certs] = process.argv;
const options = { key: fs.readFileSync(`${certs}/key.pem`), cert: fs.readFileSync(`${certs}/cert.pem`) };
https.createServer(options, (req, res) => {
  const upstream = http.request({ host: '127.0.0.1', port: Number(target), path: req.url, method: req.method,
    headers: { ...req.headers, 'x-forwarded-proto': 'https' } }, (reply) => {
    if (String(reply.headers['content-type']).startsWith('text/event-stream')) {
      return; // buffer forever: the browser never sees a single event
    }
    res.writeHead(reply.statusCode, reply.headers);
    reply.pipe(res);
  });
  upstream.on('error', () => { res.writeHead(502); res.end(); });
  req.pipe(upstream);
}).listen(Number(listen), '127.0.0.1', () => console.log(`https proxy :${listen} -> :${target}`));
