# Branch Board connector

A small Cloudflare Worker with two doors, both behind a secret in the address:

- `/mcp/<SECRET>`: the door Claude uses (a remote MCP server). Tools: `chat_status`, `send_turns`, `send_passage`, `read_board`.
- `/api/<SECRET>/...`: the door Branch Board uses to collect its inbox (`GET inbox`, `POST ack`, `POST chat`) and to leave a copy of each board for Claude to read (`PUT/DELETE board/<id>`).

Everything is kept in one Durable Object (SQLite), so "turns already sent" is exact. Nothing here holds Google credentials. The app merges the inbox into boards with its own card-by-card merge.

## Deploy (once)
1. In Cloudflare, create a free account. Workers & Pages > Create > Import a repository > connect GitHub > choose `vikmmn/branch-board`.
2. Set the root directory to `connector`. Leave the build command empty; the deploy command is `npx wrangler deploy`.
3. After the first deploy, open the Worker > Settings > Variables and Secrets > Add, type **Secret**, name `SECRET`, a long random value (at least 16 characters, letters and digits only). Deploy again if asked.
4. In Claude, Customize > Connectors > Add custom connector. URL: `https://<your-worker>.workers.dev/mcp/<SECRET>`. No sign-in fields.
5. In Branch Board, More > Claude connector: paste the same web address's base (`https://<your-worker>.workers.dev`) and the secret, and switch it on.

Changing the secret makes the old address stop working; re-add the connector with the new address.

## Tests
`npm install` then `npm test` runs the Worker inside Cloudflare's own runtime (Miniflare) with 90 checks.
`test/app` holds an end-to-end test (the real Worker plus the real app in a simulated browser, two devices): `cd test/app && npm install && npm test`.
