import React, { useState } from "react";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList } from "@/navigation/RootStackNavigator";
import { SignoffWorkspace } from "@/components/signoffs/SignoffWorkspace";

export default function SignoffScreen({
  route,
}: NativeStackScreenProps<RootStackParamList, "Signoff">) {
  // Capture the opened route once. Project locks or changed global project
  // selections can never move a draft or submission into another project.
  const [context] = useState(() => ({
    projectId: route.params.projectId,
    projectName: route.params.projectName,
  }));
  return (
    <SignoffWorkspace
      projectId={context.projectId}
      projectName={context.projectName}
    />
  );
}
