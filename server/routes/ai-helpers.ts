import { ai } from "../ai-client";
import { ENGLISH_CAPTURE_PROMPT } from "./capture-language";

export async function transcribeAudio(
  audioBase64: string,
  mimeType = "audio/mp4",
): Promise<string> {
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [
      {
        role: "user",
        parts: [
          {
            text: ENGLISH_CAPTURE_PROMPT,
          },
          {
            inlineData: {
              mimeType,
              data: audioBase64,
            },
          },
        ],
      },
    ],
  });
  return response.text || "";
}
