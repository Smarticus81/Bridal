import { Pressable, StyleSheet, Text } from "react-native";

export const colors = { ink: "#12243d", gold: "#f8d39c", ivory: "#fcf9f4", rule: "#d7d8d7" };
export const theme = StyleSheet.create({
  fill: { flex: 1 },
  label: { fontSize: 12, fontWeight: "700", letterSpacing: 2, color: colors.ink },
  title: { fontFamily: "Georgia", fontSize: 36, letterSpacing: -1.2, color: colors.ink },
  body: { fontSize: 16, lineHeight: 23, color: "#435066" },
  error: { fontSize: 16, lineHeight: 22, color: "#872f27" },
  button: {
    minHeight: 54,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    paddingHorizontal: 20,
    backgroundColor: colors.gold,
  },
  buttonText: { color: colors.ink, fontWeight: "600", fontSize: 17 },
});

export function Heading({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" style={theme.title}>
      {children}
    </Text>
  );
}
export function Action({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [theme.button, pressed && { opacity: 0.82 }]}
    >
      <Text style={theme.buttonText}>{title}</Text>
    </Pressable>
  );
}
