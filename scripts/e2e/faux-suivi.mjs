// Fausse source ShipsGo locale pour les parcours 171 et 172 : node scripts/e2e/faux-suivi.mjs (port 3998), API avec
// QERP_PURCHASING_TRACKING_RELAY_URL=http://127.0.0.1:3998, parcours avec E2E_SUIVI à la même adresse. E2E_FILM=1 filme le parcours 172.
import http from "node:http";
const known = new Map(), created = [];
http.createServer((q, r) => { let b = ""; q.on("data", (c) => b += c); q.on("end", () => {
  const send = (s, o) => { r.writeHead(s, { "Content-Type": "application/json" }); r.end(JSON.stringify(o)); };
  if (q.url === "/essai") { if (q.method === "GET") return send(200, created); const { reference, movements } = JSON.parse(b); known.set(reference, movements); return send(200, {}); }
  if (q.headers["x-shipsgo-user-token"] !== "cle-d-essai") return send(401, {});
  if (q.method === "POST" && q.url === "/v2/ocean/shipments") { const ref = JSON.parse(b).booking_number; created.push(ref); return send(200, { shipment: { id: ref } }); }
  const ref = decodeURIComponent(q.url.split("/").pop());
  send(known.has(ref) ? 200 : 404, { message: "SUCCESS", shipment: { id: ref, status: "SAILING", route: { port_of_discharge: { location: { code: "CIABJ" } } }, containers: [{ number: "CMAU1234567", movements: known.get(ref) }] } });
}); }).listen(3998, "127.0.0.1");
