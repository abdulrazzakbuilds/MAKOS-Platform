// ═══════════════════════════════════════════════════════════════════════════
// MAKOS core/commands.ts — Slash command system.
// Port of the knowledge-plane's `slash_commands` DNA: typed commands that force a
// specific plane capability, bypassing the intent router entirely.
//   /sql <question>   → mercury.analyze
//   /query <sql>      → mercury.query (raw SQL)
//   /rag <question>   → venus.chat
//   /doc <brief>      → mars.generate (report)
//   /site <brief>     → mars.generate (website)
//   /run <code>       → mars.sandbox
//   /url <url>        → mars.browser
//   /summarize        → venus.summarize
//   /organize         → mars.organize
//   /files            → mars.file (list)
// ═══════════════════════════════════════════════════════════════════════════

export interface SlashCommandDef {
  command: string;
  /** Description shown in autocomplete */
  description: string;
  /** Argument hint (e.g. "question", "sql statement") */
  args: string | null;
  plane: 'mercury' | 'venus' | 'mars' | 'core';
  /** Capability the command forces */
  capability: string;
  /** How the argument maps into the step input */
  buildInput: (arg: string) => Record<string, unknown>;
  glyph: string;
}

export const SLASH_COMMANDS: SlashCommandDef[] = [
  {
    command: '/sql',
    description: 'Force Mercury — natural-language analytics over the default data source',
    args: 'question',
    plane: 'mercury',
    capability: 'mercury.analyze',
    buildInput: (arg) => ({ question: arg }),
    glyph: '☿',
  },
  {
    command: '/query',
    description: 'Force Mercury — execute raw SQL (read-only enforced)',
    args: 'SELECT …',
    plane: 'mercury',
    capability: 'mercury.query',
    buildInput: (arg) => ({ sql: arg }),
    glyph: '☿',
  },
  {
    command: '/rag',
    description: 'Force Venus — RAG retrieval over workspace documents',
    args: 'question',
    plane: 'venus',
    capability: 'venus.chat',
    buildInput: (arg) => ({ message: arg }),
    glyph: '♀',
  },
  {
    command: '/summarize',
    description: 'Force Venus — summarize all workspace documents',
    args: null,
    plane: 'venus',
    capability: 'venus.summarize',
    buildInput: () => ({}),
    glyph: '♀',
  },
  {
    command: '/doc',
    description: 'Force Mars — generate a markdown report into the workspace',
    args: 'brief',
    plane: 'mars',
    capability: 'mars.generate',
    buildInput: (arg) => ({ brief: arg, kind: 'report' }),
    glyph: '♂',
  },
  {
    command: '/site',
    description: 'Force Mars — generate a complete website (single-file HTML)',
    args: 'brief',
    plane: 'mars',
    capability: 'mars.generate',
    buildInput: (arg) => ({ brief: arg, kind: 'website' }),
    glyph: '♂',
  },
  {
    command: '/run',
    description: 'Force Mars — execute JavaScript in the guarded sandbox',
    args: 'code',
    plane: 'mars',
    capability: 'mars.sandbox',
    buildInput: (arg) => ({ code: arg }),
    glyph: '♂',
  },
  {
    command: '/url',
    description: 'Force Mars — navigate a URL and extract structured content',
    args: 'https://…',
    plane: 'mars',
    capability: 'mars.browser',
    buildInput: (arg) => ({ url: arg }),
    glyph: '♂',
  },
  {
    command: '/organize',
    description: 'Force Mars — organize the file workspace into a taxonomy',
    args: null,
    plane: 'mars',
    capability: 'mars.organize',
    buildInput: () => ({}),
    glyph: '♂',
  },
  {
    command: '/files',
    description: 'Force Mars — list the jailed file workspace',
    args: null,
    plane: 'mars',
    capability: 'mars.file',
    buildInput: () => ({ op: 'list', path: '/' }),
    glyph: '♂',
  },
];

export interface ParsedCommand {
  /** The matched command definition (null for plain messages) */
  def: SlashCommandDef | null;
  /** The remaining message after the command token */
  arg: string;
  /** True when a slash command was recognized */
  isCommand: boolean;
  /** Unknown command token (for error feedback) */
  unknownCommand?: string;
}

/** Parse a chat message for a leading slash command. */
export function parseSlashCommand(message: string): ParsedCommand {
  const trimmed = message.trim();
  if (!trimmed.startsWith('/')) {
    return { def: null, arg: trimmed, isCommand: false };
  }
  // Extract the command token (up to whitespace)
  const tokenMatch = trimmed.match(/^(\/[a-z]+)/i);
  if (!tokenMatch) {
    return { def: null, arg: trimmed, isCommand: false };
  }
  const token = tokenMatch[1].toLowerCase();
  const def = SLASH_COMMANDS.find((c) => c.command === token) ?? null;
  const arg = trimmed.slice(token.length).trim();
  if (!def) {
    return { def: null, arg: trimmed, isCommand: true, unknownCommand: token };
  }
  return { def, arg, isCommand: true };
}
