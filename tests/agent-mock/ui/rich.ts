/**
 * ui/rich.ts — small helpers for building Slack rich_text blocks.
 *
 * rich_text gives us real inline styling (bold/italic/code), proper bulleted &
 * numbered lists, and quotes — much nicer than cramming *mrkdwn* into a section.
 * All shapes here are validated against Slack's blocks.validate.
 */

type Style = { bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean };

export const txt = (text: string, style?: Style) =>
  style ? { type: "text", text, style } : { type: "text", text };

export const emoji = (name: string) => ({ type: "emoji", name });

/** One line (a rich_text_section) from a list of inline elements. */
export const line = (elements: any[]) => ({ type: "rich_text_section", elements });

/** A bulleted list; each item is an array of inline elements (one line). */
export const bullets = (items: any[][], indent = 0) => ({
  type: "rich_text_list",
  style: "bullet",
  indent,
  elements: items.map((el) => line(el)),
});

/** Wrap sections/lists into a top-level rich_text block. */
export const richText = (elements: any[]) => ({ type: "rich_text", elements });
