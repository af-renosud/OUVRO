import React from "react";
import { Pressable, StyleSheet, Alert } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { CrossPlatformImage } from "@/components/CrossPlatformImage";
import { useQueryClient } from "@tanstack/react-query";
import { useProjectLock } from "@/hooks/useProjectLock";
import type { MappedProject } from "@/lib/archidoc-api";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";

interface LogoVoiceTriggerProps {
  /** Project the voice command should target. Falls back to the locked project. */
  projectId?: string;
  projectName?: string;
}

/**
 * The OUVRO logo shown at the top of screens, doubling as the voice-command
 * trigger: tapping the logo opens the push-to-talk voice screen. No visual
 * change — the logo area itself is the touch target.
 */
export function LogoVoiceTrigger({
  projectId,
  projectName,
}: LogoVoiceTriggerProps) {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { lockedProject } = useProjectLock();
  const queryClient = useQueryClient();

  const handlePress = () => {
    // Route project context always wins over the locked project. Some routes
    // only carry the id — resolve the real name from the cached project list
    // or the locked project; never fabricate one (it feeds interpretation).
    let target: { id: string; name: string } | null = null;
    if (projectId) {
      let name = projectName;
      if (!name && lockedProject?.id === projectId) {
        name = lockedProject.name;
      }
      if (!name) {
        const cached = queryClient.getQueryData<MappedProject[]>([
          "archidoc-projects",
        ]);
        name = cached?.find((p) => p.id === projectId)?.name;
      }
      if (name) {
        target = { id: projectId, name };
      }
    } else {
      target = lockedProject;
    }

    if (!target) {
      Alert.alert(
        "Commande vocale",
        "Sélectionnez d'abord un chantier (verrouillez un projet ou ouvrez un écran de projet), puis touchez le logo pour dicter une commande.",
      );
      return;
    }

    navigation.navigate("VoiceCommand", {
      projectId: target.id,
      projectName: target.name,
    });
  };

  return (
    <Pressable
      onPress={handlePress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel="Commande vocale"
      style={({ pressed }) => [styles.pressable, pressed && styles.pressed]}
    >
      <CrossPlatformImage
        source={require("../../assets/images/ouvro-logo.png")}
        style={styles.logo}
        contentFit="contain"
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressable: {
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    opacity: 0.6,
  },
  logo: {
    width: 180,
    height: 56,
  },
});
