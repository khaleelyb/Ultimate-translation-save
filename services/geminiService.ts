
import { GoogleGenAI, Type, Modality } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string });

interface TranslationResult {
  translation: string;
  transliteration: string;
}

export const translateAndTransliterateText = async (
  text: string,
  sourceLangName: string,
  targetLangName: string
): Promise<TranslationResult> => {
  try {
    const response = await ai.models.generateContent({
      model: "gemini-2.5-pro",
      contents: `Translate the following text from ${sourceLangName} to ${targetLangName}. Also provide the transliteration of the translated text in Roman characters if the target language does not use the Roman alphabet. If it does, the transliteration can be the same as the translation. Text: "${text}"`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            translation: {
              type: Type.STRING,
              description: "The translated text.",
            },
            transliteration: {
              type: Type.STRING,
              description: "The transliteration of the translated text in Roman characters.",
            },
          },
          required: ["translation", "transliteration"],
        },
      },
    });

    const jsonString = response.text.trim();
    const result = JSON.parse(jsonString);
    return result;
  } catch (error) {
    console.error("Error in translation and transliteration:", error);
    throw new Error("Failed to get translation from Gemini API.");
  }
};


export const generateSpeech = async (text: string): Promise<string> => {
  if (!text) return "";
  try {
     const response = await ai.models.generateContent({
      model: "gemini-2.5-flash-preview-tts",
      contents: [{ parts: [{ text: text }] }],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
        },
      },
    });
    
    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

    if (base64Audio) {
      return base64Audio;
    } else {
      throw new Error("No audio data received from API.");
    }
  } catch (error) {
    console.error("Error in speech generation:", error);
    throw new Error("Failed to generate speech from Gemini API.");
  }
};
