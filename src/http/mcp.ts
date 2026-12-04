import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import type { Ctx } from "../context.js";
import { WRITABLE_KINDS, CLASSIFICATIONS, SOURCE_TYPES, type Caller } from "../domain.js";
import { VERSION } from "../version.js";

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });

/** Builds an MCP server bound to one authenticated caller. One per request (stateless mode). */
export function mcpServerFor(ctx: Ctx, caller: Caller) {
  const server = new McpServer(
    { name: "remembrancer", version: VERSION },
    {
      instructions:
        "Remembrancer is your long-term memory. Call `recall` before answering questions that may depend on earlier work, " +
        "and `remember` for durable facts, decisions and commitments worth keeping. Memories are scoped to a channel: " +
        "you only see what every person in that channel may see. Omit channel_id to use your default channel.",
    },
  );

  server.registerTool(
    "recall",
    {
      title: "Recall memories",
      description: "Search memories that everyone in the channel may see. Returns the best matches, newest first on ties.",
      inputSchema: {
        query: z.string().max(1000).describe("Words to search for. Empty returns the most recent memories."),
        channel_id: z.string().uuid().optional().describe("Channel to recall in. Defaults to the grant's channel."),
        kinds: z.array(z.enum(WRITABLE_KINDS)).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => text(await ctx.memories.recall(caller, args)),
  );

  server.registerTool(
    "remember",
    {
      title: "Remember",
      description:
        "Store a memory. Its audience is fixed to the people in the channel right now; content can't widen it. " +
        "kind: episode (what happened), fact (a claim about the world, may supersede an older fact), intent (a commitment or reminder).",
      inputSchema: {
        content: z.string().min(1).max(20000),
        kind: z.enum(WRITABLE_KINDS).optional(),
        channel_id: z.string().uuid().optional(),
        classification: z.enum(CLASSIFICATIONS).optional(),
        source_type: z.enum(SOURCE_TYPES).optional().describe("Where this came from. web and other_agent land as candidates for review."),
        source_refs: z.array(z.object({ resource_server: z.string(), resource_id: z.string() })).optional(),
        valid_to: z.string().datetime().optional(),
        supersedes: z.string().uuid().optional().describe("ID of a memory this one replaces."),
      },
    },
    async (args) => text(await ctx.memories.remember(caller, args)),
  );

  server.registerTool(
    "forget",
    {
      title: "Forget",
      description: "Delete a memory you can see in this channel, and everything derived from it.",
      inputSchema: { id: z.string().uuid(), channel_id: z.string().uuid().optional(), reason: z.string().max(500).optional() },
      annotations: { destructiveHint: true },
    },
    async (args) => text(await ctx.memories.forget(caller, args)),
  );

  server.registerTool(
    "list_channels",
    {
      title: "List channels",
      description: "Channels this agent's person belongs to, with who is in each.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const all = (await ctx.accounts.listChannels(caller.tenantId)) as { member_ids: string[] }[];
      return text({ default_channel_id: caller.defaultChannelId, channels: all.filter((c) => c.member_ids.includes(caller.personId)) });
    },
  );

  return server;
}

export async function handleMcp(ctx: Ctx, caller: Caller, req: Request) {
  const server = mcpServerFor(ctx, caller);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    void server.close();
  }
}
