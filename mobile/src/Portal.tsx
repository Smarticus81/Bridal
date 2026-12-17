import { useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Image } from "expo-image";
import { invitationQr } from "./qr";
import WebView from "react-native-webview";
import { destination, invitation } from "./links";
import { Action, Heading, colors, theme } from "./ui";

function Tool({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      style={({ pressed }) => [styles.tool, pressed && { opacity: 0.5 }]}
      onPress={onPress}
    >
      <Text style={styles.toolLabel}>{title}</Text>
    </Pressable>
  );
}

function InviteCard({ url, close }: { url: string; close: () => void }) {
  const { width, height } = useWindowDimensions();
  const size = Math.min(316, width - 48, Math.floor(height * 0.4));
  const qr = useMemo(() => invitationQr(url), [url]);
  return (
    <ScrollView style={styles.invite} contentContainerStyle={styles.inviteContent} accessibilityViewIsModal>
      <Tool title="Done" onPress={close} />
      <Heading>Share this fitting</Heading>
      <View style={styles.qr} accessible accessibilityLabel="Fitting invitation QR code">
        {qr && <Image style={{ width: size, height: size }} cachePolicy="none" source={{ uri: qr }} />}
      </View>
      <Text style={theme.body}>
        Anyone with this code can open the invitation. Share it only with your intended guest.
      </Text>
      <Action
        title="Share invitation"
        onPress={() => {
          void Share.share({ message: "Try on the gowns your stylist picked for you.", url }).catch(() =>
            Alert.alert("Couldn’t open sharing", "Try again or scan the code."),
          );
        }}
      />
    </ScrollView>
  );
}

export function Portal({
  initialUrl,
  guest,
  close,
}: {
  initialUrl: string;
  guest: boolean;
  close: () => void;
}) {
  const web = useRef<WebView<object>>(null);
  const [page, setPage] = useState({ uri: initialUrl });
  const [current, setCurrent] = useState(initialUrl);
  const [back, setBack] = useState(false);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const invite = guest || offline || loading ? null : invitation(current);

  function exit() {
    if (!guest) return close();
    Alert.alert(
      "Leave this fitting?",
      "Your private session will close on this device. Save any photos you want to keep first.",
      [
        { text: "Stay", style: "cancel" },
        { text: "Leave", style: "destructive", onPress: close },
      ],
    );
  }

  function navigate(url: string, newWindow = false, byUser = false) {
    const action = destination(url);
    if (action.kind === "internal") {
      if (newWindow) setPage({ uri: action.url });
      return !newWindow;
    }
    if (
      action.kind === "external" &&
      (byUser || (!guest && ["checkout.stripe.com", "billing.stripe.com"].includes(action.label)))
    ) {
      Alert.alert("Open outside Glimpse?", "Continue to " + action.label + " on this device.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Open",
          onPress: () =>
            void Linking.openURL(action.url).catch(() =>
              Alert.alert("This link can’t be opened on your device."),
            ),
        },
      ]);
    }
    return false;
  }

  function retry() {
    setOffline(false);
    setLoading(true);
    web.current?.reload();
  }

  return (
    <View style={theme.fill}>
      <WebView<object>
        ref={web}
        source={page}
        style={theme.fill}
        incognito={guest}
        sharedCookiesEnabled={false}
        allowsBackForwardNavigationGestures
        allowsInlineMediaPlayback
        applicationNameForUserAgent="GlimpseBridal/1.0"
        // Intercept every scheme here. The WebView default sends unmatched schemes to the OS.
        originWhitelist={["*"]}
        onShouldStartLoadWithRequest={(req) =>
          navigate(req.url, false, req.isTopFrame && req.navigationType === "click")
        }
        onOpenWindow={({ nativeEvent }) => navigate(nativeEvent.targetUrl, true, true)}
        onNavigationStateChange={(state) => {
          setCurrent(state.url);
          setBack(state.canGoBack);
        }}
        onLoadStart={() => setLoading(true)}
        onLoadEnd={() => setLoading(false)}
        onError={() => setOffline(true)}
        onHttpError={({ nativeEvent }) => {
          if (nativeEvent.statusCode >= 500 && nativeEvent.url === current) setOffline(true);
        }}
        onContentProcessDidTerminate={() => setOffline(true)}
      />
      {offline && (
        <View style={styles.offline}>
          <Heading>Can’t load this page</Heading>
          <Text style={theme.body}>Check your connection and try again.</Text>
          <Action title="Retry" onPress={retry} />
        </View>
      )}
      <View style={styles.bar}>
        <Tool title="Home" onPress={exit} />
        {back && <Tool title="‹ Back" onPress={() => web.current?.goBack()} />}
        <View style={theme.fill} />
        {loading && !offline && <ActivityIndicator accessibilityLabel="Loading" color={colors.ink} />}
        {invite && <Tool title="Share QR" onPress={() => setShareUrl(invite)} />}
      </View>
      {shareUrl && <InviteCard url={shareUrl} close={() => setShareUrl(null)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    borderTopColor: colors.rule,
    borderTopWidth: 1,
    backgroundColor: colors.ivory,
    minHeight: 48,
  },
  tool: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 46,
  },
  toolLabel: { color: colors.ink, fontSize: 16, fontWeight: "600" },
  offline: {
    ...StyleSheet.absoluteFill,
    bottom: 49,
    gap: 18,
    backgroundColor: colors.ivory,
    padding: 24,
    justifyContent: "center",
  },
  invite: { ...StyleSheet.absoluteFill, backgroundColor: colors.ivory },
  inviteContent: {
    flexGrow: 1,
    gap: 18,
    padding: 24,
    justifyContent: "center",
  },
  qr: { backgroundColor: "#fff", alignSelf: "center" },
});
