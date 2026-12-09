import { describe, expect, it } from "vitest";
import { htmlToText } from "../src/text";
import { extractBody } from "../src/gmail";
import type { gmail_v1 } from "googleapis";

describe("htmlToText", () => {
  it("with decodeEscaped=true (default), decodes entity-escaped HTML and strips tags", () => {
    // &lt;p&gt;Build&lt;/p&gt; decodes to <p>Build</p>, tags stripped
    expect(htmlToText("&lt;p&gt;Build&lt;/p&gt;", { decodeEscaped: true })).toBe("Build");
  });

  it("with decodeEscaped=false, preserves entity text as-is", () => {
    // &lt;div&gt; tags stays as-is, then decodeEntities converts entities to text
    expect(htmlToText("&lt;div&gt; tags", { decodeEscaped: false })).toBe("<div> tags");
  });

  it("default (decodeEscaped not specified) acts as true, decoding and stripping", () => {
    // &lt;div&gt; tags decodes to <div> tags, then <div> opening tag stripped
    expect(htmlToText("&lt;div&gt; tags")).toBe("tags");
  });
});

describe("extractBody (Gmail email extraction)", () => {
  // Helper to build a Gmail message part
  function buildPart(mimeType: string, data: string | null): gmail_v1.Schema$MessagePart {
    return {
      mimeType,
      body: data ? { data } : undefined,
    };
  }

  it("extracts text from HTML-only email part (base64url-encoded)", () => {
    // Encode "<p>Hello World</p>" as base64url
    const htmlData = Buffer.from("<p>Hello World</p>").toString("base64url");
    const part = buildPart("text/html", htmlData);
    const result = extractBody(part);
    expect(result).toBe("Hello World");
  });

  it("preserves literal &lt;div&gt; text in email HTML", () => {
    // Email HTML contains literal entity text: "&lt;div&gt; tags"
    const htmlData = Buffer.from("&lt;div&gt; tags").toString("base64url");
    const part = buildPart("text/html", htmlData);
    const result = extractBody(part);
    // With decodeEscaped=false, this becomes "<div> tags"
    expect(result).toBe("<div> tags");
  });

  it("prefers text/plain over text/html when both exist", () => {
    const plainData = Buffer.from("Plain text version").toString("base64url");
    const htmlData = Buffer.from("<p>HTML version</p>").toString("base64url");
    const part: gmail_v1.Schema$MessagePart = {
      parts: [buildPart("text/plain", plainData), buildPart("text/html", htmlData)],
    };
    const result = extractBody(part);
    expect(result).toBe("Plain text version");
  });

  it("returns empty string for null/undefined part", () => {
    expect(extractBody(undefined)).toBe("");
    expect(extractBody(null!)).toBe("");
  });

  it("extracts from nested multipart structures", () => {
    const htmlData = Buffer.from("<p>Nested HTML</p>").toString("base64url");
    const nestedPart: gmail_v1.Schema$MessagePart = {
      parts: [buildPart("text/html", htmlData)],
    };
    const part: gmail_v1.Schema$MessagePart = {
      parts: [nestedPart],
    };
    const result = extractBody(part);
    expect(result).toBe("Nested HTML");
  });
});
