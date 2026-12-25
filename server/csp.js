/** One policy, used by the server as a header and by static builds as a <meta> tag. */
const policy = {
  'default-src': "'none'",
  'script-src': "'self' 'wasm-unsafe-eval'",
  'worker-src': "'self'",
  // The editor and Mermaid size things with inline styles; README content can never set any.
  'style-src': "'self' 'unsafe-inline'",
  'img-src': "'self' https: http: data: blob:",
  'font-src': "'self' data:",
  'connect-src': "'self' https://api.github.com https://raw.githubusercontent.com",
  'base-uri': "'none'",
  'form-action': "'none'",
};
const join = (entries) => entries.map(([key, value]) => `${key} ${value}`).join('; ');

export const metaPolicy = join(Object.entries(policy));
export const headerPolicy = join([...Object.entries(policy), ['frame-ancestors', "'none'"]]);
