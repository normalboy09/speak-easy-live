export function parsePublicGeminiKey(source) {
  const match = String(source).match(/window\.SPEAK_EASY_GEMINI_API_KEY\s*=\s*["']([^"']*)["']/);
  return match?.[1]?.trim() || "";
}

export async function loadPublicGeminiKey() {
  const response = await fetch("./config.js", { cache: "no-store" });
  if (!response.ok) return "";
  return parsePublicGeminiKey(await response.text());
}
