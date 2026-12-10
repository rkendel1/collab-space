/**
 * A TLS front for a local HTTP service, as a production deployment puts a terminator in front of a provider: both
 * runtimes refuse a plain-HTTP provider in production (Slice 7), so the e2e suites reach Meetings (and their broken
 * stand-in providers) through this. The certificate is for 127.0.0.1, signed by a throwaway CA; `trust` is a PEM file
 * with that CA added to whatever the machine already trusts (NODE_EXTRA_CA_CERTS), for the processes under test.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpsServer } from "node:https";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * One CA per suite: `front(upstreamBase, { port })` answers `{ base, port, close }` (`port`: reopen a closed front at the
 * same address); `trust` is the PEM file; `remove()` deletes it all.
 *
 * A front whose upstream is down accepts the connection and then drops it, so a caller sees a lost connection (the
 * request may have been delivered: `unknown`), not a refused one. To model "the provider is down", close the front too.
 */
export function testCa() {
  const dir = mkdtempSync(join(tmpdir(), "cs-tls-"));
  const ssl = (...args) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
  ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.crt", "-days", "1", "-subj", "/CN=collab-space e2e CA");
  ssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "front.key", "-out", "front.csr", "-subj", "/CN=127.0.0.1");
  writeFileSync(join(dir, "san.ext"), "subjectAltName=IP:127.0.0.1\n");
  ssl("x509", "-req", "-in", "front.csr", "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-out", "front.crt", "-days", "1", "-extfile", "san.ext");
  const extra = process.env.NODE_EXTRA_CA_CERTS && existsSync(process.env.NODE_EXTRA_CA_CERTS) ? readFileSync(process.env.NODE_EXTRA_CA_CERTS, "utf8") : "";
  const trust = join(dir, "trust.pem");
  writeFileSync(trust, `${extra}\n${readFileSync(join(dir, "ca.crt"), "utf8")}`);
  const key = readFileSync(join(dir, "front.key"));
  const cert = readFileSync(join(dir, "front.crt"));
  const front = (upstreamBase, { port = 0 } = {}) => {
    const target = new URL(upstreamBase);
    const sockets = new Set();
    const server = createHttpsServer({ key, cert }, (req, res) => {
      const up = httpRequest({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: { ...req.headers, host: target.host } }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
      up.on("error", () => res.socket?.destroy()); // upstream down: the caller sees a dropped connection, not an answer
      req.pipe(up);
    });
    server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
    return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({
      base: `https://127.0.0.1:${server.address().port}`,
      port: server.address().port,
      close: () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); }),
    })));
  };
  return { trust, front, remove: () => rmSync(dir, { recursive: true, force: true }) };
}
