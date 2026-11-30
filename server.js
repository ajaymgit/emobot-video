const http = require("http");
const { WebSocketServer } = require("ws");

const HQ_KEY = "emo1234";
const CMD_WORKER = "https://spidey.ajaym542000.workers.dev";
const viewers = new Set();
const hqViewers = new Set();

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://localhost");

  if (u.pathname === "/stream" || u.pathname === "/hq/stream") {
    const isHq = u.pathname === "/hq/stream";
    if (isHq && u.searchParams.get("key") !== HQ_KEY) {
      res.writeHead(401);
      return res.end("Unauthorized");
    }
    res.writeHead(200, {
      "Content-Type": "multipart/x-mixed-replace; boundary=frame",
      "Cache-Control": "no-store"
    });
    const set = isHq ? hqViewers : viewers;
    set.add(res);
    req.on("close", () => set.delete(res));
    return;
  }

  if (u.pathname === "/cmd") {
    const c = u.searchParams.get("c") || "";
    const r = await fetch(CMD_WORKER + "/cmd?c=" + encodeURIComponent(c));
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(await r.text());
  }

  if (u.pathname === "/hq") {
    if (u.searchParams.get("key") !== HQ_KEY) {
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(`<!DOCTYPE html><html><body style="background:#070a11;color:#fff;font-family:system-ui;padding:40px;text-align:center">
        <h3>Private HQ Video</h3><input id="k" type="password" placeholder="PIN">
        <button onclick="location.href='/hq?key='+encodeURIComponent(document.getElementById('k').value)">Unlock</button></body></html>`);
    }
    res.writeHead(200, { "Content-Type": "text/html" });
    return res.end(`<!DOCTYPE html><html><body style="margin:0;background:#070a11;color:#fff;font-family:system-ui;text-align:center">
      <div style="padding:12px;background:#0f1523"><a href="${CMD_WORKER}" style="color:#38bdf8;margin-right:12px">Command Center</a> <button onclick="fetch('/cmd?c=CMD:CLOUD_HQ_ON')">Start HQ</button> <button onclick="fetch('/cmd?c=CMD:CLOUD_HQ_OFF')">Stop HQ</button></div>
      <img src="/hq/stream?key=${HQ_KEY}" style="width:100%;max-height:88vh;object-fit:contain"></body></html>`);
  }

  res.writeHead(200, { "Content-Type": "text/html" });
  res.end(`<!DOCTYPE html><html><body style="margin:0;background:#070a11;color:#fff;font-family:system-ui;text-align:center">
    <div style="padding:12px;background:#0f1523"><a href="${CMD_WORKER}" style="color:#38bdf8;margin-right:12px">Command Center</a> <button onclick="fetch('/cmd?c=CMD:CLOUD_CAM_ON')">Start Video</button> <button onclick="fetch('/cmd?c=CMD:CLOUD_CAM_OFF')">Stop Video</button> <a href="/hq" style="color:#f59e0b;margin-left:12px">Private HQ</a></div>
    <img src="/stream" style="width:100%;max-height:88vh;object-fit:contain"></body></html>`);
});

const wss = new WebSocketServer({ server, path: "/ws_up" });
wss.on("connection", (ws, req) => {
  const u = new URL(req.url, "http://localhost");
  const isHq = u.searchParams.get("hq") === "1";
  if (isHq && u.searchParams.get("key") !== HQ_KEY) return ws.close();
  const targets = isHq ? hqViewers : viewers;

  ws.on("message", (buf) => {
    const hdr = `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${buf.length}\r\n\r\n`;
    for (const res of targets) {
      try { res.write(hdr); res.write(buf); res.write("\r\n"); } catch { targets.delete(res); }
    }
  });
});

server.listen(process.env.PORT || 3000, () => console.log("Relay listening"));
