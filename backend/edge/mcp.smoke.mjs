import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { Client, StreamableHTTPClientTransport, auth } from "@modelcontextprotocol/client";
import { Client as Legacy } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as LegacyTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

async function seed(db) {
  const session = randomBytes(32).toString("hex");
  const other = randomBytes(32).toString("hex");
  const mobile = randomBytes(32).toString("hex");
  const hash = (s) => createHash("sha256").update(s).digest("hex");
  await db.batch([
    db.prepare(
      "INSERT INTO users(id,email,emailVerifiedAt) VALUES ('me','me@test',1),('other','other@test',1)",
    ),
    db
      .prepare(
        "INSERT INTO login_sessions VALUES(?,'me',unixepoch()+900,0),(?,'other',unixepoch()+900,0),(?,'me',unixepoch()+900,0)",
      )
      .bind(hash(session), hash(other), hash("mobile:" + mobile)),
    db.prepare(
      "INSERT INTO accounts(id,userId,name,type) VALUES ('bank','me','Bank','BANK'),('card','me','Card','CARD'),('private','other','Private','BANK')",
    ),
    db.prepare("INSERT INTO categories(id,name) VALUES ('food','Food'),('travel','Travel')"),
    db.prepare(`INSERT INTO transactions(id,userId,date,description,amount,type,paymentMode,source,hash,kind,accountId,counterId,categoryId,isSplit,linkedId) VALUES
      ('meal','me','2026-01-01','Dinner',60000,'DEBIT','UPI','MANUAL','a','EXPENSE','bank',NULL,'food',0,NULL),
      ('paid','me','2026-01-02','Payment received',10000,'CREDIT','UPI','MANUAL','b','SETTLEMENT','bank',NULL,NULL,0,NULL),
      ('secret','other','2026-01-01','Secret dinner',70000,'DEBIT','UPI','MANUAL','a','EXPENSE','private',NULL,'food',0,NULL),
      ('trip','me','2026-02-01','Train',90001,'DEBIT','CARD','MANUAL','c','EXPENSE','card',NULL,NULL,1,NULL),
      ('refund','me','2026-02-02','Train refund',10001,'CREDIT','CARD','MANUAL','d','REFUND','card',NULL,'travel',0,'trip'),
      ('transfer','me','2026-02-03','Card bill',80000,'DEBIT','UPI','MANUAL','e','TRANSFER','bank','card',NULL,0,NULL)`),
    db.prepare(
      "INSERT INTO transaction_splits VALUES('s1','trip','travel',70001),('s2','trip','food',20000)",
    ),
    db.prepare("INSERT INTO claims VALUES('share','meal','Private name',30000)"),
    db.prepare("INSERT INTO settlements VALUES('paid','share',10000)"),
  ]);
  return { session, other, mobile };
}

export async function checkMcp({ mf, db, origin }) {
  const { session, other, mobile } = await seed(db);
  const serverUrl = new URL(origin + "/mcp");
  const redirectUrl = "https://chat.example.org/callback";
  const clientInfo = { name: "Test chat", version: "1" };
  const seen = [];
  const fetchFn = async (url, init = {}) => {
    const req = new Request(url, init);
    assert.equal(new URL(req.url).origin, origin);
    const body = req.body ? await req.text() : undefined;
    if (body && req.url === serverUrl.href)
      seen.push([JSON.parse(body).method, req.headers.get("mcp-protocol-version")]);
    const res = await mf.dispatchFetch(req.url, {
      method: req.method,
      headers: Object.fromEntries(req.headers),
      body,
      redirect: "manual",
    });
    assert.equal(res.headers.get("mcp-session-id"), null);
    return new Response(res.body ? await res.arrayBuffer() : null, {
      status: res.status,
      headers: Object.fromEntries(res.headers),
    });
  };
  const api = (path, body, owner = session, method = body ? "POST" : "GET", site = origin) =>
    fetchFn(origin + "/api/" + path, {
      method,
      headers: {
        origin: site,
        "content-type": "application/json",
        cookie: "__Host-expense_session=" + owner,
      },
      body: body && JSON.stringify(body),
    });
  const probe = (token) => fetchFn(serverUrl, { headers: { authorization: "Bearer " + token } });
  const unauthorized = await fetchFn(serverUrl, { headers: { cookie: "__Host-expense_session=" + session } });
  assert.equal(unauthorized.status, 401);
  assert.match(unauthorized.headers.get("www-authenticate"), /oauth-protected-resource\/mcp/);
  for (const value of [mobile, session]) assert.equal((await probe(value)).status, 401);
  const registered = {};
  const provider = {
    redirectUrl,
    clientMetadata: {
      client_name: clientInfo.name,
      redirect_uris: [redirectUrl],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
    },
    state: () => "round-trip",
    clientInformation: () => registered.client,
    saveClientInformation: (c) => {
      registered.client = c;
    },
    tokens: () => registered.tokens,
    saveTokens: (t) => {
      registered.tokens = t;
    },
    codeVerifier: () => registered.verifier,
    saveCodeVerifier: (v) => {
      registered.verifier = v;
    },
    redirectToAuthorization: (url) => {
      registered.authorize = url;
    },
    discoveryState: () => registered.discovery,
    saveDiscoveryState: (d) => {
      registered.discovery = d;
    },
  };
  const options = { serverUrl, fetchFn };
  const register = (metadata) =>
    fetchFn(origin + "/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(metadata),
    });
  assert.equal((await register({ redirect_uris: ["http://chat.example.org/callback"] })).status, 400);
  assert.equal(await auth(provider, options), "REDIRECT");
  const redirect = await fetchFn(registered.authorize);
  assert.equal(redirect.status, 302);
  const consentUrl = new URL(redirect.headers.get("location"));
  assert.equal(consentUrl.pathname, "/connect");
  const request = consentUrl.hash.slice(1);
  const decide = (decision, data = request) =>
    api("connected-apps/consent", { decision, request: data, owner: "me" });
  assert.equal((await decide("preview")).status, 200);
  assert.equal((await decide("allow", request + "&response_type=code")).status, 400);
  for (const [field, value] of Object.entries({
    redirect_uri: "https://another.example/callback",
    code_challenge_method: "plain",
    resource: origin + "/api",
    scope: "spending:write",
  })) {
    const bad = new URLSearchParams(request);
    bad.set(field, value);
    assert.equal((await decide("allow", bad.toString())).status, 400);
  }
  const approval = { request, owner: "me", decision: "allow" };
  assert.equal((await api("connected-apps/consent", approval, other)).status, 403);
  assert.equal(
    (await api("connected-apps/consent", approval, session, "POST", "https://bad.example")).status,
    403,
  );
  assert.equal((await api("connected-apps/consent", approval, "")).status, 401);
  const callback = async (decision) => new URL((await (await decide(decision)).json()).redirect).searchParams;
  const denied = await callback("deny");
  assert.equal(denied.get("error"), "access_denied");
  const list = async (owner = session) => (await api("connected-apps", undefined, owner)).json();
  assert.deepEqual(await list(), []);
  const code = await callback("allow");
  assert.equal(code.get("state"), "round-trip");
  const token = (fields) =>
    fetchFn(origin + "/oauth/token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: registered.client.client_id,
        resource: serverUrl.href,
        ...fields,
      }),
    });
  const redeem = {
    grant_type: "authorization_code",
    code: code.get("code"),
    redirect_uri: redirectUrl,
    code_verifier: registered.verifier,
  };
  assert.equal((await token({ ...redeem, code_verifier: "x".repeat(43) })).status, 400);
  assert.equal((await token({ ...redeem, resource: origin + "/api" })).status, 400);
  assert.equal((await token({ ...redeem, client_id: crypto.randomUUID() })).status, 400);
  assert.equal((await token({ ...redeem, redirect_uri: redirectUrl + "/other" })).status, 400);
  assert.equal(
    await auth(provider, { ...options, authorizationCode: code.get("code"), iss: code.get("iss") }),
    "AUTHORIZED",
  );
  const bearer = registered.tokens.access_token;
  assert.equal(registered.tokens.scope, "spending:read");
  assert.ok(registered.tokens.refresh_token);
  assert.equal(
    (
      await fetchFn(origin + "/api/transactions", {
        headers: { authorization: "Bearer " + bearer, "x-expense-client": "android" },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await fetchFn(origin + "/api/connected-apps", {
        headers: { authorization: "Bearer " + mobile, "x-expense-client": "android" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await fetchFn(serverUrl, {
        headers: { authorization: "Bearer " + bearer, origin: "https://bad.example" },
      })
    ).status,
    403,
  );
  const transportOptions = {
    fetch: fetchFn,
    requestInit: { headers: { authorization: "Bearer " + bearer } },
  };
  const modern = new Client(clientInfo, { versionNegotiation: { mode: "auto" } });
  const legacy = new Legacy(clientInfo);
  const january = { startDate: "2026-01-01", endDate: "2026-01-02" };
  const february = { startDate: "2026-02-01", endDate: "2026-02-28" };
  try {
    await modern.connect(new StreamableHTTPClientTransport(serverUrl, transportOptions));
    assert.ok((await modern.discover()).supportedVersions.includes("2026-07-28"));
    await legacy.connect(new LegacyTransport(serverUrl, transportOptions));
    for (const client of [modern, legacy]) {
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map((t) => t.name).sort(), ["find_payments", "summarize_spending"]);
      assert.ok(tools.every((t) => t.annotations.readOnlyHint));
      const result = await client.callTool({ name: "summarize_spending", arguments: january });
      assert.ok(!result.isError, JSON.stringify(result));
      const dinner = result.structuredContent;
      assert.equal(dinner.personalPaise, 30000);
      assert.equal(dinner.grossPaidPaise, 60000);
      assert.equal(dinner.repaymentsReceivedPaise, 10000);
      assert.equal(dinner.outstandingReceivableNowPaise, 20000);
      assert.equal(dinner.bankChangePaise, -50000);
    }
    assert.ok(seen.some(([method, v]) => method === "server/discover" && v === "2026-07-28"));
    for (const v of ["2026-07-28", "2025-11-25"])
      assert.ok(seen.some(([m, version]) => m === "tools/call" && version === v));
    const query = (name, args) => modern.callTool({ name, arguments: args });
    for (const [name, changes] of [
      ["find_payments", { accountId: "private" }],
      ["find_payments", { limit: 26 }],
      ["summarize_spending", { userId: "other" }],
      ["summarize_spending", { startDate: "2026-01-03" }],
      ["summarize_spending", { endDate: "2029-02-28" }],
      ["create_payment", { amount: 100 }],
    ]) {
      const refused = await query(name, { ...january, ...changes }).catch((error) => {
        assert.ok([-32602, -32601].includes(error.code), String(error));
        return { isError: true };
      });
      assert.ok(refused.isError, name);
    }
    const sum = async (args) => (await query("summarize_spending", args)).structuredContent;
    const trip = await sum(february);
    assert.equal(trip.grossPaidPaise, 90001);
    assert.equal(trip.grossRefundedPaise, 10001);
    assert.equal(trip.personalPaise, 80000);
    assert.equal(trip.bankChangePaise, -80000);
    assert.deepEqual(
      trip.categories.map((c) => [c.name, c.personalPaise]),
      [
        ["Travel", 60000],
        ["Food", 20000],
      ],
    );
    const travel = await (await api(trip.categories[0].activityUrl.slice(origin.length + 1))).json();
    assert.deepEqual(
      travel.transactions.map((t) => t.id),
      ["refund", "trip"],
    );
    const refunds = (await query("find_payments", { ...february, merchant: "refund" })).structuredContent;
    assert.equal(refunds.payments[0].personalPaise, -10001);
    assert.equal(refunds.payments[0].grossPaise, 10001);
    assert.equal((await sum({ ...february, accountName: "Card" })).bankChangePaise, 0);
    assert.equal((await sum({ ...february, accountId: "bank" })).personalPaise, 0);
    const result = (await query("find_payments", { ...january, merchant: "DINNER" })).structuredContent;
    assert.equal(result.payments.length, 1);
    assert.equal(result.payments[0].personalPaise, 30000);
    assert.equal(result.payments[0].grossPaise, 60000);
    assert.doesNotMatch(JSON.stringify(result), /Private name|Secret dinner|reference|hash|userId/);
    for (const url of [result.activityUrl, result.payments[0].activityUrl]) {
      const data = await (await api(url.slice(origin.length + 1))).json();
      assert.deepEqual(
        data.transactions.map((t) => t.id),
        ["meal"],
      );
    }
    const page = (await query("find_payments", { ...february, limit: 1 })).structuredContent;
    assert.equal(page.hasMore, true);
    assert.equal(page.payments.length, 1);
    assert.equal(page.payments[0].personalPaise, 0);
    const [app] = await list();
    assert.equal(app.lastTool, "find_payments");
    assert.ok(app.lastUsedAt);
    assert.doesNotMatch(JSON.stringify(app), /Dinner|amount|Hash|access_token|refresh_token/);
    assert.deepEqual(await list(other), []);
    const disconnect = (owner) => api("connected-apps/" + app.id, undefined, owner, "DELETE");
    await disconnect(other);
    assert.equal((await list()).length, 1);
    const connectAgain = async () => {
      const response = await token({ ...redeem, code: (await callback("allow")).get("code") });
      assert.equal(response.status, 200);
      return response.json();
    };
    const second = await connectAgain();
    assert.equal((await disconnect(session)).status, 204);
    assert.equal((await probe(bearer)).status, 401);
    await assert.rejects(query("find_payments", january), { status: 401 });
    assert.equal(
      (await token({ grant_type: "refresh_token", refresh_token: registered.tokens.refresh_token })).status,
      400,
    );
    assert.equal((await list()).length, 1);
    assert.equal((await probe(second.access_token)).status, 405);
    await db.prepare("UPDATE mcp_grants SET accessExpiresAt=unixepoch()-1").run();
    assert.equal((await probe(second.access_token)).status, 401);
    registered.tokens = { ...second, issuer: origin };
    assert.equal(await auth(provider, options), "AUTHORIZED");
    assert.notEqual(registered.tokens.refresh_token, second.refresh_token);
    assert.equal((await probe(registered.tokens.access_token)).status, 405);
    assert.equal(
      (await token({ grant_type: "refresh_token", refresh_token: second.refresh_token })).status,
      400,
    );
    assert.equal((await probe(registered.tokens.access_token)).status, 401);
    const expired = await connectAgain();
    await db.prepare("UPDATE mcp_grants SET expiresAt=unixepoch()-1").run();
    assert.equal((await probe(expired.access_token)).status, 401);
    assert.equal(
      (await token({ grant_type: "refresh_token", refresh_token: expired.refresh_token })).status,
      400,
    );
    const revoked = await connectAgain();
    assert.equal(
      (
        await fetchFn(origin + "/oauth/revoke", {
          method: "POST",
          body: new URLSearchParams({ token: revoked.refresh_token, client_id: registered.client.client_id }),
        })
      ).status,
      200,
    );
    assert.equal((await probe(revoked.access_token)).status, 401);
    const replay = { ...redeem, code: (await callback("allow")).get("code") };
    delete replay.redirect_uri;
    const issued = await token(replay);
    assert.equal(issued.status, 200);
    const credentials = await issued.json();
    assert.equal((await token(replay)).status, 400);
    assert.equal((await probe(credentials.access_token)).status, 401);
    const stale = await callback("allow");
    await db.prepare("UPDATE mcp_grants SET expiresAt=unixepoch()-1 WHERE accessHash IS NULL").run();
    assert.equal((await token({ ...redeem, code: stale.get("code") })).status, 400);
    assert.deepEqual(await list(), []);
    // A client requesting only the code grant must never receive a refresh token.
    const short = await (await register({ redirect_uris: [redirectUrl] })).json();
    const params = new URLSearchParams(request);
    params.set("client_id", short.client_id);
    const preview = await (await decide("preview", params.toString())).json();
    assert.equal(preview.seconds, 3600);
    const consent = await (await decide("allow", params.toString())).json();
    const shortCode = new URL(consent.redirect).searchParams.get("code");
    const response = await token({ ...redeem, client_id: short.client_id, code: shortCode });
    assert.equal(response.status, 200);
    const shortGrant = await response.json();
    assert.equal(shortGrant.refresh_token, undefined);
    assert.equal(shortGrant.expires_in, 3600);
    await db.batch([
      db.prepare("INSERT INTO user_credentials(userId,username,passwordHash) VALUES('me','fixture','stub')"),
      db.prepare("UPDATE user_credentials SET revision=revision+1 WHERE userId='me'"),
    ]);
    assert.equal((await probe(shortGrant.access_token)).status, 401);
    assert.equal(await db.prepare("SELECT count(*) n FROM transactions").first("n"), 6);
  } finally {
    await Promise.all([modern.close(), legacy.close()]);
  }
}
