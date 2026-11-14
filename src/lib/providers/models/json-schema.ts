import type { ZodTypeAny } from "zod";

/**
 * A zod to JSON Schema renderer, for the handoff channel and the live provider.
 *
 * A human answering a prompt in a Claude session has no `parse` in front of
 * them, so the emitted prompt has to carry the shape in a form a person or
 * another model can read. The live provider sends the same rendering to the
 * model (`anthropic.ts`: as a structured-output schema, a tool's input schema,
 * or text), because a model that is not shown the shape guesses it (CR #66).
 * `parse` stays the authority in every case.
 *
 * It is deliberately a subset. We render exactly what the pipeline's schemas
 * use, and we throw on anything else rather than emitting a silently wrong
 * schema, because a wrong schema in a prompt produces a response that fails
 * ingest after a human has already done the work. If a pipeline schema grows a
 * construct this does not know, the failure is loud and here.
 *
 * There is no dependency for this on purpose. `zod-to-json-schema` would be a
 * production dependency added for a development channel.
 */

export type JsonSchema = Record<string, unknown>;

interface ZodDefLike {
  typeName: string;
  description?: string;
  [key: string]: unknown;
}

function defOf(schema: ZodTypeAny): ZodDefLike {
  return (schema as unknown as { _def: ZodDefLike })._def;
}

interface StringCheck {
  kind: string;
  value?: number;
  regex?: RegExp;
}

interface NumberCheck {
  kind: string;
  value?: number;
}

/** Renders a zod schema as a JSON Schema fragment. Throws on unsupported nodes. */
export function toJsonSchema(schema: ZodTypeAny): JsonSchema {
  const def = defOf(schema);
  const described = (out: JsonSchema): JsonSchema =>
    def.description ? { ...out, description: def.description } : out;

  switch (def.typeName) {
    case "ZodString": {
      const out: JsonSchema = { type: "string" };
      for (const check of (def.checks as StringCheck[] | undefined) ?? []) {
        if (check.kind === "min" && typeof check.value === "number") out.minLength = check.value;
        if (check.kind === "max" && typeof check.value === "number") out.maxLength = check.value;
        if (check.kind === "regex" && check.regex) out.pattern = check.regex.source;
        if (check.kind === "email") out.format = "email";
        if (check.kind === "uuid") out.format = "uuid";
        if (check.kind === "url") out.format = "uri";
      }
      return described(out);
    }

    case "ZodNumber": {
      const checks = (def.checks as NumberCheck[] | undefined) ?? [];
      const out: JsonSchema = {
        type: checks.some((c) => c.kind === "int") ? "integer" : "number",
      };
      for (const check of checks) {
        if (check.kind === "min" && typeof check.value === "number") out.minimum = check.value;
        if (check.kind === "max" && typeof check.value === "number") out.maximum = check.value;
      }
      return described(out);
    }

    case "ZodBoolean":
      return described({ type: "boolean" });

    case "ZodLiteral":
      return described({ const: def.value });

    case "ZodEnum":
      return described({ type: "string", enum: def.values as string[] });

    case "ZodNativeEnum":
      return described({ enum: Object.values(def.values as Record<string, unknown>) });

    case "ZodArray": {
      const out: JsonSchema = {
        type: "array",
        items: toJsonSchema(def.type as ZodTypeAny),
      };
      const min = def.minLength as { value: number } | null;
      const max = def.maxLength as { value: number } | null;
      if (min) out.minItems = min.value;
      if (max) out.maxItems = max.value;
      return described(out);
    }

    case "ZodObject": {
      const shape = (def.shape as () => Record<string, ZodTypeAny>)();
      const properties: Record<string, JsonSchema> = {};
      const required: string[] = [];
      for (const [key, value] of Object.entries(shape)) {
        properties[key] = toJsonSchema(value);
        if (!isSkippable(value)) required.push(key);
      }
      const out: JsonSchema = { type: "object", properties, additionalProperties: false };
      if (required.length > 0) out.required = required;
      return described(out);
    }

    case "ZodRecord":
      return described({
        type: "object",
        additionalProperties: toJsonSchema(def.valueType as ZodTypeAny),
      });

    case "ZodUnion":
      return described({
        anyOf: (def.options as ZodTypeAny[]).map((option) => toJsonSchema(option)),
      });

    case "ZodOptional":
      return described(toJsonSchema(def.innerType as ZodTypeAny));

    case "ZodNullable": {
      const inner = toJsonSchema(def.innerType as ZodTypeAny);
      return described({ anyOf: [inner, { type: "null" }] });
    }

    case "ZodDefault": {
      const inner = toJsonSchema(def.innerType as ZodTypeAny);
      const value = (def.defaultValue as () => unknown)();
      return described({ ...inner, default: value });
    }

    case "ZodEffects":
      return described(toJsonSchema(def.schema as ZodTypeAny));

    case "ZodAny":
    case "ZodUnknown":
      return described({});

    // A field retired on purpose: `Section.reviews` under the 10l ruling. The
    // key stays in the shape so a value there fails `parse`, but nothing
    // satisfies `not: {}`, so the emitted prompt tells a human answering it by
    // hand the same thing the parser tells a model: never provide this key.
    case "ZodUndefined":
      return described({ not: {} });

    default:
      throw new Error(
        `toJsonSchema does not handle ${def.typeName}. Add it rather than emitting a prompt with a schema that is quietly wrong.`,
      );
  }
}

/** Optional and defaulted fields are both absent-legal, so neither is required. */
function isSkippable(schema: ZodTypeAny): boolean {
  const def = defOf(schema);
  if (def.typeName === "ZodOptional" || def.typeName === "ZodDefault") return true;
  // Forbidden, not required: the whole point is that it is absent-legal and
  // present-illegal, the opposite of every other required field here.
  if (def.typeName === "ZodUndefined") return true;
  if (def.typeName === "ZodEffects") return isSkippable(def.schema as ZodTypeAny);
  return false;
}

/** Keywords structured outputs (`output_config.format`) does not accept; `parse` still enforces them. */
const STRUCTURED_DROP = new Set([
  "minLength",
  "maxLength",
  "pattern",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "maxItems",
  "default",
]);

/**
 * The rendering above, reduced to what Anthropic structured outputs accepts:
 * every object closed (`additionalProperties: false`), no string, number or
 * array-size constraints except `minItems` of 0 or 1, and no retired `not: {}`
 * field (left out, which is what it requires). Returns null when the schema
 * has something structured outputs cannot express (an open object, an
 * unconstrained value), so the caller uses another path rather than send a
 * schema that is quietly wrong. The zod `parse` stays the authority for every
 * constraint dropped here.
 */
export function toStructuredOutputSchema(schema: JsonSchema): JsonSchema | null {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (typeof node !== "object" || node === null) return node;
    const src = node as Record<string, unknown>;
    if (Object.keys(src).length === 0) throw new Unrepresentable();
    if ("additionalProperties" in src && src.additionalProperties !== false) throw new Unrepresentable();
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(src)) {
      if (STRUCTURED_DROP.has(key)) continue;
      if (key === "minItems" && typeof value === "number" && value > 1) continue;
      if (key === "properties" && typeof value === "object" && value !== null) {
        const props: Record<string, unknown> = {};
        const retired: string[] = [];
        for (const [name, prop] of Object.entries(value as Record<string, unknown>)) {
          if (isRetired(prop)) retired.push(name);
          else props[name] = walk(prop);
        }
        out.properties = props;
        if (Array.isArray(src.required)) out.required = (src.required as string[]).filter((r) => !retired.includes(r));
        continue;
      }
      if (key === "required") {
        if (!("properties" in src)) out.required = value;
        continue;
      }
      out[key] = walk(value);
    }
    if (out.type === "object") out.additionalProperties = false;
    return out;
  };
  try {
    return walk(schema) as JsonSchema;
  } catch (err) {
    if (err instanceof Unrepresentable) return null;
    throw err;
  }
}

class Unrepresentable extends Error {}

const isRetired = (prop: unknown): boolean =>
  typeof prop === "object" && prop !== null && "not" in prop && Object.keys(prop as object).length === 1;
