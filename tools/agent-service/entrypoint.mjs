#!/usr/bin/env node
import { createServer } from "./server.mjs";
import { readEnvOrDotenv } from "./env.mjs";
import { buildModelVerifier, startModelVerification } from "./model-verify.mjs";
import { resolveProviderName } from "./providers/index.mjs";

const PORT = Number(readEnvOrDotenv("PORT") ?? 8787);
const apiKey = readEnvOrDotenv("AGENT_SERVICE_API_KEY");
if (!apiKey) {
  console.error("agent-service: AGENT_SERVICE_API_KEY must be set — refusing to start unauthenticated.");
  process.exit(1);
}

// #1656: verify the requested models after boot; never delays listen().
const modelVerifier = buildModelVerifier({ providerName: resolveProviderName });
const server = createServer({ apiKey, modelVerifier });
server.listen(PORT, () => {
  console.log(`agent-service: listening on :${PORT}`);
  startModelVerification(modelVerifier);
});
