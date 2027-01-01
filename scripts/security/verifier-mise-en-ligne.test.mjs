import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { verify } from "./verifier-mise-en-ligne.mjs";

async function serve(handler, run) {
  const server = createServer(handler);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try { return await run(`http://127.0.0.1:${server.address().port}`); } finally { server.closeAllConnections(); server.close(); }
}

test("une installation sans protection est signalée point par point", async () => {
  const failed = (await serve((req, res) => {
    if (req.url === "/auth/v1/settings") {
      res.setHeader("Access-Control-Allow-Origin", "*");
      return res.end(JSON.stringify({ mailer_autoconfirm: true, email_recovery: false, disable_signup: false, password_min_length: 8 }));
    }
    if (req.url === "/v3/api-docs") { res.setHeader("Content-Type", "application/json"); return res.end("{}"); }
    res.end('<div id="root"></div>');
  }, (url) => verify(url))).filter((r) => !r.ok);
  assert.equal(failed.length, 13);
  assert.ok(failed.every((r) => r.fix));
});

test("une installation protégée n'a que HTTPS à corriger ici", async () => {
  const failed = (await serve((req, res) => {
    if (req.url === "/auth/v1/settings") return res.end(JSON.stringify({ mailer_autoconfirm: false, email_recovery: true, disable_signup: true, password_min_length: 12 }));
    if (req.url === "/v3/api-docs") { res.statusCode = 401; return res.end(); }
    const origin = `http://${req.headers.host}`;
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Strict-Transport-Security", "max-age=31536000");
    res.setHeader("Cache-Control", "no-cache");
    res.end(`<meta http-equiv="Content-Security-Policy" content="script-src 'self'; connect-src ${origin}" /><div id="root"></div>`);
  }, (url) => verify(url))).filter((r) => !r.ok);
  assert.deepEqual(failed.map((r) => r.label), ["Le site est en HTTPS"]);
});
