// HTTP front of the Signer Service. One route, HMAC-authenticated; reachable only from the Orchestrator/Relayer
// (private network + mTLS in prod). Bodies over 64 KiB are refused.
import { createServer, type Server } from "node:http";
import { AUTH_HEADER, fromWire, toWire, verifyBody } from "@notslack/shared";
import { IntentRejected, type Signer } from "./service.ts";

export function createSignerServer(signer: Signer, secret: string): Server {
  if (!secret || secret.length < 32) throw new Error("SIGNER_SHARED_SECRET must be at least 32 chars");
  return createServer(async (req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(toWire(body));
    };
    if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });
    if (req.method !== "POST" || req.url !== "/sign") return send(404, { error: "not found" });
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 65_536) return send(413, { error: "too large" });
    }
    if (!verifyBody(secret, body, req.headers[AUTH_HEADER] as string | undefined)) return send(401, { error: "unauthorized" });
    try {
      return send(200, await signer.handle(fromWire(body)));
    } catch (e) {
      if (e instanceof IntentRejected) return send(422, { error: e.message });
      return send(500, { error: (e as Error).message?.split("\n")[0] ?? "signer error" });
    }
  });
}
