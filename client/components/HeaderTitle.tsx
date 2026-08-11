import React from "react";
import { View, StyleSheet } from "react-native";
import { LogoVoiceTrigger } from "@/components/LogoVoiceTrigger";

interface HeaderTitleProps {
  /** Project context of the current route, when the screen is project-scoped. */
  projectId?: string;
  projectName?: string;
}

export function HeaderTitle({ projectId, projectName }: HeaderTitleProps) {
  return (
    <View style={styles.container}>
      <LogoVoiceTrigger projectId={projectId} projectName={projectName} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    justifyContent: "center",
  },
});
