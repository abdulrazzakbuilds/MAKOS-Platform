// ═══════════════════════════════════════════════════════════════════════════
// MAKOS mercury/sql-generator.ts — Text-to-SQL engine.
// Faithful port of the data-plane's `chat_db/auto_execute` scene: the exact 6-constraint
// prompt template, the {thoughts, direct_response, sql, display_type} JSON
// response contract, temperature 0.5, and the display-type selection
// (table / bar / line …). Schema awareness comes from the connector's
// introspection, formatted exactly like their `table_info` block.
// ═══════════════════════════════════════════════════════════════════════════

import { llmProxy, extractJson } from '../core/llm-proxy';
import { formatSchemaForPrompt } from './connectors';
import type { ChartSpec, SchemaInfo } from '../core/types';

/** the data-plane display types (their PROMPT display_type enumeration). */
export const DISPLAY_TYPES = ['Table', 'Bar Chart', 'Line Chart', 'Pie Chart', 'Scatter Chart'] as const;
export type DisplayType = (typeof DISPLAY_TYPES)[number];

/** the data-plane RESPONSE_FORMAT_SIMPLE — verbatim structure. */
export interface SqlGenResponse {
  thoughts: string;
  direct_response: string;
  sql: string;
  display_type: string;
}

/** PROMPT_SCENE_DEFINE_EN — verbatim from the data plane. */
const PROMPT_SCENE_DEFINE = 'You are a database expert. ';

/** _DEFAULT_TEMPLATE_EN — verbatim port (constraints 1-6 preserved). */
function buildPrompt(args: {
  dbName: string;
  tableInfo: string;
  dialect: string;
  topK: number;
  displayTypes: readonly string[];
  userInput: string;
  response: string;
}): string {
  return `Please answer the user's question based on the database selected by the user and some of the available table structure definitions of the database.
Database name:
     ${args.dbName}
Table structure definition:
     ${args.tableInfo}

Constraint:
    1.Please understand the user's intention based on the user's question, and use the given table structure definition to create a grammatically correct ${args.dialect} sql. If sql is not required, answer the user's question directly..
    2.Always limit the query to a maximum of ${args.topK} results unless the user specifies in the question the specific number of rows of data he wishes to obtain.
    3.You can only use the tables provided in the table structure information to generate sql. If you cannot generate sql based on the provided table structure, please say: "The table structure information provided is not enough to generate sql queries." It is prohibited to fabricate information at will.
    4.Please be careful not to mistake the relationship between tables and columns when generating SQL.
    5.Please check the correctness of the SQL and ensure that the query performance is optimized under correct conditions.
    6.Please choose the best one from the display methods given below for data rendering, and put the type name into the name parameter value that returns the required format. If you cannot find the most suitable one, use 'Table' as the display method. , the available data display methods are as follows: ${args.displayTypes.join(', ')}

User Question:
    ${args.userInput}
Please think step by step and respond according to the following JSON format:
    ${args.response}
Ensure the response is correct json and can be parsed by JSON.parse.`;
}

const RESPONSE_FORMAT_SIMPLE: Record<string, string> = {
  thoughts: 'thoughts summary to say to user',
  direct_response: 'If the context is sufficient to answer user, reply directly without sql',
  sql: 'SQL Query to run',
  display_type: 'Data display method',
};

export interface GenerateSqlArgs {
  question: string;
  schema: SchemaInfo;
  topK?: number;
  threadId?: string;
}

export interface GeneratedSql {
  thoughts: string;
  directResponse: string;
  sql: string | null;
  displayType: DisplayType;
}

/**
 * Generate SQL from natural language — the data-plane's professional text-to-SQL
 * pipeline: schema introspection → prompt assembly → LLM → output parse.
 */
export async function generateSql(args: GenerateSqlArgs): Promise<GeneratedSql> {
  const prompt = buildPrompt({
    dbName: args.schema.sourceName,
    tableInfo: formatSchemaForPrompt(args.schema.tables),
    dialect: args.schema.dialect,
    topK: args.topK ?? 50,
    displayTypes: DISPLAY_TYPES,
    userInput: args.question,
    response: JSON.stringify(RESPONSE_FORMAT_SIMPLE, null, 4),
  });

  // the data-plane PROMPT_TEMPERATURE = 0.5 — preserved exactly.
  const response = await llmProxy.complete({
    plane: 'mercury',
    threadId: args.threadId,
    temperature: 0.5,
    messages: [
      { role: 'system', content: PROMPT_SCENE_DEFINE },
      { role: 'user', content: prompt },
    ],
  });

  const parsed = extractJson<SqlGenResponse>(response.content);
  if (parsed && typeof parsed === 'object' && 'sql' in parsed) {
    const display = (DISPLAY_TYPES as readonly string[]).includes(parsed.display_type)
      ? (parsed.display_type as DisplayType)
      : 'Table';
    return {
      thoughts: parsed.thoughts ?? '',
      directResponse: parsed.direct_response ?? '',
      sql: parsed.sql?.trim() || null,
      displayType: display,
    };
  }

  // Fallback: raw SQL extraction (SQL code fence or bare SELECT)
  const fenced = response.content.match(/```sql\s*([\s\S]*?)```/i) ?? response.content.match(/```\s*([\s\S]*?)```/);
  const bare = response.content.match(/(SELECT[\s\S]*?)(?:;|$)/i);
  const sql = fenced?.[1]?.trim() || bare?.[1]?.trim() || null;
  return {
    thoughts: response.content.slice(0, 400),
    directResponse: sql ? '' : response.content.trim(),
    sql,
    displayType: 'Table',
  };
}

/** Map the data-plane display types onto MAKOS chart specs. */
export function displayTypeToChartType(display: DisplayType): ChartSpec['chartType'] {
  switch (display) {
    case 'Bar Chart': return 'bar';
    case 'Line Chart': return 'line';
    case 'Pie Chart': return 'pie';
    case 'Scatter Chart': return 'scatter';
    default: return 'bar';
  }
}
