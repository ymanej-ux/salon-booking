# Online deposit (Maya SANDBOX)

Ang customer makabayad ug deposit (default ₱100) pinaagi sa Maya o card.
Tanan dinhi **sandbox** (praktisanan): walay tinuod nga kwarta. Ang code motawag ra sa sandbox server sa Maya.
Walay GCash: wala kini sa sandbox sa Maya.

## Mga pulong
- **Public key** (`pk-...`): gamiton sa paghimo ug checkout page.
- **Secret key** (`sk-...`): gamiton sa pagpangutana kung nabayran ba. Sama sa password.
- **Sandbox keys** vs **live keys**: ang sandbox peke nga bayad; ang live tinuod nga kwarta.
- **Webhook**: mensahe nga ipadala sa Maya ngadto sa atong server kung naay nahitabo sa bayad.
- **Webhook token**: taas nga lihim nga pulong sa tumoy sa webhook address.

Ang duha ka Maya key naa ra sa `.env` (gi-ignore sa Git) ug sa Supabase Secrets. Wala sa web page.

## Unsaon pagdagan
1. Customer mo-book, dayon mo-click ug "Pay the deposit online".
2. `create-deposit` (server) mag-desisyon sa amount ug maghimo ug Maya checkout page.
3. Customer mobayad didto.
4. Maya motawag sa `maya-webhook`. **Walay signature ang webhook sa Maya** (wala sa ilang docs), mao nga:
   gi-check ang token, dayon pangutan-on ang Maya gamit ang secret key. Ang tubag ra sa Maya ang tuohan.
5. Ang pagbalik sa customer sa website **dili** pruweba sa bayad.

## Kung dili maayo ang dagan
| Nahitabo | Unsay mahitabo |
|---|---|
| Napakyas, na-cancel o na-expire ang bayad | Walay markahan. Sirad-an ang checkout; ang sunod nga "Pay" maghimo ug bag-o. |
| Gisira lang ang page | Booking magpabilin. Sulod sa 1 ka oras, parehas nga checkout page ang ablihan. |
| Nabayran pero naulahi ang webhook | "Ayaw pa pagbayad usab". Ang Maya mosulay ug 4 ka beses (0, 5, 15, 45 minutos). |
| Napakyas ang tanang 4 | Dili na mo-usab. Tan-awa ang bayad sa Maya, dayon ayuha sa kamot. |
| Gi-cancel ang booking nga bayad na | Owner page moingon "check if you must refund". Ang refund buhaton sa Maya, dili sa app. |

## A. Paspas nga test (walay account, walay deploy)
1. Ablihi https://developers.maya.ph/reference/sandbox-credentials-and-cards
2. Sa folder sa app: `notepad .env`. Gikan sa table nga "Sandbox API Keys", pili ug usa ka Party nga naay CHECKOUT,
   ug i-paste ang **public** ug **secret** key niini (parehas nga Party).
3. `npm run try:maya`, ablihi ang link, bayad gamit ang test data.
4. `npm run try:maya -- <id>` (mogawas ang tibuok command human sa lakang 3). Kinahanglan `PAYMENT_SUCCESS`.
   Kung `HTTP 404` bisan nabayran na, sultihi ang developer: ang pag-check sa daan nga checkout kinahanglan usbon.

## B. Tibuok test (kinahanglan i-deploy sa Supabase)
1. Sa `.env`, himo ug `MAYA_WEBHOOK_TOKEN` (30 o labaw nga letra ug numero).
2. Supabase > SQL Editor: i-run ang tibuok `supabase-setup.sql`.
3. Supabase > Edge Functions > Deploy a new function > Via Editor: `create-deposit` ug `maya-webhook`. **"Verify JWT" OFF**.
4. Supabase > Edge Functions > Secrets: `MAYA_PUBLIC_KEY`, `MAYA_SECRET_KEY`, `MAYA_WEBHOOK_TOKEN`, `DEPOSIT_PESOS`.
5. `npm run maya:webhook -- https://wdslsicidytspqwijibb.supabase.co/functions/v1/maya-webhook`
6. I-deploy usab ang `send-confirmation` (ipakita na ang deposit sa email).
7. Sa `config.js`: `DEPOSIT_ENABLED = true`, commit ug push (mausab ang live site).

**Pasidaan:** ang public sandbox keys **gipaambit** sa tanang nagtuon. Makita o mailisan sa uban ang imong webhook address
(lakip ang token), ug mahimong modawat ka ug mensahe sa uban (i-ignore ra). Peke nga data lang ang gamita.

## Test data (gikan sa Maya sandbox page)
| Card | Expiry / CVC | 3DS password |
|---|---|---|
| `5123456789012346` | 12/2030, 111 | wala |
| `4123450131001381` | 12/2030, 123 | `mctest1` |

Maya wallet: `+639900100900` (malampuson) o `+639900100916` (kulang ang balance).
Password `Password@1`, OTP `123456`.

**Checklist:** bayad sa card; bayad sa Maya wallet; usa ka napakyas (`+639900100916`); usa ka cancel;
tan-awa ang "Deposit paid" sa owner page.

## Kung naay tinuod nga client
1. Ang **client** mag-apply ug iyang kaugalingong Maya Business account (kinahanglan ug verification).
2. Ang client ang mo-paste sa iyang keys sa **iyang** Supabase Secrets. Ayaw pangayoa sa chat o email.
3. Una ang iyang private sandbox keys. Para sa live, **usbon ang code**: ang address `pg-sandbox.paymaya.com`
   mahimong `pg.paymaya.com` sa duha ka function, dayon live keys ug bag-ong webhook token.
4. Sabuti daan ang deposit, refund ug fees.

## Wala pa masiguro
- (Nasulbad 2026-12-22: ang `checkoutId` mao usab ang payment id. Na-test sa tinuod nga Maya sandbox gamit ang card.)
- Dili modawat ang shared sandbox keys ug bag-ong webhook (`Webhook already exists`, 2026-12-22). Ang pag-deliver gikan sa Maya mismo wala pa ma-test; kinahanglan ug private sandbox keys.
- Na-test 2026-12-22: sandbox card payment, dayon gitawag ang `maya-webhook` sa kamot: `paid`, ug `already` sa ikaduha.

**Ayaw i-ON ang `DEPOSIT_ENABLED` sa live site samtang shared keys ang gamit:** dili makumpirma ang bayad.
