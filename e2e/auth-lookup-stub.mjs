#!/usr/bin/env node
// Minimal loopback Firebase Auth emulator lookup stub for signed-in E2E tests.
// firebase-admin verifies unsigned tokens against FIREBASE_AUTH_EMULATOR_HOST by calling
// POST /identitytoolkit.googleapis.com/v1/projects/<project>/accounts:lookup.
import http from "node:http";

const port = Number(process.env.AUTH_STUB_PORT || 39923);
const host = "127.0.0.1";

function displayNameFor(uid) {
  if (!uid) return "Test User";
  return uid.charAt(0).toUpperCase() + uid.slice(1);
}

const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }

  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", () => {
    let id = "user";
    try {
      const parsed = JSON.parse(body || "{}");
      if (Array.isArray(parsed.localId) && typeof parsed.localId[0] === "string") {
        id = parsed.localId[0];
      }
    } catch {
      // keep default id
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        users: [
          {
            localId: id,
            email: `${id}@example.test`,
            displayName: displayNameFor(id),
            validSince: "0",
          },
        ],
      }),
    );
  });
});

server.listen(port, host, () => {
  process.stdout.write(`auth-lookup-stub listening on http://${host}:${port}\n`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
