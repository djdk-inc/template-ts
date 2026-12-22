import { expect, test } from "bun:test";
import { type Json, Redactor } from "../../src/ts/traces/redact";

const at = (user: string, domain = "example.org"): string => [user, domain].join("@");
const names = (): Redactor => new Redactor({ names: [] });
const shown = (value: unknown, known: string[] = []): string => JSON.stringify(new Redactor({ names: known }).value(value as Json));
const survivors = (text: string, planted: string[]): string[] => planted.filter((word) => text.includes(word));

const LEAKS: [string, string][] = [
  ["Your verification code is 569158.", "569158"],
  ["569158 is your verification code", "569158"],
  ["Use PIN 4417.", "4417"],
  ["call 2065550142 today", "2065550142"],
  ["or +44 20 7946 0958 abroad", "7946 0958"],
  ["ship to 1420 pine street now", "1420 pine"],
  ["1420 Pine Street, Seattle, WA 98101.", "98101"],
  [`aws ${["wJalrXUtnFEMI", "K7MDENG", "bPxRfiCYEXAMPLEKEY"].join("/")} here`, "wJalrXUtnFEMI"],
  [`slack ${["xoxb", "1234567890", "1234567890123", "AbCdEfGhIjKl"].join("-")}`, "1234567890123"],
  ["Your verification code is 482-913", "482-913"],
  ["482913 is your Microsoft account security code", "482913"],
  ["Enter 482913 to verify your account", "482913"],
  ["Use 7731 as your door PIN", "7731"],
  ["Your code: 4 8 2 9 1 3", "4 8 2 9 1 3"],
  ["Phone:206-555-0142", "555-0142"],
  ["tel:2065550142", "2065550142"],
  ["contacts/2065550142", "2065550142"],
  ["call 0044 20 7946 0958", "7946"],
  ["call 020 7946 0958", "7946"],
  ["ship to 1420 Pine Street Seattle WA 98101", "1420 Pine"],
  ["Deliver to 742 Evergreen Terrace Springfield", "742 Evergreen"],
  ["220 Elm Street\nSpringfield, IL 62704", "220 Elm"],
  ["deliver to 55 oak st apt 4, portland or 97201", "55 oak"],
  ["34786 harbor ln #441 wa 98402", "34786 harbor"],
  ["1200 Broadway, Seattle, WA 98122", "1200 Broadway"],
  ["PO Box 4821, Tacoma WA", "4821"],
  ["password: Tr0ub4dor&3", "Tr0ub4dor"],
  [`token ${["glpat", "x8Kq_2mZpL", "9vRtYw3nB"].join("-")}`, "9vRtYw3nB"],
  [`key ${["sk", "live", "51HxYzAbCdEfGh1234"].join("_")}`, "51HxYzAbCdEfGh1234"],
  ["GET /contacts?email=avery.q%40example.org", "avery.q"],
  ["amex 3483-646342-06974", "646342"],
  ["text 07700 900123", "900123"],
  ["call 206/555-0144", "555-0144"],
  ["your code is 48 29 13", "48 29 13"],
  [`hook https://hooks.slack.com/services/${["T0A1B2C3D", "B0A1B2C3D", "q8Zr2mXy4LpK0vNs"].join("/")}`, "q8Zr2mXy"],
  [`store ${"shpat"}_0f9e8d7c6b5a49382716f5e4d3c2b1a0`, "0f9e8d7c6b5a"],
  ["88 Larch Pl\nAustin, TX 78745", "88 Larch"],
  ["meet at 1200 elm dr please", "1200 elm"]
];

const KEPT = [
  "buy 12 Pack Dr Pepper and 2 Kirkland Trail Mix",
  "12 eggs at $12.99, ready 12:30",
  "epoch 1765600000",
  "Starbucks 2 Pike Place",
  "4 Pack Froot Loop",
  "epoch ms 1765600000004",
  "promo code SAVE10 applied",
  "Error code 4041 from api",
  "status code 2001",
  "USPS 9400 1000 0000 0000 0000 00"
];

const KEPT_RECORDS: Json[] = [
  { status_code: 200, body: "ok" },
  { usage: { input_tokens: 1532, output_tokens: 210 }, max_tokens: 1024 },
  { currency_code: "USD", price: "12.99 USD" },
  { country_code: "US", label: "Made in US" },
  { cell: "B2", range: "A1:B2" },
  { package_manager: "bun", cmd: "bun test" },
  { parent: "work", path: "work/traces/x.json" },
  { user: "bot", msg: "bot said hi" },
  { name: "Trader Joe's", phone: "", note: "Trader Joe's Trail Mix" },
  { auth: "ok", pin: 1, sessions: 4 }
];

const NAMED_RECORDS: [unknown, string[]][] = [
  [{ recipients: ["Kwame Mensah", "Ana Lima"] }, ["Kwame", "Lima"]],
  [{ passengers: [{ first: "Kwame", last: "Mensah" }] }, ["Kwame", "Mensah"]],
  [{ customer: { name: "Kwame Mensah", tier: "gold" } }, ["Mensah"]],
  [{ shipToName: "Kwame Mensah", doctor_name: "Priya Raman", tenant: "Esme Haddad" }, ["Mensah", "Raman", "Haddad"]],
  [{ cvv: "123", card_exp: "12/27", signingKey: "Zr8kqLm2", pwd: "hunter2!" }, ["123", "12/27", "Zr8kqLm2", "hunter2"]],
  [{ ssn: "123-45-6789", dob: "1988-04-12" }, ["6789", "1988-04-12"]],
  [{ name: "Kwame Mensah", email: at("k"), notes: ["Kwame: late", "Dear Mensah:", "re:Kwame", "Kwame_M"] }, ["Kwame", "Mensah"]],
  [{ driver: { name: "Kwame Mensah", rating: 4.9 } }, ["Kwame", "Mensah"]],
  [{ children: ["Ana Lima"], people: ["Rui Costa"], names: ["Esme Haddad"] }, ["Ana", "Lima", "Rui", "Haddad"]],
  [{ real_name: "Kwame Mensah", profile: { display_name: "Kwame" } }, ["Kwame", "Mensah"]],
  [{ drivers_license: "WDLJ2BY0LPQQ", passport_number: "P38009402" }, ["WDLJ2BY0LPQQ", "P38009402"]],
  [{ headers: [{ name: "From", value: `Kwame Mensah <${at("k")}>` }] }, ["Kwame", "Mensah"]],
  [{ zip: "98105", pin: "4417", note: "zip 98105, pin 4417" }, ["98105", "4417"]]
];

test("common shapes are redacted and plain values stay", () => {
  expect(LEAKS.filter(([text, secret]) => names().text(text).includes(secret))).toEqual([]);
  expect(KEPT.filter((text) => names().text(text) !== text)).toEqual([]);
  const record = {
    customer_name: "Avery Quinlan",
    contactName: "Li Wu",
    accessToken: "tok-81fa",
    "X-Api-Key": "key-7c2d",
    userPassword: "plum-tree",
    customer: "12",
    note: "Hi Avery, Li and Wu said 12 eggs at $12.99"
  };
  const redacted = shown(record);
  expect(survivors(redacted, ["Avery", "Quinlan", "Li ", "Wu ", "tok-81fa", "key-7c2d", "plum-tree"])).toEqual([]);
  expect(redacted).toContain("$12.99");
  expect((JSON.parse(redacted) as { customer: string }).customer).toBe("12");
  expect(survivors(shown({ to: "Mary-Kate O'Neil", subject: "hi", body: "Dear Mary-Kate" }), ["Mary", "Neil"])).toEqual([]);
  for (const kept of KEPT_RECORDS) expect(names().value(kept)).toEqual(kept);
  for (const [named, secrets] of NAMED_RECORDS) expect(survivors(shown(named), secrets)).toEqual([]);
  expect(new Redactor({ names: ["David"] }).text("Morning, David: 3 items")).not.toContain("David");
  const shared = names();
  shared.value({ customers: [{ name: "Ana Lima" }, { name: "Rui Lima" }] });
  expect(shared.text("Hi Ana")).not.toBe(shared.text("Hi Rui"));
  const cased = names();
  const once = JSON.stringify(cased.value({ email: at("Avery.Q", "Example.org") }));
  expect(cased.text(`write to ${at("AVERY.Q", "EXAMPLE.ORG")}`)).toBe("write to <email-1>");
  expect(once).toContain("<email-1>");
  const slug = new Redactor({ names: ["Kwame Mensah"] }).label("run-kwame-mensah-ship-to-4821-maple-ave");
  expect(survivors(slug, ["kwame", "mensah", "4821", "maple"])).toEqual([]);
});

test("redaction time grows about linearly with learned people", () => {
  const cost = (people: number): number => {
    const redactor = names();
    const start = performance.now();
    for (let i = 0; i < people; i += 1) {
      const tag = [...String(i)].map((d) => String.fromCharCode(97 + Number(d))).join("");
      redactor.value({ name: `Kwame${tag} Mensah${tag}`, email: at(`u${i}`), note: "Trail Mix ".repeat(5) });
      redactor.text(`Hi Kwame${tag}, your order of Trail Mix shipped`);
    }
    return performance.now() - start;
  };
  const small = cost(200);
  expect(cost(800)).toBeLessThan(Math.max(small, 50) * 12);
});

test("people keys, postcodes, national phones, codes and European addresses", () => {
  const out = shown({
    visitor_name: "Hana Sato",
    applicantName: "Omar Haddad",
    receiverName: "Lena Vogel",
    guardian: "Paul Nguyen",
    physician: "Ines Ruiz",
    holderName: "Kai Moana",
    billingName: "Rosa Diaz",
    postal_code: "98101",
    parts: { num: "3168", street: "Calloway Street" },
    ssn: "123 45 6789",
    card: 4111111111111111
  });
  const planted = ["Hana", "Haddad", "Vogel", "Nguyen", "Ruiz", "Moana", "Diaz", "98101", "3168", "6789", "4111"];
  expect(survivors(out, planted)).toEqual([]);
  const free = shown([
    "JP 03-6874-9364",
    "DE 030 40967794",
    "NL 06-97950396",
    "FR 06 24 27 60 56",
    "AU (02) 6157 0683",
    "BR (11) 91234-5678",
    "Your verification code is:\n\n482913",
    "<p>Your sign-in code</p><h1>739102</h1>",
    "Your code: 48-29-13",
    "SSN 123 45 6789 on file",
    "Lindellstra\u00dfe 23, 10372 Berlin",
    "12 Rue de Rivoli",
    "Calle Mayor 5, 28013 Madrid",
    "leave at 3168-49 Calloway Court, Portland, OR 84112",
    `postgres://admin:hunter2pass${"@"}db.internal.example:5432/app`
  ]);
  const words = ["6874", "40967794", "97950396", "27 60", "6157", "91234", "482913", "739102", "48-29"];
  expect(survivors(free, [...words, "6789", "Lindell", "Rivoli", "Mayor", "3168", "Calloway", "hunter2"])).toEqual([]);
  const kept = [
    "HTTP 429 too many requests",
    "order 112-4829137-5530615 total $23.45 at 10:30",
    "charge ch_3N8fK2LkdIwHu7ix0abc1234",
    "event 7k2f9d0a1b3c5e6g8h0j2l4n6p",
    { product_name: "Oat Milk", brand_name: "Trader Joe", city_name: "Seattle", count: 1234567890123456 }
  ];
  expect(shown(kept)).toBe(JSON.stringify(kept));
  const same = names();
  const forms = ["+1 206 555 0143", "(206) 555-0143", "206.555.0143"].map((phone) => same.text(phone));
  expect(new Set(forms).size).toBe(1);
  const learned = new Redactor({ names: ["Jos\u00e9 Whitfield"] }).text("jos\u00e9 whitfield, J. Whitfield and Jose\u0301 called");
  expect(learned.toLowerCase()).not.toContain("whitfield");
  expect(learned.toLowerCase()).not.toContain("jos");
  expect(learned.match(/<name-/g)).toHaveLength(5);
  const query = new Redactor({ names: ["Dana Whitfield"] }).text("https://crm.example/search?q=Dana+Whitfield&page=2");
  expect(query).not.toContain("Dana");
  expect(query).toContain("page=2");
});

test("other scripts, foreign code words, bank and travel ids", () => {
  const people = [
    "\u015eebnem \u017dilinskas",
    "\u0141ukasz Wr\u00f3bel",
    "\u0110or\u0111e \u010coli\u0107",
    "\u0418\u0432\u0430\u043d \u041f\u0435\u0442\u0440\u043e\u0432"
  ];
  for (const person of people) {
    expect(survivors(shown({ customer: { name: person, email: at("p") } }), person.split(" "))).toEqual([]);
  }
  const out = shown([
    `We sent a verification code to ${at("dana")}. Code: 482913`,
    `OTP sent to ${at("dana.w")} is 771204`,
    "Ihr Best\u00e4tigungscode lautet 131261",
    "482913 est votre code de v\u00e9rification",
    "Tu c\u00f3digo de Instagram es 482 913",
    "\u8a8d\u8a3c\u30b3\u30fc\u30c9: 482913",
    "Your 2FA token: 482913",
    "Your login code: K7Q-2MX",
    "7-9-7 Shimo-Ochiai, Shinjuku-ku, Tokyo 161-0033",
    "ul. Marsza\u0142kowska 84, 00-514 Warszawa",
    "221B Baker Street, London NW1 6XE",
    "card at 12 Rua Augusta, S\u00e3o Paulo - SP, 01743-755 today",
    "card 4111111111111111 exp 12/27 cvv 123",
    "IBAN GB29 NWBK 6016 1331 9268 19",
    "routing number 021000021, account number 000123456789",
    "passport no. X12345678, DOB: 1990-04-12, born 12 April 1990",
    "NI number AB 12 34 56 C, SIN 046 454 286, call 8 (495) 123-45-67"
  ]);
  const words = ["482", "771204", "131261", "K7Q", "Ochiai", "0033", "Marsza", "Baker", "6XE", "Augusta", "01743"];
  const more = ["12/27", "cvv 123", "NWBK", "021000021", "000123456789", "X12345678", "1990", "AB 12", "046", "495"];
  expect(survivors(out, [...words, ...more])).toEqual([]);
  expect(shown({ exp: "11/29", note: "to 221B Baker Street, London NW1 6XE" })).not.toContain("6XE");
  expect(shown({ exp: "11/29" })).not.toContain("11/29");
  const kept = ["HTTP 429", "token count: 1532", "error code E1-234", "account status: active", "Gate B12. Room 4821."];
  expect(shown(kept)).toBe(JSON.stringify(kept));
  const listed = shown("hi Siobh\u00e1n \u00d3 Briain", ["Siobh\u00e1n \u00d3 Briain"]);
  expect(survivors(listed, ["Briain", "\u00d3"])).toEqual([]);
  const label = names().label(`ok per log: Ana Lima (${at("siobhan.lefevre", "uni-example.ac.uk")}, (11) 90505-5684)`);
  expect(survivors(label, ["siobhan", "90505"])).toEqual([]);
});

test("env passwords, lowercase names and numbered streets", () => {
  const out = shown([
    "Customer SSN: 123456789 on file",
    "social security number 123456789",
    '{"username": "dwhit", "password": "hunter2!x"}',
    "DB_PASSWORD=Sup3rS3cret! APP_ENV=prod",
    "leave it at 1200 ne 45th st apt 3"
  ]);
  expect(survivors(out, ["123456789", "hunter2", "Sup3rS3cret", "45th"])).toEqual([]);
  expect(out).toContain("on file");
  expect(out).toContain("APP_ENV=prod");
  const record = shown({
    default_address: { address1: "9 Sunset Dr", city: "Austin" },
    billing: { line1: "3 Birch Pl" },
    street1: "8 Cedar Cir",
    first_name: "dana",
    last_name: "whitfield",
    owner: { full_name: "dana whitfield" },
    email: at("dw")
  });
  expect(survivors(record, ["Sunset", "Birch", "Cedar", "dana", "whitfield"])).toEqual([]);
  expect(survivors(names().label("refund for Nguy\u1ec5n Th\u1ecb Lan 8"), ["Nguy", "Lan"])).toEqual([]);
  const kept = { note: "Your order 4829137765 has shipped", user: "bot", next: "?page=2&per_page=50" };
  expect(shown(kept)).toBe(JSON.stringify(kept));
});

test("staff keys, spoken passwords, account text and CJK names", () => {
  const out = shown({
    provider: "Priya Raman",
    approved_by: "Tom Lee",
    assigned_to: "Ana Ruiz",
    bank_account: "000123456789",
    routing_number: "021000021",
    note: "See Priya Raman at 9:30."
  });
  expect(survivors(out, ["Priya", "Raman", "Lee", "Ruiz", "000123456789", "021000021"])).toEqual([]);
  const free = shown([
    "pw: Hunter22!",
    "password was set to Tr0ub4dor&3",
    "password Bluebird77",
    "sent to account 000123456789 today",
    "Driver's license WDL12345678",
    "DL# D1234567",
    "call me at 555-0143",
    "Lockbox combo 3916",
    "221B Baker Street, London NW1 6XE"
  ]);
  const planted = ["Hunter22", "Tr0ub4dor", "Bluebird77", "000123456789", "WDL1", "D1234567", "0143", "3916", "6XE"];
  expect(survivors(free, planted)).toEqual([]);
  expect(free).toContain("London");
  const kept = ["password reset link sent", "SMS SM2843878627 sent", "zip 98105 is fine. Verification code is"];
  expect(shown(kept)).toBe(JSON.stringify(kept));
  const titled = shown({ doctor: "Dr. Priya Raman", note: "Dr. Lee will call" });
  expect(titled).toContain("Dr. Lee");
  expect(titled).not.toContain("Priya");
  expect(shown({ customer: "李伟", note: "李伟先生" })).not.toContain("李伟");
});

test("travel documents, loyalty numbers and supplier secrets", () => {
  const out = shown({
    supervisor: "Ngozi Okafor",
    reports_to: "Bjorn Halvorsen",
    approver: "Giulia Rossi",
    candidate: "Ayse Demir",
    worker: { forename: "Liam", surname: "Byrne" },
    pax: [{ first: "Chloe", last: "Dubois" }],
    booker: "Rahul Mehta",
    pnr_name: "MEHTA/RAHUL MR",
    passengers: [{ born_on: "1987-04-12", identity_documents: [{ unique_identifier: "TK1234567" }] }],
    travelers: [{ documents: [{ documentType: "PASSPORT", number: "TR8834512" }] }],
    loyalty: { airline: "AS 88412077", hotel: "490678681" },
    known_traveler_number: "TT4481517",
    direct_deposit: { acct: "000987654321" },
    gds_credentials: { user: "skylark", pass: "Gd5Pass!" },
    aadhaar: "2345 6789 0123",
    cpf: "123.456.789-09"
  });
  const planted = ["Ngozi", "Okafor", "Halvorsen", "Rossi", "Demir", "Liam", "Chloe", "Dubois", "Rahul", "MEHTA"];
  planted.push("1987-04-12", "TK1234567", "TR8834512", "88412077", "490678681", "TT4481517", "000987654321");
  planted.push("Gd5Pass", "2345 6789", "123.456.789");
  expect(survivors(out, planted)).toEqual([]);
  const free = shown([
    "SSR DOCS NH HK1 P/JPN/TR8834512/JPN/11MAR82/M/01JAN30/WATANABE/KENJI",
    `amadeus client_secret=${"Vq9ZrT4m"}${"Wx8KpL2n"}`,
    "Deliver to 77 Kingsway, Hove BN3 2WN",
    "Flat 302, Sai Residency, 14th Cross, Indiranagar, Bengaluru 560038",
    "Diners 36227206271667 exp 09/28",
    "call 98765 43210",
    "Known traveler number TT4481517"
  ]);
  const words = ["TR8834512", "11MAR82", "WATANABE", "Vq9ZrT4m", "Kingsway", "BN3 2WN", "560038", "3622720"];
  expect(survivors(free, [...words, "98765", "TT4481517"])).toEqual([]);
  const kept = ["Your Alaska confirmation code is KXM42P. Your record locator: ABC123.", "Hotel in Singapore 238824. Office in Tinley Park 60477."];
  expect(shown(kept)).toBe(JSON.stringify(kept));
  const ids = { employee: "E-49850", customer: "CUST-4471" };
  expect(shown(ids)).toBe(JSON.stringify(ids));
});
