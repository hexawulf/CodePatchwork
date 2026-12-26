import { z } from "zod";
import { LIMITS } from "@shared/limits";

/** One set of field rules for create, update and import. */
const title = z
  .string({ error: "Title is required" })
  .trim()
  .min(1, "Title is required")
  .max(LIMITS.title, `Title cannot exceed ${LIMITS.title} characters`);

const code = z
  .string({ error: "Code is required" })
  .min(1, "Code is required")
  .max(LIMITS.code, `Code cannot exceed ${LIMITS.code} characters`);

const language = z
  .string()
  .trim()
  .min(1, "Language is required")
  .max(LIMITS.language, `Language cannot exceed ${LIMITS.language} characters`);

const description = z
  .string()
  .max(LIMITS.description, `Description cannot exceed ${LIMITS.description} characters`)
  .nullish();

const tagList = z
  .array(z.string().trim().max(LIMITS.tag, `A tag cannot exceed ${LIMITS.tag} characters`))
  .transform((tags) => tags.filter((tag) => tag !== ""))
  .pipe(z.array(z.string()).max(LIMITS.tags, `A snippet cannot have more than ${LIMITS.tags} tags`));

const tags = z.preprocess(
  // A single tag may be sent as a plain string.
  (value) => (typeof value === "string" ? [value] : value),
  tagList.nullish(),
);

export const createSnippetSchema = z.object({
  title,
  code,
  language: language.optional().default("text"),
  description,
  tags,
  isFavorite: z.boolean().optional().default(false),
  isPublic: z.boolean().optional().default(false),
});

/** isFavorite and isPublic keep their stored value when they are missing or null. */
export const updateSnippetSchema = z.object({
  title,
  code,
  language,
  description,
  tags,
  isFavorite: z.boolean().nullish(),
  isPublic: z.boolean().nullish(),
});

export const collectionSchema = z.object({
  name: z
    .string({ error: "Name is required" })
    .trim()
    .min(1, "Name is required")
    .max(LIMITS.collectionName, `Name cannot exceed ${LIMITS.collectionName} characters`),
  description: z
    .string()
    .max(
      LIMITS.collectionDescription,
      `Description cannot exceed ${LIMITS.collectionDescription} characters`,
    )
    .nullish(),
});

export const commentSchema = z.object({
  content: z
    .string({ error: "Comment is required" })
    .trim()
    .min(1, "Comment is required")
    .max(LIMITS.comment, `Comment cannot exceed ${LIMITS.comment} characters`),
});
