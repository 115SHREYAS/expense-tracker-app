import { checkDashboard } from "./dashboard.smoke.mjs";
import { TasksClientExtension } from "@modelcontextprotocol/client/ext/tasks";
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
  const token = (fields, network = "192.0.2.1") =>
    fetchFn(origin + "/oauth/token", {
      headers: { "cf-connecting-ip": network },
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
    await db.batch([
      db.prepare(
        "INSERT INTO budgets(id,userId,categoryId,amount,month,year) VALUES ('budget','me','food',60000,1,2026)",
      ),
      db.prepare(
        "INSERT INTO bank_ranges VALUES ('statement','bank','SBI','2026-01-01','2026-01-02',80000,30100)",
      ),
      db.prepare("INSERT INTO schedules VALUES ('plan','me','Internet',99900,date('now','+330 minutes'),12)"),
    ]);
    for (const client of [modern, legacy]) {
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map((t) => t.name).sort(), [
        "analyze_spending",
        "find_payments",
        "request_draft_access",
        "spending_dashboard",
        "summarize_spending",
      ]);
      assert.ok(tools.every((t) => t.annotations.readOnlyHint));
      const uri = tools.find((t) => t.name === "spending_dashboard")._meta.ui.resourceUri;
      const resource = (await client.readResource({ uri })).contents[0];
      assert.equal(resource.mimeType, "text/html;profile=mcp-app");
      assert.match(resource.text, /ui\/initialize/);
      const report = await client.callTool({
        name: "spending_dashboard",
        arguments: { ...january, categoryId: "food" },
      });
      assert.ok(!report.isError, JSON.stringify(report));
      if (client === modern) await checkDashboard(resource.text, report, client);
      const data = report.structuredContent;
      assert.equal(data.payments[0].allocatedPaise, 30000);
      assert.equal(data.changes[0].deltaPaise, 30000);
      assert.equal(data.shares[0].remainingPaise, 20000);
      assert.equal(data.prior.startDate, "2025-12-30");
      assert.equal(data.budgets[0].projectedPaise, 465000);
      assert.equal(data.reconciliation[0].gapPaise, 100);
      assert.equal(data.upcoming[0].name, "Internet");
      assert.doesNotMatch(JSON.stringify(data), /Private|Secret dinner/);
      assert.equal((await (await api("insights", january)).json()).current.personalPaise, 30000);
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
      ["summarize_spending", { cycle: "current" }],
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
    assert.equal(travel.totals.personalPaise, 60000);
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
    assert.equal(page.totals.personalPaise, trip.personalPaise);
    assert.deepEqual(
      page.totals,
      (await (await api(page.activityUrl.slice(origin.length + 1))).json()).totals,
    );
    assert.equal(result.totals.grossPaise, 60000);
    assert.equal(result.totals.personalPaise, 30000);
    assert.equal(refunds.totals.personalPaise, -10001);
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
    await db.prepare("UPDATE users SET startDay=25 WHERE id='me'").run();
    const previous = await sum({ cycle: "previous" });
    assert.equal(previous.startDate.slice(-2), "25");
    assert.equal(previous.endDate.slice(-2), "24");
    const cycleSearch = (await query("find_payments", { cycle: "previous" })).structuredContent;
    assert.equal(cycleSearch.startDate, previous.startDate);
    const selected = (await query("spending_dashboard", january)).structuredContent;
    assert.equal(selected.current.startDate, january.startDate);
    assert.equal(selected.budgetCycle.startDate, "2025-12-25");
    assert.equal(selected.budgetCycle.endDate, "2026-01-24");
    assert.equal(selected.budgets.length, 0);
    const clipped = await query("analyze_spending", {
      startDate: january.startDate,
      endDate: february.endDate,
    });
    assert.deepEqual(
      clipped.structuredContent.monthly.map((m) => [m.month, m.startDate, m.endDate, m.personalPaise]),
      [
        ["2025-12", "2026-01-01", "2026-01-24", 30000],
        ["2026-01", "2026-01-25", "2026-02-24", 80000],
      ],
    );
    await db.prepare("UPDATE users SET startDay=1 WHERE id='me'").run();
    const second = await connectAgain();
    const annual = { startDate: "2026-01-01", endDate: "2026-12-31" };
    const analysis = { name: "analyze_spending", arguments: annual };
    const inline = await legacy.callTool(analysis);
    assert.deepEqual(
      inline.structuredContent.monthly.map((m) => m.personalPaise),
      [30000, 80000],
    );
    const runner = async (access_token) => {
      const tasks = new TasksClientExtension();
      const client = new Client(clientInfo, { versionNegotiation: { mode: "auto" }, extensions: [tasks] });
      await client.connect(
        new StreamableHTTPClientTransport(serverUrl, {
          fetch: fetchFn,
          requestInit: { headers: { authorization: "Bearer " + access_token } },
        }),
      );
      assert.ok((await client.discover()).capabilities.extensions["io.modelcontextprotocol/tasks"]);
      return { tasks, client };
    };
    const a = await runner(bearer),
      b = await runner(second.access_token);
    const enqueue = async () => {
      const response = await a.tasks.callTool(analysis);
      assert.equal(response.kind, "task", JSON.stringify(response));
      return response.task.taskId;
    };
    const job = await enqueue(),
      stop = await enqueue();
    const foreign = await api("connected-apps/consent", { ...approval, owner: "other" }, other);
    const foreignCode = new URL((await foreign.json()).redirect).searchParams.get("code");
    const foreignToken = await (await token({ ...redeem, code: foreignCode }, "192.0.2.3")).json();
    const stranger = await runner(foreignToken.access_token);
    await assert.rejects(stranger.tasks.get(job), { code: -32602 });
    await assert.rejects(stranger.tasks.cancel(job), { code: -32602 });
    await stranger.client.close();
    await api("connected-apps/" + (await list(other))[0].id, undefined, other, "DELETE");
    assert.equal((await a.tasks.get(job)).status, "working");
    await assert.rejects(b.tasks.get(job), { code: -32602 });
    await assert.rejects(b.tasks.cancel(job), { code: -32602 });
    await a.tasks.cancel(stop);
    assert.equal((await a.tasks.get(stop)).status, "cancelled");
    const worker = await mf.getWorker();
    const tick = async (now = Date.now()) => {
      const r = await worker.scheduled({ scheduledTime: now, cron: "* * * * *" });
      assert.equal(r.outcome, "ok");
    };
    const prefs = {
      grantId: app.id,
      owner: "me",
      weekly: true,
      unusual: true,
      reminders: true,
      hour: 0,
      lead: 3,
    };
    const reports = "connected-apps/reports";
    assert.equal((await api(reports, { ...prefs, owner: "other" }, other)).status, 403);
    assert.equal((await api(reports, prefs)).status, 204);
    const inbox = async (cookie = session) => await (await api(reports, undefined, cookie)).json();
    assert.equal((await inbox()).inbox.length, 0);
    await tick();
    const done = await a.tasks.get(job);
    assert.equal(done.status, "completed", JSON.stringify(done));
    assert.equal(done.result.structuredContent.current.personalPaise, 110000);
    assert.equal((await a.tasks.get(stop)).status, "cancelled");
    assert.equal((await inbox()).inbox.length, 2);
    assert.equal((await inbox(other)).inbox.length, 0);
    await db.prepare("UPDATE mcp_preferences SET available=0").run();
    await tick();
    assert.equal((await inbox()).inbox.length, 2);
    assert.equal(
      (await api(reports, { ...prefs, weekly: false, unusual: false, reminders: false })).status,
      204,
    );
    assert.equal((await inbox()).preferences, null);
    assert.equal((await api(reports, prefs)).status, 204);
    const failed = await enqueue();
    await db.prepare("UPDATE mcp_jobs SET input='broken' WHERE id=?").bind(failed).run();
    await tick();
    assert.equal((await a.tasks.get(failed)).status, "working");
    await tick(Date.now() + 120000);
    await tick(Date.now() + 300000);
    assert.equal((await a.tasks.get(failed)).status, "failed");
    const recovered = await enqueue();
    await db
      .prepare("UPDATE mcp_jobs SET lease='crashed',attempts=1,available=0 WHERE id=?")
      .bind(recovered)
      .run();
    await tick();
    assert.equal((await a.tasks.get(recovered)).status, "completed");
    await Promise.all([a.client.close(), b.client.close()]);
    await assert.rejects(
      query("request_draft_access", { permission: "splits" }),
      /Insufficient scope.*spending:read expenses:create splits:create/,
    );
    const permissions = "spending:read expenses:create splits:create recurring:create";
    const upgrade = new URLSearchParams(request);
    upgrade.set("scope", permissions);
    assert.equal(
      (await api("connected-apps/" + app.id + "/permissions", { owner: "me", scope: permissions })).status,
      403,
    );
    assert.equal(
      (await api("connected-apps/consent", { ...approval, allowScopes: permissions })).status,
      400,
    );
    const authorize = async (allowScopes = permissions) => {
      const response = await api("connected-apps/consent", {
        ...approval,
        request: upgrade.toString(),
        allowScopes,
      });
      assert.equal(response.status, 200);
      const code = new URL((await response.json()).redirect).searchParams.get("code");
      return (await token({ ...redeem, code }, "192.0.2.2")).json();
    };
    const write = await authorize();
    assert.equal(write.scope, permissions);
    assert.equal(registered.tokens.scope, "spending:read");
    const writer = new Client(clientInfo, {
      versionNegotiation: { mode: "auto" },
      capabilities: { elicitation: { form: {} } },
    });
    let rounds = 0;
    writer.setRequestHandler("elicitation/create", async () => {
      rounds++;
      return { action: "accept", content: { category1: "Food" } };
    });
    const oldWriter = new Legacy(clientInfo);
    const opts = {
      fetch: fetchFn,
      requestInit: { headers: { authorization: "Bearer " + write.access_token } },
    };
    await writer.connect(new StreamableHTTPClientTransport(serverUrl, opts));
    await oldWriter.connect(new LegacyTransport(serverUrl, opts));
    const propose = (items, requestId = crypto.randomUUID(), client = writer) =>
      client.callTool({ name: "draft_expenses", arguments: { requestId, items } });
    const bill = {
      kind: "expense",
      date: "2026-03-01",
      amountPaise: 60000,
      account: "Bank",
      description: "Kaveri",
      shares: [{ person: "R", amountPaise: 30000 }],
    };
    const plan = { kind: "monthly", description: "Rent", amountPaise: 12345, date: "2026-03-31", months: 6 };
    assert.equal(
      (await propose([bill], crypto.randomUUID(), oldWriter)).structuredContent.status,
      "needs_details",
    );
    const key = crypto.randomUUID();
    const first = await propose([bill, plan], key);
    assert.ok(!first.isError, JSON.stringify(first));
    assert.equal(rounds, 1);
    const draft = first.structuredContent;
    assert.equal(draft.items[0].personalPaise, 30000);
    const meal = { ...bill, category: "Food" };
    assert.equal((await propose([meal, plan], key)).structuredContent.actionId, draft.actionId);
    assert.ok((await propose([meal], key)).isError);
    assert.ok((await propose([meal, meal])).isError);
    assert.ok((await propose([{ ...meal, shares: [{ person: "P", amountPaise: 60001 }] }])).isError);
    const history = async (id, owner = session) =>
      (await (await api("connected-apps/actions?action=" + id, undefined, owner)).json()).find(
        (a) => a.id === id,
      );
    const action = await history(draft.actionId);
    assert.equal(await history(action.id, other), undefined);
    const decideAction = (a, decision = "approve", cookie = session) =>
      api("connected-apps/actions/" + a.id, { decision, owner: "me", fingerprint: a.fingerprint }, cookie);
    assert.equal((await decideAction(action, "approve", other)).status, 400);
    assert.equal((await decideAction({ ...action, fingerprint: "altered" })).status, 404);
    const count = () => db.prepare("SELECT count(*) n FROM transactions").first("n");
    assert.equal(await count(), 6);
    // Force a failure after queuing the first expense and shares. D1 must
    // roll back every ledger row, the receipt and the owner revision.
    await db
      .prepare(
        "CREATE TRIGGER fail_plan BEFORE INSERT ON schedules BEGIN SELECT RAISE(ABORT,'fresh_revision'); END",
      )
      .run();
    assert.equal((await decideAction(action)).status, 409);
    assert.equal(await count(), 6);
    assert.equal((await history(action.id)).state, "pending");
    await db.prepare("DROP TRIGGER fail_plan").run();
    const save = await decideAction(action);
    assert.equal(save.status, 200, await save.text());
    assert.equal((await decideAction(action)).status, 200);
    assert.equal(await count(), 7);
    assert.ok((await propose([meal])).isError);
    const review = (actionId, operation) =>
      writer.callTool({ name: "expense_action", arguments: { actionId, operation } });
    const previewUndo = (await review(action.id, "undo_review")).structuredContent;
    assert.equal(previewUndo.status, "posted");
    assert.equal(previewUndo.reviewUrl, draft.reviewUrl);
    assert.equal(await count(), 7);
    const undo = await decideAction(action, "undo");
    assert.equal(undo.status, 200, await undo.text());
    assert.equal((await decideAction(action, "undo")).status, 200);
    assert.equal(await count(), 6);
    assert.equal(await db.prepare("SELECT count(*) n FROM schedules").first("n"), 1);
    const make = async (items = [meal]) => history((await propose(items)).structuredContent.actionId);
    const cancelled = await make();
    assert.equal((await decideAction(cancelled, "cancel")).status, 200);
    assert.equal((await decideAction(cancelled)).status, 409);
    const fromChat = await make();
    assert.equal((await review(fromChat.id, "cancel")).structuredContent.status, "cancelled");
    assert.equal((await review(fromChat.id, "status")).structuredContent.status, "cancelled");
    assert.equal((await decideAction(fromChat)).status, 409);
    const staleDraft = await make();
    await db.prepare("UPDATE users SET version=version+1 WHERE id='me'").run();
    assert.equal((await decideAction(staleDraft)).status, 409);
    await db.prepare("UPDATE transactions SET reference='REF123456' WHERE id='meal'").run();
    const matched = await make([{ ...meal, reference: "REF123456" }, plan]);
    assert.ok(matched.proposal[0].match);
    assert.equal((await decideAction(matched)).status, 200);
    assert.equal((await decideAction(matched, "undo")).status, 200);
    assert.equal(await count(), 6);
    const timedOut = await make([meal, plan]);
    await db.prepare("UPDATE mcp_actions SET createdAt=unixepoch()-901 WHERE id=?").bind(timedOut.id).run();
    assert.equal((await decideAction(timedOut)).status, 409);
    assert.equal(await count(), 6);
    const changed = await make();
    assert.equal((await decideAction(changed)).status, 200);
    const created = (await history(changed.id)).receipt[0].id;
    await db
      .prepare(
        "INSERT INTO transactions(id,userId,date,description,amount,type,paymentMode,source,hash,kind,accountId,linkedId) VALUES('linked','me','2026-03-01','Refund',50,'CREDIT','BANK','MANUAL','linked','REFUND','bank',?)",
      )
      .bind(created)
      .run();
    assert.equal((await decideAction(changed, "undo")).status, 409);
    await db.prepare("DELETE FROM transactions WHERE id='linked'").run();
    await db.prepare("UPDATE accounts SET verifiedOn='2026-03-01' WHERE id='bank'").run();
    assert.equal((await decideAction(changed, "undo")).status, 409);
    await db.prepare("UPDATE accounts SET verifiedOn=NULL WHERE id='bank'").run();
    await db.prepare("UPDATE transactions SET revision=revision+1 WHERE id=?").bind(created).run();
    assert.equal((await decideAction(changed, "undo")).status, 409);
    await db.prepare("DELETE FROM transactions WHERE id=?").bind(created).run();
    const pending = await make();
    assert.equal(
      (
        await api("connected-apps/" + action.grantId + "/permissions", {
          owner: "me",
          scope: "spending:read recurring:create",
        })
      ).status,
      204,
    );
    assert.equal((await decideAction(pending)).status, 409);
    assert.ok((await propose([meal])).isError);
    const revokedDraft = await make([plan]);
    await api("connected-apps/" + action.grantId, undefined, session, "DELETE");
    assert.equal((await decideAction(revokedDraft)).status, 409);
    await Promise.all([writer.close(), oldWriter.close()]);
    assert.equal((await disconnect(session)).status, 204);
    assert.equal((await probe(bearer)).status, 401);
    assert.equal((await inbox()).preferences, null);
    assert.equal(await db.prepare("SELECT count(*) n FROM mcp_jobs").first("n"), 0);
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
