import React, { useState } from "react";
import { Image, Platform, Pressable, View } from "react-native";
import * as Sharing from "expo-sharing";
import * as WebBrowser from "expo-web-browser";
import { ThemedText } from "@/components/ThemedText";
import type { LocalSignoffFile } from "@/lib/signoff-store";
import { Action, errorMessage, Notice, Sheet } from "./SignoffUI";
import { signoffStyles as s } from "./styles";

export function SignoffFiles({
  files,
  onRemove,
}: {
  files: LocalSignoffFile[];
  onRemove?: (id: string) => void;
}) {
  const [preview, setPreview] = useState<LocalSignoffFile | null>(null);
  const [error, setError] = useState("");
  const open = async (file: LocalSignoffFile) => {
    setError("");
    if (file.mimeType.startsWith("image/")) {
      setPreview(file);
      return;
    }
    try {
      if (Platform.OS === "web") {
        // Data URLs cannot reliably open in a new tab. Use an explicit blob URL,
        // not a private upload reference, and open synchronously after the press.
        const encoded = file.uri.split(",")[1];
        if (!encoded) throw new Error("The local PDF is unavailable.");
        const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
        const url = URL.createObjectURL(
          new Blob([bytes], { type: file.mimeType }),
        );
        const win = window.open(url, "_blank", "noopener,noreferrer");
        // noopener may intentionally return null, so do not interpret it as failure.
        void win;
        setTimeout(() => URL.revokeObjectURL(url), 120_000);
      } else if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: file.mimeType,
          UTI: "com.adobe.pdf",
          dialogTitle: file.name,
        });
      } else if (/^https?:\/\//.test(file.uri)) {
        await WebBrowser.openBrowserAsync(file.uri);
      } else {
        throw new Error(
          "PDF preview is not available on this device. Your file is still saved locally.",
        );
      }
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <View style={{ gap: 12 }}>
      {files.map((file) => (
        <View key={file.id} style={s.section}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Preview ${file.name}`}
            onPress={() => void open(file)}
            style={s.row}
          >
            {file.mimeType.startsWith("image/") ? (
              <Image
                source={{ uri: file.uri }}
                style={s.thumbnail}
                accessibilityLabel={file.name}
              />
            ) : null}
            <View style={{ flex: 1 }}>
              <ThemedText style={s.label}>{file.name}</ThemedText>
              <ThemedText style={s.small}>
                {(file.size / 1024 / 1024).toFixed(2)} MiB ·{" "}
                {file.mimeType === "application/pdf"
                  ? "Open PDF"
                  : "Preview image"}
              </ThemedText>
            </View>
          </Pressable>
          {onRemove ? (
            <Action
              secondary
              label={`Remove ${file.name}`}
              onPress={() => onRemove(file.id)}
            />
          ) : null}
        </View>
      ))}
      {error ? <Notice error title="Preview unavailable" text={error} /> : null}
      <Sheet
        visible={!!preview}
        title={preview?.name ?? "Image preview"}
        onClose={() => setPreview(null)}
      >
        {preview ? (
          <Image
            source={{ uri: preview.uri }}
            style={s.preview}
            resizeMode="contain"
          />
        ) : null}
      </Sheet>
    </View>
  );
}
