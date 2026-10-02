// Capture language is a server policy, not a client preference.
export const ENGLISH_CAPTURE_PROMPT =
  "Transcribe the English speech in this recording accurately and verbatim in English. " +
  "Do not translate, paraphrase, summarize, or invent speech. Preserve construction terms, " +
  "lot numbers, company names, and references as spoken. Only output the transcription, nothing else.";

export const ENGLISH_DQE_PROMPT =
  ENGLISH_CAPTURE_PROMPT +
  " This is an architect's construction-site video narration. Transcribe the spoken observations, " +
  "including defects; do not add observations inferred from the video images.";
