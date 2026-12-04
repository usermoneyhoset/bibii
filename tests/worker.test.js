import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";

import worker, { parseProducts } from "../src/index.js";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicKeyHex = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
const APP_ID = "123456789012345678";
const GUILD_ID = "234567890123456789";
const USER_ID = "345678901234567890";
const OTHER_USER_ID = "456789012345678901";
const PRODUCTS = [
  {
    name: "Spotify Premium 12m FA Acc",
    url: "https://shop.example.test/products/spotify-premium",
    price: "0.99 EUR",
    imageUrl: "https://cdn.example.test/spotify.png",
  },
  {
    name: "Game key",
    url: "https://shop.example.test/products/game-key",
    price: "4.50 EUR",
  },
];

function makeEnv(overrides = {}) {
  return {
    DISCORD_PUBLIC_KEY: publicKeyHex,
    ALLOWED_GUILD_ID: GUILD_ID,
    ALLOWED_USER_IDS: USER_ID,
    PRODUCTS_JSON: JSON.stringify(PRODUCTS),
    BRAND_NAME: "SXC | Restock",
    FOOTER_TEXT: "Manual restock announcement",
    EMBED_COLOR: "15073406",
    ...overrides,
  };
}

function signedRequest(interaction, options = {}) {
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000).toString();
  const body = options.body ?? JSON.stringify(interaction);
  const validSignature = sign(null, Buffer.from(timestamp + body), privateKey).toString("hex");
  const signature = options.invalidSignature
    ? `${validSignature[0] === "0" ? "1" : "0"}${validSignature.slice(1)}`
    : validSignature;
  return new Request("https://worker.example/interactions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature-timestamp": timestamp,
      "x-signature-ed25519": signature,
    },
    body,
  });
}

function commandInteraction(userId = USER_ID) {
  return {
    type: 2,
    application_id: APP_ID,
    guild_id: GUILD_ID,
    token: "slash_interaction_token",
    member: { user: { id: userId } },
    data: { name: "restock" },
  };
}

function componentInteraction(customId, userId = USER_ID, extra = {}) {
  return {
    type: 3,
    application_id: APP_ID,
    guild_id: GUILD_ID,
    token: "component_interaction_token",
    member: { user: { id: userId } },
    data: { custom_id: customId, component_type: 2 },
    ...extra,
  };
}

test("health endpoint is public and does not expose setup values", async () => {
  const response = await worker.fetch(new Request("https://worker.example/health"), {});
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    service: "Manual Restock Announcer",
  });
});

test("valid Discord PING is acknowledged after signature verification", async () => {
  const response = await worker.fetch(signedRequest({ type: 1 }), makeEnv());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { type: 1 });
});

test("invalid signatures and stale signed requests are rejected", async () => {
  const invalid = await worker.fetch(
    signedRequest({ type: 1 }, { invalidSignature: true }),
    makeEnv(),
  );
  assert.equal(invalid.status, 401);

  const stale = await worker.fetch(
    signedRequest({ type: 1 }, { timestamp: String(Math.floor(Date.now() / 1000) - 600) }),
    makeEnv(),
  );
  assert.equal(stale.status, 401);
});

test("/restock shows the manually configured catalog and private controls", async () => {
  const response = await worker.fetch(
    signedRequest(commandInteraction()),
    makeEnv(),
  );
  const payload = await response.json();
  assert.equal(payload.type, 4);
  assert.equal(payload.data.flags, 64);
  assert.equal(payload.data.embeds[0].title, "Restock announcements");
  assert.equal(payload.data.embeds[0].fields.length, 2);
  assert.match(payload.data.embeds[0].fields[0].value, /shop\.example\.test\/products\/spotify-premium/);
  assert.deepEqual(payload.data.allowed_mentions, { parse: [] });

  const rows = payload.data.components;
  assert.equal(rows[0].components[0].type, 3);
  assert.equal(rows[0].components[0].options.length, 2);
  assert.equal(rows[0].components[0].options[0].label, PRODUCTS[0].name);
  assert.equal(rows[1].components[0].disabled, true);
  assert.equal(rows[1].components[1].label, "Cancel");
});

test("only allowlisted users in the configured server can open the panel", async () => {
  const otherUser = await worker.fetch(
    signedRequest(commandInteraction(OTHER_USER_ID)),
    makeEnv(),
  );
  assert.match((await otherUser.json()).data.content, /not allowed/i);

  const otherGuild = await worker.fetch(
    signedRequest({
      ...commandInteraction(),
      guild_id: "567890123456789012",
    }),
    makeEnv(),
  );
  assert.match((await otherGuild.json()).data.content, /not allowed/i);
});

test("selecting a product updates the private panel and enables confirmation", async () => {
  const interaction = componentInteraction(`select:${USER_ID}`, USER_ID, {
    data: { custom_id: `select:${USER_ID}`, component_type: 3, values: ["0"] },
  });
  const response = await worker.fetch(signedRequest(interaction), makeEnv());
  const payload = await response.json();
  assert.equal(payload.type, 7);
  assert.match(payload.data.content, /Spotify Premium/);
  assert.equal(payload.data.embeds[0].image.url, PRODUCTS[0].imageUrl);
  assert.equal(payload.data.embeds[0].url, PRODUCTS[0].url);
  assert.equal(payload.data.components[1].components[0].disabled, false);
  assert.equal(
    payload.data.components[1].components[0].custom_id,
    `confirm:${USER_ID}:0`,
  );
});

test("cancel closes the private panel without posting an announcement", async () => {
  const response = await worker.fetch(
    signedRequest(componentInteraction(`cancel:${USER_ID}`)),
    makeEnv(),
  );
  const payload = await response.json();
  assert.equal(payload.type, 7);
  assert.equal(payload.data.content, "Restock announcement cancelled.");
  assert.deepEqual(payload.data.components, []);
});

test("another user cannot operate the private panel", async () => {
  const response = await worker.fetch(
    signedRequest(componentInteraction(`confirm:${USER_ID}:0`, OTHER_USER_ID)),
    makeEnv(),
  );
  const payload = await response.json();
  assert.equal(payload.data.flags, 64);
  assert.match(payload.data.content, /not available/i);
});

test("confirmation pings everyone and posts the configured direct product link", async () => {
  const pending = [];
  const ctx = { waitUntil: (promise) => pending.push(promise) };
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ url: String(input), init });
    return Response.json({ id: "announcement-message" });
  };
  try {
    const response = await worker.fetch(
      signedRequest(componentInteraction(`confirm:${USER_ID}:0`)),
      makeEnv(),
      ctx,
    );
    assert.deepEqual(await response.json(), { type: 6 });
    await Promise.all(pending);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /\/webhooks\/123456789012345678\/component_interaction_token\?wait=true$/);
  assert.equal(calls[0].init.method, "POST");
  const announcement = JSON.parse(calls[0].init.body);
  assert.match(announcement.content, /^@everyone/);
  assert.match(announcement.content, /shop\.example\.test\/products\/spotify-premium/);
  assert.deepEqual(announcement.allowed_mentions, { parse: ["everyone"] });
  assert.equal(announcement.embeds[0].url, PRODUCTS[0].url);
  assert.equal(announcement.embeds[0].image.url, PRODUCTS[0].imageUrl);
  assert.equal(calls[1].init.method, "PATCH");
  assert.match(calls[1].url, /\/messages\/@original$/);
  assert.deepEqual(JSON.parse(calls[1].init.body).components, []);
});

test("bad or excessive product configuration is rejected clearly", () => {
  assert.throws(() => parseProducts("not-json"), /valid JSON/);
  assert.throws(() => parseProducts("[]"), /at least one product/);
  assert.throws(
    () => parseProducts(JSON.stringify([{ name: "Bad link", url: "http://example.com" }])),
    /HTTPS URL/,
  );
  assert.throws(
    () => parseProducts(JSON.stringify(Array.from({ length: 26 }, (_, index) => ({
      name: `Product ${index + 1}`,
      url: `https://example.com/${index + 1}`,
    })))),
    /up to 25 products/,
  );
});

test("invalid product setup returns a private setup message", async () => {
  const response = await worker.fetch(
    signedRequest(commandInteraction()),
    makeEnv({ PRODUCTS_JSON: "[]" }),
  );
  const payload = await response.json();
  assert.equal(payload.data.flags, 64);
  assert.match(payload.data.content, /not configured/i);
});
