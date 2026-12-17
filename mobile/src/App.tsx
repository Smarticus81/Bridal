import { Image } from "expo-image";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { shopUrl } from "./links";
import { Portal } from "./Portal";
import { Scanner } from "./Scanner";
import { Action, colors, theme } from "./ui";

type Screen = { kind: "home" } | { kind: "scan" } | { kind: "shop" | "guest"; url: string };

function Home({ shop, scan }: { shop: () => void; scan: () => void }) {
  const { height } = useWindowDimensions();
  return (
    <ScrollView contentContainerStyle={styles.home} alwaysBounceVertical={false}>
      <View style={styles.masthead}>
        <Image source={require("../assets/monogram.png")} style={styles.seal} contentFit="contain" />
        <Text accessibilityRole="header" style={styles.brand}>
          GLIMPSE BRIDAL
        </Text>
      </View>
      <Image
        accessible
        accessibilityLabel="Bridal stylists reviewing gowns together"
        source={require("../assets/shop-floor.webp")}
        style={[styles.photo, { height: Math.max(164, height * 0.31) }]}
        contentFit="cover"
      />
      <View style={styles.copy}>
        <Text style={styles.eyebrow}>FOR BRIDAL SHOPS</Text>
        <Text style={styles.headline}>Your fitting room</Text>
        <Text style={styles.intro}>Choose gowns, share a private try-on and plan the next appointment.</Text>
        <Action title="Open shop workspace" onPress={shop} />
      </View>
      <Pressable
        onPress={scan}
        accessibilityRole="button"
        style={({ pressed }) => [styles.invite, pressed && { opacity: 0.7 }]}
      >
        <View style={theme.fill}>
          <Text style={styles.inviteTitle}>Have an invitation?</Text>
          <Text style={styles.inviteText}>Scan a shop code or paste your link</Text>
        </View>
        <Text style={styles.arrow}>→</Text>
      </Pressable>
    </ScrollView>
  );
}

function AppContent() {
  const [screen, setScreen] = useState<Screen>({ kind: "home" });
  const [covered, setCovered] = useState(AppState.currentState !== "active");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => setCovered(next !== "active"));
    return () => sub.remove();
  }, []);
  const home = () => setScreen({ kind: "home" });
  const dark = screen.kind === "home" || covered;
  return (
    <SafeAreaView style={[theme.fill, { backgroundColor: dark ? colors.ink : colors.ivory }]}>
      <StatusBar style={dark ? "light" : "dark"} />
      {screen.kind === "home" ? (
        <Home
          shop={() => setScreen({ kind: "shop", url: shopUrl })}
          scan={() => setScreen({ kind: "scan" })}
        />
      ) : screen.kind === "scan" ? (
        <>
          <Pressable accessibilityRole="button" onPress={home} style={styles.back}>
            <Text style={theme.buttonText}>‹ Home</Text>
          </Pressable>
          <Scanner open={(url) => setScreen({ kind: "guest", url })} />
        </>
      ) : (
        <Portal initialUrl={screen.url} guest={screen.kind === "guest"} close={home} />
      )}
      {covered && (
        <View style={styles.cover} accessibilityViewIsModal>
          <Image source={require("../assets/monogram.png")} contentFit="contain" style={styles.seal} />
        </View>
      )}
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppContent />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  home: {
    flexGrow: 1,
    backgroundColor: colors.ink,
    paddingHorizontal: 24,
    justifyContent: "space-evenly",
    gap: 22,
    paddingVertical: 20,
  },
  masthead: { flexDirection: "row", alignItems: "center", gap: 14 },
  brand: { fontFamily: "Georgia", fontSize: 18, color: colors.gold, letterSpacing: 2, flexShrink: 1 },
  seal: { width: 44, height: 48 },
  photo: { width: "100%", backgroundColor: "#243952" },
  copy: { gap: 12 },
  headline: { fontFamily: "Georgia", fontSize: 38, color: colors.ivory, letterSpacing: -1.1 },
  eyebrow: { ...theme.label, color: colors.gold },
  intro: { ...theme.body, color: "#dce5f0", marginBottom: 10 },
  invite: {
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
    paddingTop: 21,
    paddingBottom: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: "#7586a0",
  },
  inviteTitle: { fontWeight: "600", color: colors.ivory, fontSize: 17, marginBottom: 4 },
  inviteText: { color: "#dce5f0", fontSize: 14, lineHeight: 20 },
  arrow: { color: colors.gold, fontSize: 24 },
  back: { paddingVertical: 12, paddingHorizontal: 24, alignSelf: "flex-start" },
  cover: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.ink,
    justifyContent: "center",
    alignItems: "center",
  },
});
