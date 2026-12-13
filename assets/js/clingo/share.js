/**
 * Share links: a whole workspace packed into the part of a link after "#",
 * like /clingo/run/#w=... The browser never sends that part to the server,
 * so shared programs stay between the people who share them.
 *
 * The workspace is written as JSON, compressed with the browser's built-in
 * deflate, and encoded in base64url. Nothing here touches the page, so it
 * can be tested in Node.
 */

import { normalizeWorkspace } from "./workspace.js";

/** The key in the link: #w=... */
export const SHARE_KEY = "w";

const toBase64Url = (bytes) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromBase64Url = (text) => {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};

const transform = async (bytes, stream) =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/**
 * Packs a workspace for a link.
 *
 * @param {{options: string[], files: {name: string, content: string}[]}} workspace
 * @returns {Promise<string>}
 */
export const packWorkspace = async ({ options, files }) => {
  // Short keys and pairs keep links short; the type follows the name.
  const json = JSON.stringify({ o: options, f: files.map((f) => [f.name, f.content]) });
  const bytes = new TextEncoder().encode(json);
  return toBase64Url(await transform(bytes, new CompressionStream("deflate-raw")));
};

/**
 * Unpacks a workspace from a link; throws if the text is not one.
 *
 * @param {string} text
 * @returns {Promise<{options: string[], files: {name: string, type: string,
 *   content: string}[]}>}
 */
export const unpackWorkspace = async (text) => {
  const bytes = await transform(fromBase64Url(text), new DecompressionStream("deflate-raw"));
  const data = JSON.parse(new TextDecoder().decode(bytes));
  const files = (Array.isArray(data?.f) ? data.f : []).map((pair) =>
    Array.isArray(pair) ? { name: pair[0], content: pair[1] } : {},
  );
  if (files.length === 0) throw new Error("the link contains no files");
  return normalizeWorkspace({ options: data?.o, files });
};

/**
 * The packed workspace in a link's hash, or null if there is none.
 *
 * @param {string} hash - e.g. location.hash: "#w=..."
 * @returns {string|null}
 */
export const sharedFromHash = (hash) => new URLSearchParams(hash.replace(/^#/, "")).get(SHARE_KEY);
