/**
 * The internet of this test, on one port of this computer: Supabase's gateway with Google's
 * sign-in, Krossbooking and Apple. With real https, so that the functions run as they are.
 */

import { execFileSync } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  createServer,
  request,
  type IncomingMessage,
  type Server,
} from "node:http";
import { createServer as createSecureServer } from "node:https";
import { connect } from "node:net";

export const PROJECT = "project.example.test";
export const HOTEL = "demo-hotel.krossbooking.com";
export const APPLE = "web.push.apple.com";
export const JWT_SECRET = "only-for-this-test-0123456789-0123456789";

/** Certificates for these names, from an authority that only this test trusts. */
export function makeCertificates(folder: string) {
  const openssl = (command: string) =>
    execFileSync("openssl", command.split(" "), {
      cwd: folder,
      stdio: "ignore",
    });
  const key = "-newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes";
  const names = [PROJECT, HOTEL, APPLE].map((name) => `DNS:${name}`);
  writeFileSync(`${folder}/names`, `subjectAltName=${names}`);
  openssl(`req -x509 ${key} -keyout ca.key -out ca.pem -days 2 -subj /CN=Test`);
  openssl(`req ${key} -keyout web.key -out web.csr -subj /CN=web`);
  openssl(
    "x509 -req -in web.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile names -out web.pem"
  );
  return {
    authority: `${folder}/ca.pem`,
    key: readFileSync(`${folder}/web.key`),
    cert: readFileSync(`${folder}/web.pem`),
  };
}

export type Request = {
  method: string;
  url: URL;
  headers: IncomingMessage["headers"];
  body: Buffer;
};
export type Reply = {
  status: number;
  headers?: Record<string, string | string[]>;
  body?: string | Buffer;
};
type Site = (request: Request) => Reply | Promise<Reply>;
const unknownSite: Site = () => ({ status: 421 });

const listen = (server: Server): Promise<number> =>
  new Promise((done) =>
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      done(typeof address === "object" && address ? address.port : 0);
    })
  );

export class Web {
  readonly #servers: Server[] = [];
  /** https, for all names */
  port = 0;
  /** The functions reach the names through it. */
  proxyPort = 0;
  /** Supabase's gateway without https: the test database does not know the authority. */
  gatewayPort = 0;

  async start(
    sites: Record<string, Site>,
    { key, cert }: { key: Buffer; cert: Buffer }
  ): Promise<void> {
    const answer =
      (name?: string) =>
      async (
        incoming: IncomingMessage,
        outgoing: import("node:http").ServerResponse
      ) => {
        const parts: Buffer[] = [];
        for await (const part of incoming) parts.push(part as Buffer);
        const host = name ?? (incoming.headers.host ?? "").split(":")[0] ?? "";
        const reply = await (sites[host] ?? unknownSite)({
          method: incoming.method ?? "",
          url: new URL(incoming.url ?? "/", `https://${host}`),
          headers: incoming.headers,
          body: Buffer.concat(parts),
        });
        outgoing.writeHead(reply.status, reply.headers).end(reply.body);
      };
    const web = createSecureServer({ key, cert }, answer());
    const gateway = createServer(answer(PROJECT));
    const proxy = createServer().on("connect", (_request, socket, head) => {
      const site = connect(this.port, "127.0.0.1", () => {
        socket.write("HTTP/1.1 200 OK\r\n\r\n");
        site.write(head);
        site.pipe(socket).on("error", () => site.destroy());
        socket.pipe(site).on("error", () => socket.destroy());
      });
    });
    this.#servers.push(web, gateway, proxy);
    this.port = await listen(web);
    this.gatewayPort = await listen(gateway);
    this.proxyPort = await listen(proxy);
  }

  stop(): void {
    for (const server of this.#servers) {
      server.closeAllConnections();
      server.close();
    }
  }
}

/** Hands a request on to a program on this computer. */
export const forward = (
  port: number,
  path: string,
  { method, headers, body }: Request
): Promise<Reply> =>
  new Promise((done, fail) => {
    const sent = request(
      { host: "127.0.0.1", port, path, method, headers },
      (response) => {
        const parts: Buffer[] = [];
        response.on("data", (part: Buffer) => parts.push(part));
        response.on("end", () =>
          done({
            status: response.statusCode ?? 0,
            headers: response.headers as Record<string, string>,
            body: Buffer.concat(parts),
          })
        );
      }
    );
    sent.on("error", fail);
    sent.end(body);
  });

/** Supabase Auth with Google, as far as the page uses it. */
export class FakeAuth {
  /** Who Google signs in */
  email = "owner@example.com";
  readonly #codes = new Map<
    string,
    { challenge: string | null; email: string }
  >();

  answer({ url, method, body }: Request): Reply {
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "*",
      "Content-Type": "application/json",
    };
    if (method === "OPTIONS") return { status: 204, headers };
    if (url.pathname.endsWith("/authorize")) {
      const code = randomUUID();
      const back = new URL(url.searchParams.get("redirect_to") ?? "");
      back.searchParams.set("code", code);
      this.#codes.set(code, {
        challenge: url.searchParams.get("code_challenge"),
        email: this.email,
      });
      return { status: 302, headers: { Location: back.href } };
    }
    if (url.pathname.endsWith("/token")) {
      const { auth_code, code_verifier } = JSON.parse(
        body.toString()
      ) as Record<string, string>;
      const saved = this.#codes.get(auth_code ?? "");
      const hash = createHash("sha256")
        .update(code_verifier ?? "")
        .digest("base64url");
      if (saved?.challenge !== hash)
        return {
          status: 400,
          headers,
          body: '{"error_code":"bad_code_verifier"}',
        };
      return {
        status: 200,
        headers,
        body: JSON.stringify(sessionOf(saved.email)),
      };
    }
    return { status: 204, headers };
  }
}

function sessionOf(email: string) {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const seconds = 3 * 86_400;
  const expires_at = Math.floor(Date.now() / 1000) + seconds;
  const user = {
    id: "00000000-0000-4000-8000-000000000001",
    aud: "authenticated",
    role: "authenticated",
    email,
    app_metadata: { provider: "google", providers: ["google"] },
  };
  const head = part({ alg: "HS256", typ: "JWT" });
  const claims = part({ ...user, sub: user.id, exp: expires_at });
  const signature = createHmac("sha256", JWT_SECRET)
    .update(`${head}.${claims}`)
    .digest("base64url");
  return {
    access_token: `${head}.${claims}.${signature}`,
    refresh_token: randomUUID(),
    token_type: "bearer",
    expires_in: seconds,
    expires_at,
    user,
  };
}
