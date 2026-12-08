// Test helper: an HTTPS server on 127.0.0.1 with a certificate of its own for the names the
// test's DNS gives out, and a safeFetch whose sockets reach it (as if those names were public).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, request as httpsRequest, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { createSafeFetch, type SafeFetch } from "../src/hub/safe-net.ts";
import { tmp } from "./repo.ts";

export interface TlsServer {
  server: Server;
  port: number;
  /** A safeFetch for `names` (each a public address of the test's), reaching this server. */
  fetch(names: Record<string, string>, log?: (line: string) => void): SafeFetch;
  close(): void;
}

export async function tlsServer(names: string[], handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<TlsServer> {
  const dir = tmp("atrium-tls-");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem"), "-days", "1", "-subj", `/CN=${names[0]}`, "-addext", `subjectAltName=${names.map((n) => `DNS:${n}`).join(",")}`], { stdio: "ignore" });
  const cert = readFileSync(join(dir, "cert.pem"), "utf8");
  const server = createServer({ key: readFileSync(join(dir, "key.pem")), cert }, handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    server,
    port,
    fetch: (dns, log) => createSafeFetch({
      resolve: async (host) => {
        if (!dns[host]) throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
        return [{ address: dns[host], family: 4 }];
      },
      request: ((o: any, cb: any) => httpsRequest({ ...o, port, ca: cert, lookup: (_n: string, lo: any, lcb: any) => (lo?.all ? lcb(null, [{ address: "127.0.0.1", family: 4 }]) : lcb(null, "127.0.0.1", 4)) }, cb)) as any,
      hubHosts: () => [],
      testRemotes: ["127.0.0.1"],
      log,
    }),
    close: () => { server.closeAllConnections(); server.close(); },
  };
}
