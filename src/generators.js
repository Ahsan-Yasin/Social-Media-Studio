import { getProfile } from "./constraints.js";

function markdownToText(md) {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_>`~#]/g, "")
    .replace(/^\s*[-+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

function truncate(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > 0 ? lastSpace : max - 1)}…`;
}

function firstSentence(text) {
  const match = text.match(/^(.+?[.!?])(\s|$)/);
  if (match) return match[1];
  return truncate(text, 160);
}

function buildToneBody(platform, post, plainBody) {
  const title = post.title || firstSentence(plainBody);
  const link = post.source_url || "";

  switch (platform) {
    case "telegram":
      return truncate(
        `${title}\n\n${firstSentence(plainBody)}\n\nRead the full post${link ? `: ${link}` : " on our blog."}`,
        getProfile("telegram").maxLength - 60
      );
    case "x":
      return truncate(
        `${title}\n\n${firstSentence(plainBody)}${link ? `\n\n${link}` : ""}`,
        getProfile("x").maxLength - 40
      );
    case "linkedin":
      return truncate(
        `${title}\n\n${plainBody.length > 600 ? truncate(plainBody, 600) : plainBody}${link ? `\n\nRead more: ${link}` : ""}`,
        getProfile("linkedin").maxLength - 20
      );
    default:
      return truncate(`${title}\n\n${firstSentence(plainBody)}`, 500);
  }
}

const HASHTAGS = {
  telegram: ["#tech", "#buildinpublic"],
  x: ["#buildinpublic"],
  linkedin: ["#technology", "#careers"],
};

export function generateVariant(post, platform) {
  const plainBody = markdownToText(post.body);
  let content = buildToneBody(platform, post, plainBody);
  const tagString = HASHTAGS[platform] ? `\n\n${HASHTAGS[platform].join(" ")}` : "";
  content = truncate(content + tagString, getProfile(platform).maxLength);
  return content.trim();
}

export function generateVariantsForPlatforms(post, platforms) {
  const out = [];
  for (const platform of platforms) {
    const content = generateVariant(post, platform);
    const profile = getProfile(platform);
    out.push({ platform, content, profile: { ...profile } });
  }
  return out;
}