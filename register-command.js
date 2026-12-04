import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const folder = dirname(fileURLToPath(import.meta.url));

function parseEnvFile(contents) {
  return Object.fromEntries(
    contents
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => {
        const separator = line.indexOf("=");
        if (separator < 1) return ["", ""];
        const key = line.slice(0, separator).trim();
        let value = line.slice(separator + 1).trim();
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
        return [key, value];
      })
      .filter(([key]) => key),
  );
}

async function main() {
  let localConfig;
  try {
    localConfig = parseEnvFile(await readFile(resolve(folder, ".command.env"), "utf8"));
  } catch {
    throw new Error("Copy .command.env.example to .command.env and fill in the Discord app values.");
  }
  const config = { ...localConfig, ...process.env };
  const applicationId = config.DISCORD_APPLICATION_ID?.trim();
  const guildId = config.DISCORD_GUILD_ID?.trim();
  const botToken = config.DISCORD_BOT_TOKEN?.trim();

  if (!/^\d{5,25}$/.test(applicationId ?? "")) {
    throw new Error("DISCORD_APPLICATION_ID must be a numeric Discord application ID.");
  }
  if (!/^\d{5,25}$/.test(guildId ?? "")) {
    throw new Error("DISCORD_GUILD_ID must be a numeric Discord server ID.");
  }
  if (!botToken) throw new Error("DISCORD_BOT_TOKEN is required.");

  const endpoint = `https://discord.com/api/v10/applications/${applicationId}/guilds/${guildId}/commands`;
  const headers = {
    authorization: `Bot ${botToken}`,
    "content-type": "application/json",
  };
  const currentResponse = await fetch(endpoint, { headers });
  if (!currentResponse.ok) {
    throw new Error(`Could not read the existing Discord commands (${currentResponse.status}).`);
  }
  const currentCommands = await currentResponse.json();
  if (!Array.isArray(currentCommands)) {
    throw new Error("Discord returned an unexpected command list.");
  }
  const existingCommand = currentCommands.find(
    (command) => command.name === "restock" && (command.type ?? 1) === 1,
  );
  const commandUrl = existingCommand ? `${endpoint}/${existingCommand.id}` : endpoint;
  const response = await fetch(commandUrl, {
    method: existingCommand ? "PATCH" : "POST",
    headers: {
      ...headers,
    },
    body: JSON.stringify({
      name: "restock",
      description: "Choose a product and announce it as restocked",
      type: 1,
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Discord command registration failed (${response.status}): ${detail.slice(0, 500)}`);
  }
  console.info("Registered or updated /restock for the configured server.");
}

main().catch((error) => {
  console.error(error?.message ?? "Command registration failed.");
  process.exitCode = 1;
});
