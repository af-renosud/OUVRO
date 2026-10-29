import { saveToCameraRoll } from "@/lib/camera-roll";
import React, { useState, useRef, useEffect } from "react";
import {
  View,
  StyleSheet,
  Pressable,
  Platform,
  useWindowDimensions,
  Alert,
  ActivityIndicator,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useNavigation,
  useRoute,
  useIsFocused,
  RouteProp,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import {
  CameraView,
  useCameraPermissions,
  useMicrophonePermissions,
} from "expo-camera";
import { Feather } from "@expo/vector-icons";
import { useVideoPlayer, VideoView } from "expo-video";
import { ThemedText } from "@/components/ThemedText";
import { ThemedView } from "@/components/ThemedView";
import { useTheme } from "@/hooks/useTheme";
import { Colors, Spacing, BorderRadius, BrandColors } from "@/constants/theme";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import { useCaptureModeLock } from "@/hooks/useCaptureModeLock";
import { GestureDetector } from "react-native-gesture-handler";
import { useCameraZoom } from "@/hooks/useCameraZoom";

export default function VideoCaptureScreen() {
  const { theme } = useTheme();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, "VideoCapture">>();
  const { projectId, projectName } = route.params;

  const { isSnagMode } = useCaptureModeLock();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();
  const [isRecording, setIsRecording] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const recordingBusyRef = useRef(false);
  const mountedRef = useRef(true);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [capturedVideoUri, setCapturedVideoUri] = useState<string | null>(null);
  const [finalDuration, setFinalDuration] = useState(0);
  const [facing, setFacing] = useState<"front" | "back">("back");
  const cameraRef = useRef<CameraView>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const durationRef = useRef(0);
  const { zoom, pinchGesture, resetZoom } = useCameraZoom();

  const flipFacing = () => {
    resetZoom();
    setFacing((f) => (f === "back" ? "front" : "back"));
  };

  const isLandscape = width > height;
  const isPhone = width < 500;
  const buttonSize = isPhone ? 64 : 80;

  // Keep one empty player. Loading a local recording in the native constructor
  // during render can block the iOS main thread; replaceAsync avoids that path.
  const player = useVideoPlayer(null, (p) => {
    p.loop = true;
  });

  useEffect(() => {
    let cancelled = false;
    player.pause();
    if (!isFocused) return;
    void player
      .replaceAsync(capturedVideoUri)
      .then(() => {
        if (!cancelled && capturedVideoUri) player.play();
      })
      .catch(() => {
        if (!cancelled && capturedVideoUri) {
          Alert.alert(
            "Preview unavailable",
            "Your video is still available. You can use it without playing the preview.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [capturedVideoUri, player, isFocused]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
    };
  }, []);

  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const handleStartRecording = async () => {
    if (cameraRef.current && !recordingBusyRef.current) {
      recordingBusyRef.current = true;
      setIsRecording(true);
      setRecordingDuration(0);
      durationRef.current = 0;
      timerRef.current = setInterval(() => {
        durationRef.current += 1;
        setRecordingDuration((d) => d + 1);
      }, 1000);

      try {
        const video = await cameraRef.current.recordAsync({
          maxDuration: 120,
          maxFileSize: 50 * 1024 * 1024,
        });
        if (video && mountedRef.current) {
          setPreviewLoading(true);
          setCapturedVideoUri(video.uri);
          setFinalDuration(durationRef.current);
          // Fire-and-forget: also save to the device camera roll.
          void saveToCameraRoll(video.uri);
        }
      } catch (error) {
        console.error("Error recording video:", error);
        if (mountedRef.current) {
          Alert.alert(
            "Recording failed",
            "The video could not be finalised. Please try recording again.",
          );
        }
      } finally {
        recordingBusyRef.current = false;
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        if (mountedRef.current) {
          setIsRecording(false);
          setIsFinalizing(false);
        }
      }
    }
  };

  const handleStopRecording = () => {
    if (cameraRef.current && isRecording) {
      cameraRef.current.stopRecording();
      setIsFinalizing(true);
      setIsRecording(false);
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
    }
  };

  const handleUseVideo = () => {
    if (capturedVideoUri) {
      player.pause();
      const mediaItems = [
        {
          type: "video" as const,
          uri: capturedVideoUri,
          duration: finalDuration,
        },
      ];
      if (isSnagMode) {
        navigation.navigate("SnagDetails", {
          projectId,
          projectName,
          mediaItems,
        });
      } else {
        navigation.navigate("ObservationDetails", {
          projectId,
          projectName,
          mediaItems,
        });
      }
    }
  };

  const handleDiscard = () => {
    player.pause();
    setPreviewLoading(false);
    setCapturedVideoUri(null);
    setFinalDuration(0);
    setRecordingDuration(0);
  };

  const handleClose = () => {
    player.pause();
    if (isRecording) {
      handleStopRecording();
    }
    navigation.goBack();
  };

  const processingIndicator =
    isFinalizing || previewLoading ? (
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: "45%",
          alignSelf: "center",
          padding: 16,
          borderRadius: 12,
          backgroundColor: "rgba(0,0,0,0.75)",
          zIndex: 20,
        }}
      >
        <ActivityIndicator color="#FFFFFF" />
        <ThemedText style={{ color: "#FFFFFF", marginTop: 8 }}>
          {isFinalizing ? "Finalising video…" : "Loading preview…"}
        </ThemedText>
      </View>
    ) : null;

  if (!cameraPermission || !micPermission) {
    return <ThemedView style={styles.container} />;
  }

  if (!cameraPermission.granted || !micPermission.granted) {
    const needsCamera = !cameraPermission.granted;
    const needsMic = !micPermission.granted;

    return (
      <ThemedView style={styles.permissionContainer}>
        <Feather name="video" size={64} color={BrandColors.primary} />
        <ThemedText style={styles.permissionText}>
          {needsCamera && needsMic
            ? "Camera & Microphone Access Required"
            : needsCamera
              ? "Camera Access Required"
              : "Microphone Access Required"}
        </ThemedText>
        <ThemedText
          style={[styles.permissionSubtext, { color: theme.textSecondary }]}
        >
          We need these permissions to record site videos
        </ThemedText>
        <Pressable
          style={[
            styles.permissionButton,
            { backgroundColor: BrandColors.primary },
          ]}
          onPress={async () => {
            if (needsCamera) await requestCameraPermission();
            if (needsMic) await requestMicPermission();
          }}
        >
          <ThemedText style={styles.permissionButtonText}>
            Grant Permission
          </ThemedText>
        </Pressable>
      </ThemedView>
    );
  }

  if (capturedVideoUri) {
    if (isLandscape) {
      return (
        <View style={styles.landscapeContainer}>
          {processingIndicator}
          <View
            style={[
              styles.landscapeTopBar,
              {
                paddingTop: insets.top + Spacing.sm,
                paddingLeft: insets.left + Spacing.md,
              },
            ]}
          >
            <Pressable style={styles.closeButton} onPress={handleClose}>
              <Feather name="x" size={28} color="#FFFFFF" />
            </Pressable>
            <View
              style={[styles.recordingIndicator, { marginLeft: Spacing.md }]}
            >
              <Feather name="film" size={14} color="#FFFFFF" />
              <ThemedText style={styles.recordingTime}>
                {formatDuration(finalDuration)}
              </ThemedText>
            </View>
          </View>

          <View style={styles.landscapeMain}>
            <VideoView
              style={styles.camera}
              player={player}
              contentFit="contain"
              nativeControls={false}
            />
          </View>

          <View
            style={[
              styles.landscapeSideControls,
              { paddingRight: insets.right + Spacing.md },
            ]}
          >
            <Pressable
              style={[
                styles.actionButton,
                { backgroundColor: "rgba(255,255,255,0.2)" },
              ]}
              onPress={handleDiscard}
            >
              <Feather name="trash-2" size={22} color="#FFFFFF" />
            </Pressable>
            <Pressable
              style={[
                styles.actionButton,
                { backgroundColor: BrandColors.primary },
              ]}
              onPress={handleUseVideo}
            >
              <Feather name="check" size={22} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>
      );
    }

    return (
      <View style={styles.container}>
        {processingIndicator}
        <VideoView
          style={styles.previewVideo}
          player={player}
          contentFit="contain"
          nativeControls={false}
        />
        <View
          style={[
            styles.previewOverlay,
            { paddingTop: insets.top + Spacing.md },
          ]}
        >
          <Pressable style={styles.closeButton} onPress={handleClose}>
            <Feather name="x" size={28} color="#FFFFFF" />
          </Pressable>
          <View style={styles.recordingIndicator}>
            <Feather name="film" size={14} color="#FFFFFF" />
            <ThemedText style={styles.recordingTime}>
              {formatDuration(finalDuration)}
            </ThemedText>
          </View>
        </View>
        <View
          style={[
            styles.previewControls,
            {
              paddingBottom: Math.max(insets.bottom, 20) + Spacing.lg,
              backgroundColor: "#0B2545",
            },
          ]}
        >
          <Pressable
            style={[
              styles.actionButton,
              { backgroundColor: "rgba(255,255,255,0.2)" },
            ]}
            onPress={handleDiscard}
          >
            <Feather name="trash-2" size={22} color="#FFFFFF" />
            <ThemedText style={styles.actionButtonText}>Discard</ThemedText>
          </Pressable>
          <Pressable
            style={[
              styles.actionButton,
              { backgroundColor: BrandColors.primary },
            ]}
            onPress={handleUseVideo}
          >
            <Feather name="check" size={22} color="#FFFFFF" />
            <ThemedText style={styles.actionButtonText}>Use Video</ThemedText>
          </Pressable>
        </View>
      </View>
    );
  }

  if (isLandscape) {
    return (
      <View style={styles.landscapeContainer}>
        {processingIndicator}
        <View
          style={[
            styles.landscapeTopBar,
            {
              paddingTop: insets.top + Spacing.sm,
              paddingLeft: insets.left + Spacing.md,
            },
          ]}
        >
          <Pressable style={styles.closeButton} onPress={handleClose}>
            <Feather name="x" size={28} color="#FFFFFF" />
          </Pressable>
          {isRecording ? (
            <View
              style={[styles.recordingIndicator, { marginLeft: Spacing.md }]}
            >
              <View style={styles.recordingDot} />
              <ThemedText style={styles.recordingTime}>
                {formatDuration(recordingDuration)}
              </ThemedText>
            </View>
          ) : null}
        </View>

        <View style={styles.landscapeMain}>
          {Platform.OS === "web" ? (
            <View
              style={[
                styles.webPlaceholder,
                { backgroundColor: theme.backgroundSecondary },
              ]}
            >
              <Feather name="video" size={64} color={theme.textTertiary} />
              <ThemedText
                style={[styles.webText, { color: theme.textSecondary }]}
              >
                Video recording is available on Expo Go
              </ThemedText>
            </View>
          ) : (
            <GestureDetector gesture={pinchGesture}>
              <CameraView
                ref={cameraRef}
                style={styles.camera}
                facing={facing}
                mode="video"
                videoQuality="480p"
                zoom={zoom}
              />
            </GestureDetector>
          )}
        </View>

        <View
          style={[
            styles.landscapeSideControls,
            { paddingRight: insets.right + Spacing.md },
          ]}
        >
          {!isRecording && !isFinalizing ? (
            <Pressable style={styles.flipButton} onPress={flipFacing}>
              <Feather name="refresh-cw" size={24} color="#FFFFFF" />
            </Pressable>
          ) : null}
          <Pressable
            disabled={isFinalizing}
            style={({ pressed }) => [
              styles.recordButton,
              { width: buttonSize, height: buttonSize },
              isRecording && styles.recordButtonRecording,
              pressed && styles.recordButtonPressed,
            ]}
            onPress={isRecording ? handleStopRecording : handleStartRecording}
          >
            <View
              style={[
                styles.recordInner,
                isRecording && styles.recordInnerRecording,
              ]}
            />
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {processingIndicator}
      {Platform.OS === "web" ? (
        <View
          style={[
            styles.webPlaceholder,
            { backgroundColor: theme.backgroundSecondary },
          ]}
        >
          <Feather name="video" size={64} color={theme.textTertiary} />
          <ThemedText style={[styles.webText, { color: theme.textSecondary }]}>
            Video recording is available on Expo Go
          </ThemedText>
          <Pressable
            style={[
              styles.goBackButton,
              { backgroundColor: BrandColors.primary },
            ]}
            onPress={() => navigation.goBack()}
          >
            <ThemedText style={styles.goBackText}>Go Back</ThemedText>
          </Pressable>
        </View>
      ) : (
        <GestureDetector gesture={pinchGesture}>
          <CameraView
            ref={cameraRef}
            style={styles.camera}
            facing={facing}
            mode="video"
            videoQuality="480p"
            zoom={zoom}
          />
        </GestureDetector>
      )}

      <View
        style={[styles.topControls, { paddingTop: insets.top + Spacing.md }]}
      >
        <Pressable style={styles.closeButton} onPress={handleClose}>
          <Feather name="x" size={28} color="#FFFFFF" />
        </Pressable>
        {isRecording ? (
          <View style={styles.recordingIndicator}>
            <View style={styles.recordingDot} />
            <ThemedText style={styles.recordingTime}>
              {formatDuration(recordingDuration)}
            </ThemedText>
          </View>
        ) : (
          <Pressable
            disabled={isFinalizing}
            style={styles.flipButton}
            onPress={flipFacing}
          >
            <Feather name="refresh-cw" size={24} color="#FFFFFF" />
          </Pressable>
        )}
      </View>

      <View
        style={[
          styles.bottomControls,
          {
            paddingBottom: Math.max(insets.bottom, 20) + Spacing.lg,
            backgroundColor: "#0B2545",
          },
        ]}
      >
        <View style={{ width: isPhone ? 48 : 56 }} />
        <Pressable
          disabled={isFinalizing}
          style={({ pressed }) => [
            styles.recordButton,
            { width: buttonSize, height: buttonSize },
            isRecording && styles.recordButtonRecording,
            pressed && styles.recordButtonPressed,
          ]}
          onPress={isRecording ? handleStopRecording : handleStartRecording}
        >
          <View
            style={[
              styles.recordInner,
              isRecording && styles.recordInnerRecording,
            ]}
          />
        </Pressable>
        <View style={{ width: isPhone ? 48 : 56 }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0B2545",
  },
  landscapeContainer: {
    flex: 1,
    flexDirection: "row",
    backgroundColor: "#0B2545",
  },
  landscapeTopBar: {
    position: "absolute",
    top: 0,
    left: 0,
    zIndex: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  landscapeMain: {
    flex: 1,
  },
  landscapeSideControls: {
    width: 100,
    backgroundColor: "#0B2545",
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xl,
  },
  camera: {
    flex: 1,
  },
  previewVideo: {
    flex: 1,
  },
  previewOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: Spacing.lg,
  },
  previewControls: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    justifyContent: "center",
    gap: Spacing.md,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
  },
  webPlaceholder: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.md,
  },
  webText: {
    fontSize: 16,
    textAlign: "center",
    paddingHorizontal: Spacing.xl,
  },
  goBackButton: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderRadius: BorderRadius.md,
    marginTop: Spacing.md,
  },
  goBackText: {
    color: "#FFFFFF",
    fontWeight: "600",
  },
  topControls: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: Spacing.lg,
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: BorderRadius.full,
    backgroundColor: "rgba(0,0,0,0.4)",
    alignItems: "center",
    justifyContent: "center",
  },
  flipButton: {
    width: 44,
    height: 44,
    borderRadius: BorderRadius.full,
    backgroundColor: "rgba(0,0,0,0.4)",
    alignItems: "center",
    justifyContent: "center",
  },
  recordingIndicator: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    backgroundColor: "rgba(0,0,0,0.4)",
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.full,
  },
  recordingDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: BrandColors.error,
  },
  recordingTime: {
    color: "#FFFFFF",
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  bottomControls: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
  },
  recordButton: {
    borderRadius: BorderRadius.full,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    padding: 4,
  },
  recordButtonRecording: {
    backgroundColor: "rgba(255,255,255,0.3)",
  },
  recordButtonPressed: {
    transform: [{ scale: 0.95 }],
  },
  recordInner: {
    width: "100%",
    height: "100%",
    borderRadius: BorderRadius.full,
    backgroundColor: BrandColors.error,
  },
  recordInnerRecording: {
    borderRadius: BorderRadius.sm,
    width: 32,
    height: 32,
  },
  actionButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderRadius: BorderRadius.md,
    minWidth: 120,
    justifyContent: "center",
  },
  actionButtonText: {
    color: "#FFFFFF",
    fontWeight: "600",
  },
  permissionContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: Spacing.xl,
    gap: Spacing.md,
  },
  permissionText: {
    fontSize: 20,
    fontWeight: "600",
    textAlign: "center",
  },
  permissionSubtext: {
    fontSize: 16,
    textAlign: "center",
  },
  permissionButton: {
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.md,
    borderRadius: BorderRadius.md,
    marginTop: Spacing.md,
  },
  permissionButtonText: {
    color: "#FFFFFF",
    fontWeight: "600",
  },
});
