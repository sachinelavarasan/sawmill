/**
 * Expo config for TimberTrail.
 *
 * The API address comes from EXPO_PUBLIC_API_URL (.env locally, eas.json for builds).
 * Splash: expo-splash-screen (original TimberTrail icon, 96dp) → seamless handoff into
 * src/components/SplashOverlay.tsx, which draws the same icon at the same size on its first frame.
 * Its background follows the app's Light/Dark setting: cream #F8F4EE, walnut #17110D (`dark`);
 * modules/splash-theme tells Android which one the person picked.
 *
 * Over-the-air updates (EAS Update): on once EAS_PROJECT_ID is set. Each build listens on its
 * eas.json channel (preview → staging, production → production) and only takes updates made for
 * the same app `version` (runtimeVersion: appVersion) — bump `version` when native code changes.
 * The app starts at once from what it has and downloads a new update in the background; it is
 * used from the next start, or straight away if the person taps "Restart" (src/lib/app-updates.ts).
 */
const fs = require('fs');
const path = require('path');
const { withGradleProperties } = require('@expo/config-plugins');

/** Release builds of a React Native app run out of Gradle memory on the defaults. */
const withIncreasedMetaspace = (config) =>
  withGradleProperties(config, (config) => {
    const key = 'org.gradle.jvmargs';
    const value = '-Xmx6144m -XX:MaxMetaspaceSize=2048m';
    const existing = config.modResults.find((item) => item.type === 'property' && item.key === key);
    if (existing) existing.value = value;
    else config.modResults.push({ type: 'property', key, value });
    return config;
  });

/**
 * Android push needs Firebase Cloud Messaging: put the Firebase project's google-services.json
 * next to this file (git-ignored), or point GOOGLE_SERVICES_JSON at it (an EAS file secret).
 * Without it the app still builds; only remote push is off on Android.
 */
// The EAS project (from `eas init`). Not a secret. Kept here, not only in .env: eas-cli doesn't read
// .env, and .env (git-ignored) never reaches the build — the app would ship without a project id
// (no OTA updates, no push token). EAS_PROJECT_ID still overrides it, e.g. for a second project.
const projectId = process.env.EAS_PROJECT_ID || '23c86d2c-7be8-4aac-b3bf-e2f9edb57bcd';

const googleServicesFile =
  process.env.GOOGLE_SERVICES_JSON || (fs.existsSync(path.join(__dirname, 'google-services.json')) ? './google-services.json' : undefined);

module.exports = {
  expo: {
    name: 'TimberTrail',
    slug: 'timbertrail',
    version: '0.1.0',
    orientation: 'portrait',
    icon: './assets/icon.png',
    scheme: 'timbertrail',
    userInterfaceStyle: 'automatic',
    backgroundColor: '#F8F4EE',
    ios: {
      supportsTablet: false,
    },
    android: {
      icon: './assets/icon.png',
      // Full-bleed launcher icon: the original artwork sits inside Android's 66dp safe circle and the
      // icon's own dark gradient runs to the edges, so circle, squircle and square launchers all show
      // the whole icon with no crop and no second border. Made from brand/icon-dark/android-icon-512.png.
      adaptiveIcon: {
        foregroundImage: './assets/images/adaptive-icon.png',
        backgroundColor: '#0B3445',
      },
      package: 'com.timbertrail.app',
      softwareKeyboardLayoutMode: 'resize',
      ...(googleServicesFile ? { googleServicesFile } : {}),
    },
    plugins: [
      withIncreasedMetaspace,
      [
        'expo-splash-screen',
        {
          // brand/icon-dark/android-icon-512.png with its outside corners made transparent
          image: './assets/images/splash-icon.png',
          // keep equal to ICON_SIZE in src/components/SplashOverlay.tsx
          imageWidth: 96,
          resizeMode: 'contain',
          backgroundColor: '#F8F4EE',
          dark: {
            image: './assets/images/splash-icon.png',
            backgroundColor: '#17110D',
          },
        },
      ],
      require('./plugins/with-splash-theme'),
      'expo-router',
      'expo-secure-store',
      // splash wordmark font, embedded so it is there from the first frame
      ['expo-font', { fonts: ['./assets/fonts/Manrope_700Bold.ttf', './assets/fonts/Manrope_600SemiBold.ttf'] }],
      'expo-sharing',
      // the phone's own copy of the day's work (src/lib/mill-store.ts), saved without signal
      'expo-sqlite',
      ['expo-local-authentication', { faceIDPermission: false }],
      [
        'expo-notifications',
        {
          defaultChannel: 'default',
          color: '#C27A3A',
          enableBackgroundRemoteNotifications: false,
        },
      ],
      [
        'expo-build-properties',
        {
          android: {
            enableMinifyInReleaseBuilds: true,
            enableShrinkResourcesInReleaseBuilds: true,
          },
        },
      ],
    ],
    extra: {
      router: {},
      // `eas init` prints the project id; put it in EAS_PROJECT_ID (.env / eas.json) — a dynamic config can't be edited for you
      ...(projectId ? { eas: { projectId } } : {}),
    },
    ...(projectId
      ? {
          updates: {
            url: `https://u.expo.dev/${projectId}`,
            checkAutomatically: 'ON_LOAD',
            // never hold the app on a slow yard connection: start from the cache, fetch in the background
            fallbackToCacheTimeout: 0,
          },
        }
      : {}),
    runtimeVersion: {
      policy: 'appVersion',
    },
  },
};
