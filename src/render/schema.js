import { defaultSchema } from 'hast-util-sanitize';

/** The allowlist GitHub itself publishes: no scripts, styles, classes or event handlers. */
export const readmeSchema = {
  ...defaultSchema,
  strip: ['script', 'style', 'title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext'],
  attributes: {
    ...defaultSchema.attributes,
    // Links may only be followed, never styled or scripted.
    pre: ['lang'],
  },
};

/**
 * For HTML produced by GitHub's own renderer. It relies on classes (syntax
 * colours, alerts) and inline octicons, so those are allowed here, but every
 * script vector is still dropped, so the response is never trusted blindly.
 */
export const githubHtmlSchema = {
  ...readmeSchema,
  clobber: [],
  tagNames: [...defaultSchema.tagNames, 'svg', 'path', 'g-emoji', 'code'],
  attributes: {
    ...defaultSchema.attributes,
    a: ['href', 'ariaHidden', 'ariaLabel', 'dataFootnoteRef', 'dataFootnoteBackref', 'ariaDescribedBy'],
    svg: ['viewBox', 'width', 'height', 'ariaHidden', 'version'],
    path: ['d', 'fillRule'],
    section: ['dataFootnotes'],
    code: [], h2: [], li: [], ol: [], ul: [],
    '*': [...defaultSchema.attributes['*'], 'className'],
  },
};
