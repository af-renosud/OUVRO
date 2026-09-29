import React from "react";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import MainTabNavigator from "@/navigation/MainTabNavigator";
import CaptureModalScreen from "@/screens/CaptureModalScreen";
import PhotoCaptureScreen from "@/screens/PhotoCaptureScreen";
import VideoCaptureScreen from "@/screens/VideoCaptureScreen";
import AudioCaptureScreen from "@/screens/AudioCaptureScreen";
import ObservationDetailsScreen from "@/screens/ObservationDetailsScreen";
import ProjectDetailScreen from "@/screens/ProjectDetailScreen";
import ProjectAssetHubScreen from "@/screens/ProjectAssetHubScreen";
import ShareModalScreen from "@/screens/ShareModalScreen";
import FileViewerScreen from "@/screens/FileViewerScreen";
import AnnotationScreen from "@/screens/AnnotationScreen";
import ProjectFilesScreen from "@/screens/ProjectFilesScreen";
import DQEBrowserScreen from "@/screens/DQEBrowserScreen";
import ProjectLinksScreen from "@/screens/ProjectLinksScreen";
import PlansScreen from "@/screens/PlansScreen";
import DocsScreen from "@/screens/DocsScreen";
import FichesScreen from "@/screens/FichesScreen";
import TaskCaptureScreen from "@/screens/TaskCaptureScreen";
import DQECaptureScreen from "@/screens/DQECaptureScreen";
import DQECaptureReviewScreen from "@/screens/DQECaptureReviewScreen";
import SnagDetailsScreen from "@/screens/SnagDetailsScreen";
import SiteRemindersScreen from "@/screens/SiteRemindersScreen";
import VoiceCommandScreen from "@/screens/VoiceCommandScreen";
import ArchidocNativeDevTestScreen from "@/screens/ArchidocNativeDevTestScreen";
import { Platform } from "react-native";
import { nativeDevTestEnabled } from "../../shared/archidoc-oauth-profile";

import { useScreenOptions } from "@/hooks/useScreenOptions";
import { HeaderTitle } from "@/components/HeaderTitle";
import type { FileCategory, ProjectFile, ProjectLink, DQEItem, DQEQualityTier } from "@/lib/archidoc-api";

export type ShareObservation = {
  id: number;
  title: string;
  description?: string;
  transcription?: string;
  translatedText?: string;
  mediaItems?: MediaItem[];
};

export type RootStackParamList = {
  Main: undefined;
  ArchidocNativeDevTest: undefined;
  CaptureModal: undefined;
  PhotoCapture: {
    projectId: string;
    projectName?: string;
    annotatedPhoto?: string;
  };
  VideoCapture: { projectId: string; projectName?: string };
  AudioCapture: { projectId: string; projectName?: string };
  TaskCapture: { projectId: string; projectName: string };
  VoiceCommand: { projectId: string; projectName: string; autoProcessCommandId?: string };
  DQECapture: { projectId: string; projectName: string };
  DQECaptureReview: {
    projectId: string;
    projectName: string;
    videoUri: string;
    videoDuration: number;
    qualityTier: DQEQualityTier;
  };

  ObservationDetails: {
    projectId: string;
    projectName?: string;
    mediaItems?: MediaItem[];
    annotatedMedia?: { index: number; uri: string };
  };
  SnagDetails: {
    projectId: string;
    projectName?: string;
    mediaItems: MediaItem[];
    annotatedMedia?: { index: number; uri: string };
  };
  ProjectDetail: { projectId: string };
  ProjectAssetHub: { projectId: string };
  ShareModal: { observation: ShareObservation; projectName: string; contractorName?: string };
  FileViewer: { file: ProjectFile; signedUrl: string; projectId?: string };
  Annotation: {
    file: ProjectFile;
    signedUrl: string;
    projectId: string;
    projectName?: string;
    returnScreen?: "SnagDetails" | "ObservationDetails" | "PhotoCapture";
    returnRouteKey?: string;
    mediaIndex?: number;
  };
  ProjectFiles: { projectId: string; projectName: string };
  DQEBrowser: { projectId: string; projectName: string };
  SiteReminders: { projectId: string; projectName: string };
  ProjectLinks: { projectId: string; projectName: string; links: ProjectLink[] };
  PlansScreen: { projectId: string; projectName: string };
  DocsScreen: { projectId: string; projectName: string };
  FichesScreen: { projectId: string; projectName: string };
};

export type MediaItem = {
  type: "photo" | "video" | "audio";
  uri: string;
  duration?: number;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function RootStackNavigator() {
  const screenOptions = useScreenOptions();

  return (
    <Stack.Navigator
      screenOptions={({ route }) => {
        // Route project context flows into the header logo's voice-command
        // trigger so screens like ProjectDetail/Plans/Docs never fall back
        // to the locked project (which may differ from the opened one).
        const params = route.params as
          | { projectId?: string; projectName?: string }
          | undefined;
        return {
          ...screenOptions,
          headerTitle: () => (
            <HeaderTitle projectId={params?.projectId} projectName={params?.projectName} />
          ),
        };
      }}
    >
      <Stack.Screen
        name="Main"
        component={MainTabNavigator}
        options={{ headerShown: false }}
      />
      {nativeDevTestEnabled(process.env.NODE_ENV, process.env.EXPO_PUBLIC_ARCHIDOC_OAUTH_DEV_ENABLED, Platform.OS) ? (
        <Stack.Screen
          name="ArchidocNativeDevTest"
          component={ArchidocNativeDevTestScreen}
          options={{ headerTitle: "ARCHIDOC development test" }}
        />
      ) : null}
      <Stack.Screen
        name="CaptureModal"
        component={CaptureModalScreen}
        options={{ presentation: "fullScreenModal", headerShown: false }}
      />
      <Stack.Screen
        name="PhotoCapture"
        component={PhotoCaptureScreen}
        options={{ presentation: "fullScreenModal", headerShown: false }}
      />
      <Stack.Screen
        name="VideoCapture"
        component={VideoCaptureScreen}
        options={{ presentation: "fullScreenModal", headerShown: false }}
      />
      <Stack.Screen
        name="AudioCapture"
        component={AudioCaptureScreen}
        options={{ presentation: "fullScreenModal", headerShown: false }}
      />
      <Stack.Screen
        name="TaskCapture"
        component={TaskCaptureScreen}
        options={{ presentation: "fullScreenModal", headerShown: false }}
      />
      <Stack.Screen
        name="VoiceCommand"
        component={VoiceCommandScreen}
        options={{ presentation: "fullScreenModal", headerShown: false }}
      />
      <Stack.Screen
        name="DQECapture"
        component={DQECaptureScreen}
        options={{ presentation: "fullScreenModal", headerShown: false }}
      />
      <Stack.Screen
        name="DQECaptureReview"
        component={DQECaptureReviewScreen}
        options={{ presentation: "fullScreenModal", headerShown: false }}
      />
      <Stack.Screen
        name="ObservationDetails"
        component={ObservationDetailsScreen}
        options={{ presentation: "modal" }}
      />
      <Stack.Screen
        name="SnagDetails"
        component={SnagDetailsScreen}
        options={{ presentation: "modal", headerTitle: "Détails" }}
      />
      <Stack.Screen
        name="ProjectDetail"
        component={ProjectDetailScreen}
      />
      <Stack.Screen
        name="ProjectAssetHub"
        component={ProjectAssetHubScreen}
      />
      <Stack.Screen
        name="ShareModal"
        component={ShareModalScreen}
        options={{ presentation: "modal", headerShown: false }}
      />
      <Stack.Screen
        name="FileViewer"
        component={FileViewerScreen}
        options={{ presentation: "fullScreenModal", headerShown: false }}
      />
      <Stack.Screen
        name="Annotation"
        component={AnnotationScreen}
        options={{ presentation: "fullScreenModal", headerShown: false }}
      />
      <Stack.Screen
        name="ProjectFiles"
        component={ProjectFilesScreen}
      />
      <Stack.Screen
        name="DQEBrowser"
        component={DQEBrowserScreen}
      />
      <Stack.Screen
        name="SiteReminders"
        component={SiteRemindersScreen}
      />
      <Stack.Screen
        name="ProjectLinks"
        component={ProjectLinksScreen}
      />
      <Stack.Screen
        name="PlansScreen"
        component={PlansScreen}
      />
      <Stack.Screen
        name="DocsScreen"
        component={DocsScreen}
      />
      <Stack.Screen
        name="FichesScreen"
        component={FichesScreen}
      />
    </Stack.Navigator>
  );
}
