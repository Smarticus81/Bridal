# Glimpse Bridal for iPhone

The Expo app opens the production shop workspace in a persistent iOS web view. Shop sign-in, inventory, appointments, credits, consent and image generation stay on the Glimpse server. The app does not embed application secrets or read the shop’s session cookie.

A guest can scan a QR code or paste a Glimpse invitation. Guest sessions use a separate, nonpersistent web view. Leaving a guest session removes local access to it. Server-side retention and the fitting room’s **Delete my try-on and photo** action still apply. The QR generator runs locally and only shares canonical fitting or boutique links. The app masks the screen when it becomes inactive.

## Checks

Run these commands from `mobile/` with Node 24 and pnpm 10.26.1. The mobile directory has a separate lockfile because the web workspace excludes macOS binaries. The repository’s `.easignore` limits the EAS archive to the mobile project.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm audit --prod
pnpm exec expo install --check
pnpm dlx expo-doctor
pnpm export:ios
```

## TestFlight

Use EAS CLI 28.4.1 or newer. This workspace is linked to [@smarticus1/glimpse-bridal](https://expo.dev/accounts/smarticus1/projects/glimpse-bridal). The iOS bundle ID is `com.glimpsebridal.app`. The Apple Developer team must have current agreements and signing access.

```sh
eas whoami
eas project:info
```

Confirm that `eas project:info` shows the project above. The production submission profile targets [Glimpse Bridal on TestFlight](https://appstoreconnect.apple.com/apps/6848300791/testflight/ios) using App Store Connect ID `6848300791`. Keep signing files and tokens out of Git.

```sh
pnpm testflight
```

The production profile requests a signed store build and automatic submission to App Store Connect. EAS manages build numbers. To submit a previously signed build, use `eas submit --platform ios --profile production --id <build-id> --no-auto-testflight-setup` from this directory. Verify the submission record and wait for Apple processing. The internal **Team (Expo)** group automatically receives builds. Manage tester access in App Store Connect. This workflow does not publish an App Store release.

## Physical device checks

1. Sign in as a test shop and expand **Try sample gowns**. Open a fitting, grant photo access, and check the preview against the selected gown. Successful generations spend a shop credit.
2. Use **Share QR** on a shop’s open invitation. Scan the code on a second phone. Check **Open invitation** with a pasted link and with camera permission denied.
3. Check that the guest cannot access the signed-in shop. Verify the app switcher privacy cover, rejection of unrelated QR links, offline retry, and returning to the catalog.
4. Delete the test preview from the fitting room and revoke its lookbook from the shop workspace.
