// Prints a new ES256 private key as a JWK, for Atlas Watch's push signing (src/push.js). Pipe it
// straight into the Worker's secrets so it never sits in a file or a terminal:
//   node scripts/vapid-key.mjs | npx wrangler secret put VAPID_PRIVATE_JWK --config wrangler.toml
// A new key means every browser has to turn alerts on again, so make one only once.
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { kty, crv, d, x, y } = await crypto.subtle.exportKey("jwk", pair.privateKey);
process.stdout.write(JSON.stringify({ kty, crv, d, x, y }));
