export async function translateSignoffDescription(
  apiUrl: string,
  description: string,
  request: typeof fetch = fetch,
): Promise<string> {
  if (!description.trim() || description.length > 30000)
    throw new Error("Enter a description of up to 30,000 characters first.");
  const response = await request(new URL("/api/translate", apiUrl).toString(), {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: description, targetLanguage: "French" }),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok)
    throw new Error(
      "Translation unavailable. Your original description is unchanged. Try again when connected.",
    );
  const body = await response.json();
  if (typeof body?.translation !== "string" || !body.translation.trim())
    throw new Error(
      "No translation was returned. Your original description is unchanged.",
    );
  const translation = body.translation.trim();
  if (translation.length > 30000)
    throw new Error(
      "The translation exceeds 30,000 characters. Shorten the original description and try again.",
    );
  return translation;
}
