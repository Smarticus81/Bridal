import { CameraView, useCameraPermissions } from "expo-camera";
import { useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { invitation } from "./links";
import { Action, Heading, colors, theme } from "./ui";

export function Scanner({ open }: { open: (link: string) => void }) {
  const [permission, request] = useCameraPermissions();
  const [typed, setTyped] = useState("");
  const [message, say] = useState("");
  const [scanning, setScanning] = useState(true);
  const busy = useRef(false);

  function accept(data: string, scanned = false) {
    if (busy.current) return;
    const clean = invitation(data);
    if (clean) {
      busy.current = true;
      open(scanned ? clean + "?via=qr" : clean);
    } else {
      setScanning(false);
      say("Use a Glimpse Bridal fitting link or a shop’s Glimpse QR code.");
    }
  }

  return (
    <KeyboardAvoidingView style={theme.fill} behavior="padding">
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Heading>Open a fitting</Heading>
        <Text style={theme.body}>
          Scan the code from your bridal shop or paste the link from your invitation.
        </Text>
        {permission?.granted && scanning ? (
          <View style={styles.frame}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={({ data }) => accept(data, true)}
              onMountError={() => {
                setScanning(false);
                say("Camera unavailable. Paste your fitting link below.");
              }}
            />
          </View>
        ) : (
          <Action
            title={
              permission?.granted
                ? "Scan again"
                : permission?.canAskAgain === false
                  ? "Camera settings"
                  : "Use camera"
            }
            onPress={() => {
              setScanning(true);
              say("");
              if (permission?.granted) return;
              const result = permission?.canAskAgain === false ? Linking.openSettings() : request();
              void result.catch(() => say("Camera unavailable. Paste your fitting link below."));
            }}
          />
        )}
        <View style={styles.form}>
          <Text style={theme.label}>FITTING LINK</Text>
          <TextInput
            placeholder="Paste link here"
            placeholderTextColor="#677384"
            style={styles.field}
            value={typed}
            onChangeText={setTyped}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Glimpse invitation link"
            keyboardType="url"
            returnKeyType="go"
            onSubmitEditing={() => accept(typed)}
            maxLength={4096}
            clearButtonMode="while-editing"
          />
          {message ? (
            <Text accessibilityRole="alert" style={theme.error}>
              {message}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={!typed.trim()}
            style={[styles.submit, !typed.trim() && { opacity: 0.5 }]}
            onPress={() => accept(typed)}
          >
            <Text style={styles.submitText}>Open invitation</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  body: { padding: 24, gap: 20 },
  frame: { width: "100%", aspectRatio: 1, borderRadius: 12, overflow: "hidden", backgroundColor: colors.ink },
  form: { gap: 12 },
  field: {
    minHeight: 52,
    color: colors.ink,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#b2b9c2",
    fontSize: 17,
    paddingHorizontal: 12,
  },
  submit: { backgroundColor: colors.ink, padding: 16, alignItems: "center" },
  submitText: { fontWeight: "600", color: "#fff", fontSize: 16 },
});
