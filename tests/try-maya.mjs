// Run:  npm run try:maya              makes ONE sandbox checkout page (₱100) and prints its address
//       npm run try:maya -- <id>      asks Maya what happened to that checkout
// It does not touch the booking database. Only Maya's SANDBOX is used: no real money.
const MAYA = "https://pg-sandbox.paymaya.com";
const { MAYA_PUBLIC_KEY: publicKey, MAYA_SECRET_KEY: secretKey } = process.env;
if (!publicKey || !secretKey) {
  console.log("Put MAYA_PUBLIC_KEY and MAYA_SECRET_KEY (sandbox) in the .env file first.");
  process.exit(1);
}
const basic = (key) => "Basic " + Buffer.from(key + ":").toString("base64");
const id = process.argv[2];
const pesos = { value: 100, currency: "PHP" };
const site = "https://ymanej-ux.github.io/salon-booking/";

const res = id
  ? await fetch(MAYA + "/payments/v1/payments/" + encodeURIComponent(id), { headers: { Authorization: basic(secretKey) } })
  : await fetch(MAYA + "/checkout/v1/checkouts", {
      method: "POST",
      headers: { Authorization: basic(publicKey), "Content-Type": "application/json" },
      body: JSON.stringify({
        totalAmount: pesos,
        requestReferenceNumber: "TRY-" + Date.now(),
        items: [{ name: "Test deposit", quantity: 1, totalAmount: pesos }],
        redirectUrl: { success: site, failure: site, cancel: site },
      }),
    });
const body = await res.json().catch(() => null);
if (!res.ok) {
  console.log("Maya answered HTTP " + res.status + ": " + (body?.message || body?.error || "no details"));
  process.exit(1);
}
if (id) console.log("Status: " + body.status + "   Amount: " + body.amount + " " + body.currency);
else console.log("Open this page and pay with test data:\n" + body.redirectUrl + "\n\nAfterwards run:\nnpm run try:maya -- " + body.checkoutId);
