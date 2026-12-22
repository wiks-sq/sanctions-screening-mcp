# Sanctions Screening MCP Server (OFAC, UN, EU, UK)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-wiks-sq-sanctions-screening-mcp-67c2a272/badge.svg)](https://www.tensorblock.co/mcp/servers/github-wiks-sq-sanctions-screening-mcp-67c2a272)

[![Apify Actor](https://img.shields.io/badge/Apify-Actor-blue)](https://apify.com/wikssq/sanctions-screening-mcp?fpr=github)

A remote MCP server that lets Claude, Cursor, VS Code, n8n or any MCP client fuzzy-screen person, company and vessel names against the **OFAC SDN list, the UN Security Council consolidated list, the EU consolidated financial sanctions list and the UK sanctions list**, including aliases. Lists are re-downloaded from the official sources every 6 hours.

Hosted on Apify (Standby mode). Pay per use: **$0.005 per name screened**, no subscription. Apify's free monthly credit covers hundreds of checks.

## Tools
| tool | what it does |
|---|---|
| `screen_name` | one name, returns scored candidates (list, programs, aliases, countries, DOB) |
| `screen_batch` | up to 100 names per call (supplier lists, KYC onboarding) |
| `list_status` | which lists are loaded and when they were refreshed (free) |

Matching ignores word order ("Hussein Saddam" = "Saddam Hussein"), diacritics and legal suffixes, and tolerates typos. Optional filters: `threshold`, `type`, `country`, `dobYear`.

## Connect
Server URL: `https://wikssq--sanctions-screening-mcp.apify.actor/mcp` (streamable HTTP). Authenticate with your [Apify API token](https://console.apify.com/settings/integrations) as a Bearer token.

Claude Desktop / Cursor / any client that supports remote servers with headers:

```json
{
  "mcpServers": {
    "sanctions-screening": {
      "url": "https://wikssq--sanctions-screening-mcp.apify.actor/mcp",
      "headers": { "Authorization": "Bearer <APIFY_TOKEN>" }
    }
  }
}
```

Claude Code:

```
claude mcp add --transport http sanctions-screening https://wikssq--sanctions-screening-mcp.apify.actor/mcp --header "Authorization: Bearer <APIFY_TOKEN>"
```

Then ask: *"Screen these suppliers against sanctions lists: Wagner Group, Acme GmbH, ..."*

## Lists
OFAC SDN ~19.6k entries, UN ~1.0k, EU ~8.0k, UK ~6.5k. All sources are official public downloads.

## Important
This is a screening aid on public data. Matches are candidates, not legal determinations and not legal advice; verify hits against the official lists before acting.

## Source
`src/` is the actor code (Node.js). Actor page: https://apify.com/wikssq/sanctions-screening-mcp?fpr=github

## Support
Free to try, built by one developer. If it saves you time: https://buymeacoffee.com/wikssq
