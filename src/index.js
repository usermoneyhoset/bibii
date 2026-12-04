const DISCORD_API_BASE = "https://discord.com/api/v10";
const MAX_PRODUCTS = 25;
const MAX_CATALOG_TEXT = 5_500;
const EPHEMERAL = 64;
const DEFAULT_EMBED_COLOR = 0xe6007e;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function hexToBytes(value) {
  if (!/^(?:[\da-f]{2})+$/i.test(value)) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function verifyDiscordRequest(request, body, publicKey) {
  const timestamp = request.headers.get("x-signature-timestamp");
  const signature = request.headers.get("x-signature-ed25519");
  const signatureBytes = signature ? hexToBytes(signature) : null;
  const keyBytes = typeof publicKey === "string" ? hexToBytes(publicKey) : null;

  if (
    !timestamp ||
    !/^\d{10,}$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    !signatureBytes ||
    signatureBytes.length !== 64 ||
    !keyBytes ||
    keyBytes.length !== 32
  ) {
    return false;
  }

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      keyBytes,
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    const message = new TextEncoder().encode(timestamp + body);
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      signatureBytes,
      message,
    );
  } catch {
    return false;
  }
}

function cleanText(value, name, maxLength, required = false) {
  if (typeof value !== "string") {
    if (!required && (value === undefined || value === null)) return "";
    throw new Error(`${name} must be text.`);
  }
  const text = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (required && !text) throw new Error(`${name} is required.`);
  if (text.length > maxLength) {
    throw new Error(`${name} must be ${maxLength} characters or fewer.`);
  }
  return text;
}

function safeHttpsUrl(value, name, required = false) {
  if (typeof value !== "string" || !value.trim()) {
    if (required) throw new Error(`${name} must be an HTTPS URL.`);
    return "";
  }
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(`${name} must be an HTTPS URL.`);
  }
  if (url.protocol !== "https:" || url.username || url.password || url.href.length > 900) {
    throw new Error(`${name} must be an HTTPS URL of at most 900 characters.`);
  }
  return url.toString();
}

export function parseProducts(value) {
  let items;
  try {
    items = JSON.parse(String(value ?? ""));
  } catch {
    throw new Error("PRODUCTS_JSON must be valid JSON.");
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("PRODUCTS_JSON must contain at least one product.");
  }
  if (items.length > MAX_PRODUCTS) {
    throw new Error(`PRODUCTS_JSON can contain up to ${MAX_PRODUCTS} products.`);
  }

  const products = items.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`Product ${index + 1} must be an object.`);
    }
    return {
      name: cleanText(item.name, `Product ${index + 1} name`, 100, true),
      url: safeHttpsUrl(item.url, `Product ${index + 1} url`, true),
      price: cleanText(item.price, `Product ${index + 1} price`, 100),
      imageUrl: safeHttpsUrl(item.imageUrl, `Product ${index + 1} imageUrl`),
    };
  });

  const estimatedSize = products.reduce(
    (size, product) => size + product.name.length + product.url.length + product.price.length + 80,
    0,
  );
  if (estimatedSize > MAX_CATALOG_TEXT) {
    throw new Error("The product list is too long to fit in a Discord embed.");
  }
  return products;
}

function requiredId(value, name) {
  const id = typeof value === "string" ? value.trim() : "";
  if (!/^\d{5,25}$/.test(id)) throw new Error(`${name} must be a Discord ID.`);
  return id;
}

function authorizedUserIds(value) {
  const ids = [...new Set(String(value ?? "").split(",").map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0 || ids.some((id) => !/^\d{5,25}$/.test(id))) {
    throw new Error("ALLOWED_USER_IDS must contain one or more Discord user IDs.");
  }
  return ids;
}

function getUserId(interaction) {
  return interaction.member?.user?.id ?? interaction.user?.id ?? "";
}

function isAuthorized(interaction, env) {
  let guildId;
  let userIds;
  try {
    guildId = requiredId(env.ALLOWED_GUILD_ID, "ALLOWED_GUILD_ID");
    userIds = authorizedUserIds(env.ALLOWED_USER_IDS);
  } catch {
    return false;
  }
  return interaction.guild_id === guildId && userIds.includes(getUserId(interaction));
}

function escapeDiscordText(value) {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/([*_~`|>])/g, "\\$1")
    .replace(/@/g, "@\u200b");
}

function truncate(value, length) {
  const text = String(value);
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

function embedColor(value) {
  const text = String(value ?? "").trim().replace(/^#/, "");
  const parsed = Number.parseInt(text, 16);
  return /^[\da-f]{1,6}$/i.test(text) && parsed >= 0 && parsed <= 0xffffff
    ? parsed
    : DEFAULT_EMBED_COLOR;
}

function brand(env) {
  return {
    name: truncate(cleanText(env.BRAND_NAME ?? "Restock Announcements", "BRAND_NAME", 80), 80),
    footer: truncate(cleanText(env.FOOTER_TEXT ?? "Manual restock announcement", "FOOTER_TEXT", 200), 200),
    color: embedColor(env.EMBED_COLOR),
  };
}

function catalogEmbed(products, env) {
  const appearance = brand(env);
  const fields = products.map((product, index) => ({
    name: `${index + 1}. ${escapeDiscordText(product.name)}`,
    value: `[Open product](${product.url})${product.price ? ` • ${escapeDiscordText(product.price)}` : ""}`,
    inline: false,
  }));
  return {
    title: "Restock announcements",
    description: "Choose a product below. Nothing is posted until you confirm.",
    color: appearance.color,
    fields,
    footer: { text: appearance.footer },
  };
}

function productEmbed(product, env, title) {
  const appearance = brand(env);
  const embed = {
    title: truncate(`${escapeDiscordText(product.name)} ${title}`, 256),
    url: product.url,
    color: appearance.color,
    fields: [
      { name: "PRODUCT", value: escapeDiscordText(product.name), inline: false },
      { name: "LINK", value: `[Open product page](${product.url})`, inline: false },
    ],
    footer: { text: appearance.footer },
    timestamp: new Date().toISOString(),
  };
  if (product.price) {
    embed.fields.splice(1, 0, {
      name: "PRICE",
      value: escapeDiscordText(product.price),
      inline: true,
    });
  }
  if (product.imageUrl) embed.image = { url: product.imageUrl };
  return embed;
}

function componentsFor(userId, products, selectedIndex = null) {
  return [
    {
      type: 1,
      components: [
        {
          type: 3,
          custom_id: `select:${userId}`,
          placeholder: selectedIndex === null ? "Choose a product..." : "Choose a different product...",
          min_values: 1,
          max_values: 1,
          options: products.map((product, index) => ({
            label: product.name,
            value: String(index),
            description: truncate(product.price || "Open this product", 100),
          })),
        },
      ],
    },
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 3,
          label: "Announce restock",
          custom_id: selectedIndex === null
            ? `confirm:${userId}:none`
            : `confirm:${userId}:${selectedIndex}`,
          disabled: selectedIndex === null,
        },
        {
          type: 2,
          style: 2,
          label: "Cancel",
          custom_id: `cancel:${userId}`,
        },
      ],
    },
  ];
}

function ephemeralMessage(content, embeds = [], components = []) {
  return {
    type: 4,
    data: {
      content,
      embeds,
      components,
      flags: EPHEMERAL,
      allowed_mentions: { parse: [] },
    },
  };
}

function indexFromValue(value, products) {
  if (!/^(?:0|[1-9]\d*)$/.test(String(value ?? ""))) return null;
  const index = Number(value);
  return Number.isInteger(index) && index >= 0 && index < products.length ? index : null;
}

function parseComponentId(value) {
  if (typeof value !== "string") return null;
  const [action, ownerId, index, extra] = value.split(":");
  if (extra !== undefined || !ownerId) return null;
  return { action, ownerId, index };
}

function interactionWebhookUrl(interaction) {
  const applicationId = requiredId(interaction.application_id, "application_id");
  if (typeof interaction.token !== "string" || !interaction.token) {
    throw new Error("Missing interaction token.");
  }
  return `${DISCORD_API_BASE}/webhooks/${applicationId}/${encodeURIComponent(interaction.token)}`;
}

async function sendAnnouncement(interaction, product, env) {
  const webhookUrl = interactionWebhookUrl(interaction);
  const payload = {
    content: `@everyone **${escapeDiscordText(product.name)}** just restocked!\n${product.url}`,
    embeds: [productEmbed(product, env, "RESTOCKED!")],
    allowed_mentions: { parse: ["everyone"] },
  };
  const response = await fetch(`${webhookUrl}?wait=true`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`Discord announcement post failed with HTTP ${response.status}.`);
  }
  return webhookUrl;
}

async function editPrivatePanel(webhookUrl, content) {
  const response = await fetch(`${webhookUrl}/messages/@original`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content, embeds: [], components: [] }),
  });
  if (!response.ok) {
    throw new Error(`Discord private panel update failed with HTTP ${response.status}.`);
  }
}

async function finishAnnouncement(interaction, product, env) {
  let webhookUrl;
  try {
    webhookUrl = await sendAnnouncement(interaction, product, env);
  } catch (error) {
    console.error("Restock announcement could not be sent.", error?.message ?? "Unknown error.");
    try {
      await editPrivatePanel(
        interactionWebhookUrl(interaction),
        "The announcement failed. Check that the app can post in this channel and mention @everyone, then try again.",
      );
    } catch {
      console.error("The private restock panel could not be updated.");
    }
    return;
  }

  try {
    await editPrivatePanel(webhookUrl, "Announcement posted.");
  } catch {
    console.error("Announcement was sent, but the private restock panel could not be updated.");
  }
}

async function handleSlashCommand(interaction, env) {
  if (interaction.data?.name !== "restock") {
    return ephemeralMessage("Unknown command.");
  }
  if (!isAuthorized(interaction, env)) {
    return ephemeralMessage("You are not allowed to use this command in this server.");
  }

  try {
    const products = parseProducts(env.PRODUCTS_JSON);
    const userId = requiredId(getUserId(interaction), "Discord user");
    return ephemeralMessage(
      "Select a product, then confirm to post the announcement.",
      [catalogEmbed(products, env)],
      componentsFor(userId, products),
    );
  } catch (error) {
    console.error("Restock menu configuration is invalid.", error?.message ?? "Unknown error.");
    return ephemeralMessage("The restock menu is not configured yet. Contact the server owner.");
  }
}

async function handleComponent(interaction, env, ctx) {
  const component = parseComponentId(interaction.data?.custom_id);
  const userId = getUserId(interaction);
  if (!isAuthorized(interaction, env) || !component || component.ownerId !== userId) {
    return ephemeralMessage("This restock panel is not available to you.");
  }

  let products;
  try {
    products = parseProducts(env.PRODUCTS_JSON);
  } catch {
    return ephemeralMessage("The product list is no longer available.");
  }

  if (component.action === "select") {
    const selectedIndex = indexFromValue(interaction.data?.values?.[0], products);
    if (selectedIndex === null) return ephemeralMessage("Choose a product from the list.");
    const product = products[selectedIndex];
    return {
      type: 7,
      data: {
        content: `Ready to announce **${escapeDiscordText(product.name)}**. Confirm or choose another product.`,
        embeds: [productEmbed(product, env, "Confirm restock announcement")],
        components: componentsFor(userId, products, selectedIndex),
        allowed_mentions: { parse: [] },
      },
    };
  }

  if (component.action === "cancel") {
    return {
      type: 7,
      data: {
        content: "Restock announcement cancelled.",
        embeds: [],
        components: [],
        allowed_mentions: { parse: [] },
      },
    };
  }

  if (component.action === "confirm") {
    const selectedIndex = indexFromValue(component.index, products);
    if (selectedIndex === null) return ephemeralMessage("Choose a product before confirming.");
    if (!ctx || typeof ctx.waitUntil !== "function") {
      return ephemeralMessage("The announcement could not be started. Please try again.");
    }
    ctx.waitUntil(finishAnnouncement(interaction, products[selectedIndex], env));
    return { type: 6 };
  }

  return ephemeralMessage("This restock panel is no longer valid.");
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if ((url.pathname === "/" || url.pathname === "/health") && request.method === "GET") {
      return jsonResponse({ ok: true, service: "Manual Restock Announcer" });
    }
    if (url.pathname !== "/interactions") {
      return jsonResponse({ error: "Not found." }, 404);
    }
    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed." }, 405);
    }

    const body = await request.text();
    if (body.length > 65_536) {
      return jsonResponse({ error: "Request body too large." }, 413);
    }
    if (!await verifyDiscordRequest(request, body, env.DISCORD_PUBLIC_KEY)) {
      return jsonResponse({ error: "Invalid Discord request signature." }, 401);
    }

    let interaction;
    try {
      interaction = JSON.parse(body);
    } catch {
      return jsonResponse({ error: "Invalid JSON." }, 400);
    }

    if (interaction.type === 1) return jsonResponse({ type: 1 });
    if (interaction.type === 2) {
      return jsonResponse(await handleSlashCommand(interaction, env));
    }
    if (interaction.type === 3) {
      return jsonResponse(await handleComponent(interaction, env, ctx));
    }
    return jsonResponse(ephemeralMessage("Unsupported interaction."));
  },
};
