export const CONSTRAINT_PROFILES = {
  telegram: {
    maxLength: 4096,
    minLength: 1,
    maxHashtags: 5,
    tone: "casual",
    toneForbidden: ["check out my profile", "DM me", "sign up now"],
    description: "Casual, friendly, up to 5 hashtags.",
  },
  x: {
    maxLength: 280,
    minLength: 1,
    maxHashtags: 3,
    tone: "punchy",
    toneForbidden: ["check out my profile", "DM me", "sign up now"],
    description: "Punchy and short, up to 3 hashtags.",
  },
  linkedin: {
    maxLength: 3000,
    minLength: 1,
    maxHashtags: 3,
    tone: "professional",
    toneForbidden: ["check out my profile", "DM me", "sign up now"],
    description: "Professional tone, up to 3 hashtags.",
  },
};

export function countHashtags(text) {
  const matches = text.match(/#[A-Za-z0-9_]+/g);
  return matches ? matches.length : 0;
}

export function getProfile(platform) {
  const p = CONSTRAINT_PROFILES[platform];
  if (!p) throw new Error(`Unknown platform profile: ${platform}`);
  return p;
}

export function validateVariant(platform, content) {
  const profile = getProfile(platform);
  const errors = [];
  if (typeof content !== "string") {
    errors.push("content must be a string");
    return { ok: false, errors };
  }
  const length = content.length;
  if (length < profile.minLength) {
    errors.push(`too short: ${length} chars, minimum is ${profile.minLength}`);
  }
  if (length > profile.maxLength) {
    errors.push(
      `too long: ${length} chars, maximum for ${platform} is ${profile.maxLength}`
    );
  }
  const hashtags = countHashtags(content);
  if (hashtags > profile.maxHashtags) {
    errors.push(
      `too many hashtags: ${hashtags}, maximum for ${platform} is ${profile.maxHashtags}`
    );
  }
  const lower = content.toLowerCase();
  for (const phrase of profile.toneForbidden) {
    if (lower.includes(phrase)) {
      errors.push(
        `violates ${platform} tone rule: "${phrase}" is not allowed in a ${profile.tone} tone`
      );
    }
  }
  return { ok: errors.length === 0, errors };
}