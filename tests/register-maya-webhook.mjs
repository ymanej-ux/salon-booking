// Run:  npm run maya:webhook -- https://YOUR-PROJECT.supabase.co/functions/v1/maya-webhook
// Tells Maya (sandbox) where to send payment messages. Run it only after the function is deployed.
// NOTE: the public sandbox keys are SHARED with other learners, so they can see or replace this
// address. A private sandbox key from Maya Business Manager does not have this problem.
const url = process.argv[2];
const { MAYA_SECRET_KEY: key, MAYA_WEBHOOK_TOKEN: token } = process.env;
if (!url?.startsWith("https://") || !key || !token || token.length < 30) {
  console.log("Needs: an https address, MAYA_SECRET_KEY and a MAYA_WEBHOOK_TOKEN of 30+ characters in .env");
  process.exit(1);
}
const headers = { Authorization: "Basic " + Buffer.from(key + ":").toString("base64"), "Content-Type": "application/json" };
for (const name of ["PAYMENT_SUCCESS", "PAYMENT_FAILED", "PAYMENT_EXPIRED", "PAYMENT_CANCELLED"]) {
  const res = await fetch("https://pg-sandbox.paymaya.com/payments/v1/webhooks", {
    method: "POST",
    headers,
    body: JSON.stringify({ name, callbackUrl: url + "?token=" + encodeURIComponent(token) }),
  });
  const body = await res.json().catch(() => null);
  console.log(name + ": " + (res.ok ? "registered" : "HTTP " + res.status + " " + (body?.message || "")));
}
