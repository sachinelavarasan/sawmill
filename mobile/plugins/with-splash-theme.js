/**
 * Dark-theme window colour (values-night/colors.xml), shown behind the app before its first frame.
 * The light one is `backgroundColor` in app.config.js; the splash's own colours are set by
 * expo-splash-screen (`backgroundColor` / `dark`). Which set Android uses follows the app's theme
 * (modules/splash-theme).
 */
const { AndroidConfig, withAndroidColorsNight } = require('@expo/config-plugins');

const DARK_BG = '#17110D';

module.exports = function withSplashTheme(config) {
  return withAndroidColorsNight(config, (config) => {
    config.modResults = AndroidConfig.Colors.assignColorValue(config.modResults, { name: 'activityBackground', value: DARK_BG });
    return config;
  });
};
