/**
 * ui/rich.ts — Block Kit rich_text helpers.
 *
 * rich_text gives real inline styling (bold/italic/code), proper bullet lists,
 * and quotes — much cleaner than mrkdwn in a section block.
 * All shapes validated against Slack's blocks.validate during development.
 */

type Style = { bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean };

export const txt = (text: string, style?: Style) =>
  style ? { type: "text", text, style } : { type: "text", text };

export const emoji = (name: string) => ({ type: "emoji", name });

export const link = (url: string, label: string) => ({
  type: "link",
  url,
  text: label,
});

/** One line (a rich_text_section) from inline elements. */
export const line = (elements: object[]) => ({
  type: "rich_text_section",
  elements,
});

/** A bulleted list; each item is an array of inline elements. */
export const bullets = (items: object[][], indent = 0) => ({
  type: "rich_text_list",
  style: "bullet",
  indent,
  elements: items.map((el) => line(el)),
});

/** Wrap sections/lists into a top-level rich_text block. */
export const richText = (elements: object[]) => ({ type: "rich_text", elements });
